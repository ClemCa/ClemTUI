import { isatty } from "node:tty";
import { diffCells, type Frame, type Row } from "./drawer";

type View = { scroll: number; pointer?: { x: number; y: number; down: boolean } };

// Each frame saves the top-left corner once. Text and images can then visit
// any cell without needing the absolute position of the window.
export function relative(y: number, x: number) {
    return "\x1b8" + (y ? `\x1b[${y}B` : "") + (x ? `\x1b[${x}C` : "");
}

function reflowMode() {
    const { TERM, TMUX, VTE_VERSION, TERM_PROGRAM } = process.env;
    if (process.platform === "win32" && isatty(process.stdout.fd)) return "conpty";
    if (TERM?.startsWith("tmux") || (TMUX && TERM?.startsWith("screen"))) return "tmux";
    if (TERM === "xterm-kitty") return "kitty";
    if (VTE_VERSION && TERM?.startsWith("xterm") && TERM_PROGRAM !== "ClemTUI") return "vte";
}

/** Between frames the real cursor stays at the first cell of the window.
 * Only reserving rows can scroll the terminal; repaint and teardown never do. */
export class LocalWindow {
    private previous: Row[] = [];
    private readonly reflow = reflowMode();
    // Kitty drops a continuation when its last cell is repainted. VTE can
    // push a whole continued line into history on a height-only resize.
    private readonly separate = this.reflow === "kitty" || this.reflow === "vte";
    private lastColumn = 0;
    private pending = 0;
    private top: number | null = null;
    private track = false;
    private mouse = false;
    private scroll = 0;
    private clipped = false;
    private unwatch?: () => void;
    private capture = false;
    private pointer?: { x: number; y: number } | null;

    constructor(readonly height: number) {}

    watch(invalidate: () => void) {
        if (this.reflow !== "conpty" || !process.env.WT_SESSION || process.env.TERM_PROGRAM === "ClemTUI") return;
        try {
            const { openViewport } = require("./windows-viewport") as typeof import("./windows-viewport");
            const host = openViewport();
            if (!host) return;
            const timer = setInterval(() => {
                try {
                    if (this.update(host.sample(this.mouse))) invalidate();
                } catch {
                    // A detached pane or unavailable accessibility provider must
                    // never leave the terminal stuck in pane-wide mouse mode.
                    this.unwatch?.();
                    this.unwatch = undefined;
                    this.update({ scroll: 0 });
                    invalidate();
                }
            }, 32).unref();
            this.unwatch = () => { clearInterval(timer); host.close(); };
        } catch { /* No host view. Leave scrolling and selection with the terminal. */ }
    }

    update({ scroll, pointer }: View) {
        // The cursor report and Windows Terminal's SGR events are in live
        // buffer coordinates. Only the physical pointer needs translation.
        const y = (pointer?.y ?? -1) - scroll;
        const inside = !!pointer && this.top !== null && pointer.x >= 0 && pointer.x < process.stdout.columns &&
            y >= this.top && y < this.top + this.previous.length && pointer.y >= 0 && pointer.y < process.stdout.rows;
        const capture = this.mouse && (pointer?.down ? this.capture : inside);
        if (this.scroll === scroll && this.capture === capture) return false;
        this.scroll = scroll;
        if (capture || this.capture) this.pointer = capture && inside ? { x: pointer.x, y } : null;
        this.capture = capture;
        return true;
    }

    // Let the frame that releases mouse tracking through. After a resize the
    // old top is unreliable, but a full screen of history still hides the app.
    offscreen(resized: boolean) {
        return this.scroll > 0 && !this.capture && this.pointer === undefined &&
            this.scroll + (resized ? 0 : this.top ?? 0) >= process.stdout.rows;
    }

    mouseState(mouse: boolean, reset: boolean, canQuery: boolean) {
        this.mouse = mouse && canQuery;
        this.track = canQuery && (mouse || !!this.unwatch || this.reflow === "tmux");
        if (this.capture && (!this.mouse || reset)) {
            this.capture = false;
            this.pointer = null;
        }
        const pointer = this.pointer;
        this.pointer = undefined;
        return { top: reset ? null : this.top, capture: this.capture, pointer };
    }

    // Keep the rows actually sent to the terminal, independently of the
    // drawer's latest frame. On return even an unchanged app may need a diff.
    visible(frame: Frame): Frame | undefined {
        if (frame.reset || this.top === null || (!this.scroll && !this.clipped)) {
            this.clipped = false;
            return frame;
        }
        const start = this.top + this.scroll;
        const first = Math.max(0, -start);
        const end = Math.min(frame.rows.length, process.stdout.rows - start);
        this.clipped = first > 0 || end < frame.rows.length;
        if (first >= end) return;
        const rows = this.previous.slice(), changes: Frame["changes"] = [];
        for (let y = first; y < end; y++) {
            const row = frame.rows[y]!;
            if (row === rows[y]) continue;
            const runs: number[] = [];
            diffCells(rows[y]!, row, runs);
            if (runs.length) changes.push({ y, runs });
            rows[y] = row;
        }
        return { ...frame, rows, changes };
    }

    // Count physical rows after the host has rewrapped the old frame. A wide
    // glyph that would straddle a line break moves to the start of the next row.
    private wrappedHeight(columns: number, rows: number) {
        const width = this.previous[0]!.length;
        let count = 0, first = 0;
        for (const [y, row] of this.previous.entries()) {
            if (!this.separate && y < this.previous.length - 1) continue;
            const used = this.reflow === "tmux" ? this.lastColumn
                : row.findLastIndex(c => c.glyph !== " " || (this.separate && c.style)) + 1;
            const start = this.separate ? y * width : 0;
            const end = y * width + Math.max(1, used);
            count++;
            for (let x = start + columns; x < end && count <= rows; x += columns) {
                count++;
                if (columns > 1 && this.previous[Math.floor(x / width)]![x % width]!.width === 0) x--;
            }
            if (!y) first = count;
            if (count > rows) break;
        }
        return { count, first };
    }

    // Return the previous frame to its reserved height before repainting,
    // preserving text that followed it. Never clear the screen or scrollback.
    private restoreRows() {
        if (!this.reflow || !this.previous.length) return "";
        const { columns, rows } = process.stdout;
        const width = this.previous[0]!.length;
        if (!columns || !rows) return "";
        if (!this.separate && (width === 1 || (columns === width && rows >= this.previous.length))) return "";
        const { count, first } = this.wrappedHeight(columns, rows);
        let origin = "";
        if (this.reflow === "kitty" && count > 1) {
            // Kitty moves overflowing text up but can leave the cursor behind.
            // CUD clamps at the bottom, so this only backs up by the overflow.
            origin = `\x1b[${count - 1}B\x1b[${count - 1}A`;
        } else if (this.reflow === "vte" && first > 1) {
            // VTE tracks the saved end of the first row through reflow. Reverse
            // index inserts a blank for any part already clipped off the top.
            origin = "\x1b8\r" + "\x1bM".repeat(Math.min(first, rows) - 1);
        } else if (this.reflow === "conpty" && count > rows) {
            // ConPTY can leave the cursor on the last row after a shrink.
            origin = `\x1b[${rows}A`;
        }
        let extra = Math.min(rows, count) - Math.min(rows, this.previous.length);
        // In tmux each added row moves the origin one row up. Anything past
        // the top edge has already gone into history and mustn't be deleted.
        if (this.reflow === "tmux") extra = Math.min(extra, this.top ?? 0);
        // Deleting at the top edge can scroll the discarded rows into history.
        // Always keep the first row and remove any surplus just below it.
        if (extra > 0) return origin + `\x1b[B\x1b[${extra}M\x1b[A`;
        return origin + (extra < 0 ? `\x1b[${-extra}L` : "");
    }

    present(frame: Frame, changes: string) {
        let output = "", link = "";
        if (frame.reset) {
            // LF at the bottom pushes earlier output into scrollback. After
            // resize, work from the terminal's relocated cursor, not an old Y.
            const down = frame.rows.length - 1;
            output = this.restoreRows() + "\r\x1b[K" + "\r\n\x1b[K".repeat(down);
            // Kitty trims completely empty trailing rows before reflow.
            if (this.reflow === "kitty") output += " \r";
            if (down) output += `\x1b[${down}A`;
            this.top = null;
            this.lastColumn = 0;
            // Link the reserved rows as continuations of the cursor line. On
            // resize xterm.js otherwise reflows each long row separately and
            // leaves fragments of the old frame in scrollback.
            const width = frame.rows[0]!.length;
            if (!this.separate && down && width > 1) link = `\x1b[${width}G  `.repeat(down);
        }
        this.previous = frame.rows;
        // tmux reflows up to the furthest written cell even after a tail erase.
        const last = frame.changes.at(-1);
        if (this.reflow === "tmux" && last?.y === frame.rows.length - 1) {
            this.lastColumn = Math.max(this.lastColumn, last.runs.at(-1)!);
        }
        // A write in the bottom-right cell must not join the next, unrelated line.
        if (this.reflow === "conpty" && changes) changes = "\x1b[?7l" + changes + "\x1b[?7h";
        if (link || changes) output += "\x1b7" + link + changes + "\x1b8";
        if (this.reflow === "vte" && (frame.reset || changes)) output += `\x1b[${frame.rows[0]!.length}G\x1b7\r`;
        // Drawing and keyboard input work even without cursor position reports.
        if (this.top === null && (this.pending ? frame.reset : this.track)) {
            this.pending++;
            output += "\x1b[6n";
        }
        return output;
    }

    report(sequence: string) {
        if (!this.pending) return false;
        const match = /^\x1b\[(\d+);1R$/.exec(sequence);
        if (!match) return false;
        // Only the last reply in a burst of resizes refers to the current window.
        if (!--this.pending) this.top = Number(match[1]) - 1;
        return true;
    }

    clear() {
        this.unwatch?.();
        this.unwatch = undefined;
        if (!this.previous.length) return "";
        const rows = Math.min(process.stdout.rows || 24, this.previous.length);
        // ConPTY needs a hard line break to detach the continuations on exit.
        const next = this.reflow === "conpty" ? "\r\n" : "\x1b[B";
        return this.restoreRows() + "\x1b7\r\x1b[K" + (next + "\x1b[K").repeat(rows - 1) + "\x1b8";
    }
}
