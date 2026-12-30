import type { Frame, Row } from "./drawer";
import { StringDecoder } from "node:string_decoder";
import { Graphics, type Position } from "./graphics";
import { LocalWindow, relative } from "./local-window";

const enter = "\x1b[?25l\x1b[?2004h\x1b[0m";
const leave = "\x1b[?2004l\x1b[0m\x1b[?25h";
let owner: Terminal | undefined;

function absolute(y: number, x: number) {
    return `\x1b[${y ? y + 1 : ""}${x ? `;${x + 1}` : ""}H`;
}

function style(from: string, to: string) {
    if (from === to) return "";
    if (!to) return "\x1b[m";
    return `\x1b[${from ? "0;" : ""}${to}m`;
}

function write(row: Row, start: number, end: number, current: string) {
    let output = "";
    for (let x = start; x < end; x++) {
        const cell = row[x]!;
        if (cell.style !== current) {
            output += style(current, cell.style);
            current = cell.style;
        }
        output += cell.glyph;
    }
    return output;
}

function shorter(a: string, b: string) {
    return Buffer.byteLength(a) <= Buffer.byteLength(b) ? a : b;
}

/** Both choices end at the same column and style, so each gap can be optimized independently. */
function bridge(row: Row, y: number, cursor: number, x: number, from: string, to: string, move: Position) {
    const first = cursor < 0;
    const start = first ? 0 : cursor;
    const gap = x - start;
    if (!first && gap === 1 && !row[start]!.graphic && row[start]!.style === from && row[start]!.glyph.length === 1) {
        // A single BMP character costs at most the three bytes of CSI C.
        return row[start]!.glyph + style(from, to);
    }
    const jump = first ? move(y, x) : gap ? `\x1b[${gap === 1 ? "" : gap}C` : "";
    const skip = jump + style(from, to);
    if (!gap || gap >= skip.length) return skip;
    // Rewriting even a single blank over an inline image erases its pixels.
    for (let i = start; i < x; i++) if (row[i]!.graphic) return skip;
    // Including the prefix here also considers a full row rewrite.
    const join = (first ? move(y, 0) : "") + write(row, start, x, from) + style(row[x - 1]!.style, to);
    return shorter(skip, join);
}

function encode(row: Row, y: number, runs: number[], move: Position, eraseAt?: number) {
    // Erasing a whole line can sever a soft wrap. Write the first blank ourselves.
    if (eraseAt === 0 && move === relative) return move(y, 0) + " \x1b[K";
    let output = "", current = "", cursor = -1;
    for (let i = 0; i < runs.length; i += 2) {
        const start = runs[i]!, end = Math.min(runs[i + 1]!, eraseAt ?? row.length);
        if (start >= end) break;
        const next = row[start]!.style;
        output += bridge(row, y, cursor, start, current, next, move) + write(row, start, end, next);
        current = row[end - 1]!.style;
        cursor = end;
    }
    return output + (eraseAt === undefined ? style(current, "")
        : bridge(row, y, cursor, eraseAt, current, "", move) + "\x1b[K");
}

export function frameDiff(frame: Frame, position?: Position): string {
    const move = position ?? absolute;
    let output = frame.reset && !position ? "\x1b[2J" : "";
    for (const { y, runs } of frame.changes) {
        const row = frame.rows[y]!;
        const normal = encode(row, y, runs, move);
        const last = runs[runs.length - 1]!;
        if (row[last - 1]!.glyph === " " && !row[last - 1]!.style) {
            let tail = row.length;
            while (tail && !row[tail - 1]!.graphic && row[tail - 1]!.glyph === " " && !row[tail - 1]!.style) tail--;
            // Local rows need a definite end for terminals that reflow written spaces.
            const erased = tail < last ? encode(row, y, runs, move, tail) : normal;
            output += position ? erased : shorter(normal, erased);
        } else output += normal;
    }
    return output;
}

export function printFrame(frame: Frame) {
    const lines = frame.rows.map(row => {
        let end = row.length;
        while (end && row[end - 1]!.glyph === " ") end--;
        return write(row, 0, end, "") + (end && row[end - 1]!.style ? "\x1b[m" : "");
    });
    process.stdout.write(lines.join("\n").trimEnd() + "\n");
}

export class Terminal {
    readonly interactive = !!process.stdout.isTTY && process.env.TERM !== "dumb";
    private restoreInput?: () => void;
    private mouseEnabled = false;
    private stop?: () => void;
    readonly depth = !this.interactive || process.env.NO_COLOR ? 1
        : process.stdout.getColorDepth?.() ?? 4;
    readonly graphics: Graphics;
    private readonly local?: LocalWindow;

    constructor(localHeight?: number) {
        if (localHeight !== undefined) this.local = new LocalWindow(localHeight);
        // Other programs can already have Kitty images on the normal screen.
        const firstId = this.local ? 1 + Math.floor(Math.random() * 0x7fffffff) : 1;
        this.graphics = new Graphics(process.env, this.depth >= 4, firstId);
    }

    size() {
        const rows = process.stdout.rows || 24;
        return { width: process.stdout.columns || 80, height: this.local ? Math.min(rows, this.local.height) : rows };
    }

    report(sequence: string) {
        return this.local?.report(sequence) || this.graphics.report(sequence);
    }

    offscreen(resized: boolean) {
        return this.local?.offscreen(resized) ?? false;
    }

    copy(text: string) {
        // OSC 52 writes to the terminal's clipboard, including across SSH.
        if (this.restoreInput && text) process.stdout.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`);
    }

    enableMouse(enabled: boolean, reset = false) {
        const state = this.local?.mouseState(enabled, reset, !!this.restoreInput);
        if (state) enabled &&= state.top !== null && state.capture;
        if (this.restoreInput && this.mouseEnabled !== enabled) {
            this.mouseEnabled = enabled;
            process.stdout.write(enabled ? "\x1b[?1003h\x1b[?1006h" : "\x1b[?1006l\x1b[?1003l");
        }
        return state ?? { top: 0, pointer: undefined };
    }

    open(stop: () => void, receive: (chunk: string) => void, invalidate: () => void) {
        if (!this.interactive) return;
        if (owner) throw new Error("Another ClemTUI app is using this terminal");
        owner = this;
        this.stop = stop;
        process.once("exit", stop);
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        const input = process.stdin;
        if (input.isTTY && input.setRawMode) {
            const raw = !!input.isRaw;
            const flowing = input.readableFlowing;
            const decoder = new StringDecoder("utf8");
            const onData = (chunk: Buffer | string) => receive(typeof chunk === "string" ? chunk : decoder.write(chunk));
            this.restoreInput = () => {
                input.off("data", onData);
                input.setRawMode(raw);
                if (!flowing && !input.listenerCount("data")) input.pause();
            };
            input.setRawMode(true);
            input.on("data", onData);
            input.resume();
            this.local?.watch(invalidate);
        }
        // Kitty before 0.33 sends a second literal Tab/Enter/Backspace on
        // release with flag 2 alone. Ask for explicit keys (8) and text (16).
        const flags = process.env.TERM === "xterm-kitty" ? 2 | 8 | 16 : 2;
        process.stdout.write((this.local ? "" : "\x1b[?1049h") + enter + (this.restoreInput ? `\x1b[>${flags}u\x1b[?u` : ""));
    }

    present(frame: Frame) {
        if (this.interactive) {
            if (this.local) {
                const visible = this.local.visible(frame);
                if (!visible) return;
                frame = visible;
            }
            const move = this.local ? relative : undefined;
            const changes = this.graphics.present(frame, frameDiff(frame, move), !!this.restoreInput, move);
            const output = this.local ? this.local.present(frame, changes) : changes;
            if (output) process.stdout.write(output);
        } else if (frame.reset || frame.changes.length) {
            const rows = frame.rows.map(row => row.map(cell => cell.glyph).join("").trimEnd());
            process.stdout.write(rows.join("\n").trimEnd() + "\n");
        }
    }

    close() {
        if (owner !== this || !this.stop) return;
        owner = undefined;
        process.off("exit", this.stop);
        process.off("SIGINT", this.stop);
        process.off("SIGTERM", this.stop);
        this.enableMouse(false);
        try { this.restoreInput?.(); }
        finally {
            process.stdout.write(this.graphics.clear() + (this.local?.clear() ?? "") +
                (this.restoreInput ? "\x1b[<u" : "") + leave + (this.local ? "" : "\x1b[?1049l"));
        }
    }
}
