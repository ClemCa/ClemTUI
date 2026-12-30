import { diffCells, type Cell, type Frame, type Row } from "./drawer";
import type { KeyEvent } from "./keyboard";

export type SelectionScope = {
    /** Plain text in screen order, delivered once when the drag ends. */
    onSelect?: (text: string) => void;
};

// Inclusive offsets into the composed screen, in reading order in either drag direction.
type Range = { scope: SelectionScope; start: number; end: number };

// Most rows remain fully highlighted as one end of a long selection moves.
function sameSlice(a: Range, b: Range, first: number, last: number) {
    return a === b || (a.scope === b.scope &&
        Math.max(first, a.start) === Math.max(first, b.start) &&
        Math.min(last, a.end) === Math.min(last, b.end));
}

function highlight(row: Row, offset: number, { scope, start, end }: Range): Row {
    let copy: Cell[] | undefined;
    for (let x = Math.max(0, start - offset); x < row.length && x <= end - offset; x++) {
        const cell = row[x]!;
        if (cell.scope !== scope) continue;
        const style = cell.style ? `${cell.style};${cell.inverse ? 27 : 7}` : "7";
        (copy ??= row.slice())[x] = { ...cell, style };
    }
    return copy ?? row;
}

/** Selection uses painted glyphs, independently of the rectangular mouse hit targets. */
export class Selection {
    private rows: Row[] = [];
    private width = 0;
    private anchor?: number;
    private range?: Range;
    private painted?: { range: Range; rows: Row[] };
    enabled = false;

    constructor(private invalidate: () => void) {}

    get active() { return !!this.range; }

    private cell(index: number) {
        return this.rows[Math.floor(index / this.width)]![index % this.width]!;
    }

    private text({ scope, start, end }: Range) {
        const lines: string[] = [];
        for (let y = Math.floor(start / this.width); y <= Math.floor(end / this.width); y++) {
            const row = this.rows[y]!, offset = y * this.width;
            let line = "";
            for (let x = Math.max(0, start - offset); x < row.length && x <= end - offset; x++) {
                if (row[x]!.scope === scope) line += row[x]!.glyph;
            }
            if (line) lines.push(line);
        }
        return lines.join("\n");
    }

    private clear() {
        this.anchor = undefined;
        if (!this.range) return;
        this.range = undefined;
        this.invalidate();
    }

    press(x: number, y: number) {
        this.clear();
        if (this.rows[y]?.[x]?.scope) this.anchor = y * this.width + x;
    }

    drag(x: number, y: number) {
        if (this.anchor === undefined) return false;
        const here = y < 0 ? 0 : y >= this.rows.length ? this.width * this.rows.length - 1
            : y * this.width + Math.max(0, Math.min(this.width - 1, x));
        if (here === this.anchor && !this.range) return false;
        let start = Math.min(this.anchor, here), end = Math.max(this.anchor, here);
        if (this.cell(start).width === 0) start--;
        if (this.cell(end).width === 2) end++;
        if (start !== this.range?.start || end !== this.range.end) {
            this.range = { scope: this.cell(this.anchor).scope!, start, end };
            this.invalidate();
        }
        return true;
    }

    release(x: number, y: number) {
        const dragged = this.drag(x, y);
        this.anchor = undefined;
        if (dragged && this.range) this.range.scope.onSelect?.(this.text(this.range));
        return dragged;
    }

    key(event: KeyEvent, copy: (text: string) => void) {
        if (!this.range) return false;
        if (event.ctrl && event.key === "c") copy(this.text(this.range));
        else if (event.key !== "Escape") return false;
        this.clear();
        return true;
    }

    // Cancel on scroll, replacement or occlusion. Recoloring text and changes
    // to other trees in the same rows leave the selection alone.
    private changed(rows: Row[]) {
        let start = this.range?.start ?? this.anchor;
        if (start === undefined) return false;
        const end = this.range?.end ?? start, scope = this.range?.scope ?? this.cell(start).scope;
        // A press on a continuation cell must also track the glyph to its left.
        if (this.cell(start).width === 0) start--;
        for (let y = Math.floor(start / this.width); y <= Math.floor(end / this.width); y++) {
            const before = this.rows[y]!, after = rows[y]!, offset = y * this.width;
            if (before === after) continue;
            for (let x = Math.max(0, start - offset); x < after.length && x <= end - offset; x++) {
                const a = before[x]!, b = after[x]!;
                if ((a.scope === scope || b.scope === scope) && (a.scope !== b.scope || a.glyph !== b.glyph)) return true;
            }
        }
        return false;
    }

    /** Keep the drawer's cached rows unstyled. Diff highlighted rows against what the terminal saw. */
    present(frame: Frame): Frame {
        const previous = this.rows, painted = this.painted;
        this.enabled = !!frame.selectable;
        if (frame.reset || !this.enabled || this.changed(frame.rows)) this.anchor = this.range = undefined;
        this.rows = frame.rows;
        this.width = this.rows[0]?.length ?? 0;
        if (frame.reset) this.painted = undefined;
        if (frame.reset || (!this.range && !painted)) return frame;

        const rows = this.rows.slice(), changes: Frame["changes"] = [];
        let index = 0;
        for (let y = 0; y < rows.length; y++) {
            const change = frame.changes[index]?.y === y ? frame.changes[index++] : undefined;
            const before = painted?.rows[y] ?? previous[y]!, row = this.rows[y]!;
            if (this.range) {
                const offset = y * this.width;
                if (painted && previous[y] === row &&
                    sameSlice(this.range, painted.range, offset, offset + this.width - 1)) {
                    rows[y] = before;
                    continue;
                }
                rows[y] = highlight(row, offset, this.range);
            }
            if (rows[y] === row && before === previous[y]) {
                if (change) changes.push(change);
            } else {
                const runs: number[] = [];
                diffCells(before, rows[y]!, runs);
                if (runs.length) changes.push({ y, runs });
            }
        }
        this.painted = this.range && { range: this.range, rows };
        return { ...frame, rows, changes };
    }
}
