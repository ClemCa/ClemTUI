import type { Region } from "./layout";
import type { TextStyle } from "./jsx-runtime";
import type { SelectionScope } from "./selection";
import type { PixelGrid, SurfaceProps } from "./surface";
import { damage, expand, type Graphic, type Span } from "./spans";

/** Immutable for as long as a frame is retained by the drawer. */
export type Command = Readonly<{ region: Region } & (
    | { kind: "clickable"; target: number }
    | ({ kind: "text"; lines: readonly string[]; scope?: SelectionScope } & TextStyle)
    | ({ kind: "surface" } & Pick<SurfaceProps, "paint" | "pixels" | "needsCellSize">)
    | { kind: "box"; border: "line" | "double" | "round" | "bold"; foreground?: string; background?: string }
)>;

export type Cell = {
    glyph: string; width: number; style: string; background: string;
    graphic?: Graphic; scope?: SelectionScope; inverse?: boolean;
};
export type Row = readonly Cell[];
export type Frame = {
    rows: Row[];
    reset: boolean;
    selectable?: boolean;
    wantsPixels?: boolean;
    needsCellSize?: boolean;
    // Alternating start, exclusive end pairs, in column order.
    changes: { y: number; runs: number[] }[];
};

const ascii: Cell[] = Array.from({ length: 128 }, (_, code) => ({
    glyph: String.fromCharCode(code), width: 1, style: "", background: "",
}));
const blank = ascii[32]!;

function space(background: string): Cell {
    return background ? { glyph: " ", width: 1, style: background, background } : blank;
}

function paint(row: Cell[], span: Span, left: number, right: number) {
    const glyphs = span.glyphs!;
    if (row[left]!.width === 0) row[left - 1] = space(row[left - 1]!.background);
    if (row[right - 1]!.width === 2) row[right] = space(row[right]!.background);
    for (let x = left; x < right; x++) {
        const index = x - span.left;
        const glyph = glyphs[index]!;
        const background = span.background || row[x]!.background;
        if (span.graphic) {
            row[x] = { glyph, width: 1, style: background, background, graphic: span.graphic };
            continue;
        }
        if (!span.scope && !background && !span.foreground && glyph.length === 1 && glyph.charCodeAt(0) < 128) {
            row[x] = ascii[glyph.charCodeAt(0)]!;
            continue;
        }
        const style = span.foreground && background ? `${span.foreground};${background}` : span.foreground || background;
        const width = glyphs[index + 1] === "" ? 2 : 1;
        row[x] = { glyph, width, style, background, scope: span.scope, inverse: span.inverse };
        if (width === 2) row[++x] = { glyph: "", width: 0, style, background, scope: span.scope, inverse: span.inverse };
    }
}

/** Record visible changes, including both halves of a wide glyph. Ownership alone needs no terminal write. */
export function diffCells(previous: Row, row: Row, runs: number[], left = 0, right = row.length) {
    let changed = false, selectable = 0;
    for (let x = left; x < right; x++) {
        const a = previous[x]!, b = row[x]!;
        if (a.scope !== b.scope) selectable += Number(!!b.scope) - Number(!!a.scope);
        const different: boolean = (changed && b.width === 0) ||
            (a !== b && (a.glyph !== b.glyph || a.style !== b.style || a.width !== b.width ||
                (a.graphic !== undefined && a.graphic !== b.graphic)));
        if (different !== changed) runs.push(x);
        changed = different;
    }
    if (changed) runs.push(right);
    return selectable;
}

/** Retains only draw contributions, composed cells and opaque hit IDs. */
export class Drawer {
    private width = 0;
    private depth = 0;
    private grid?: PixelGrid;
    private layers: Span[][] = [];
    private rows: Row[] = [];
    private selectable = 0;
    private cache = new WeakMap<Command, Span[]>();
    readonly hits = new Map<number, number>();

    compose(commands: readonly Command[], width: number, height: number, depth: number, grid?: PixelGrid, resized = false): Frame {
        if (depth < 4) grid = undefined;
        // A terminal resize can move a local window without changing its dimensions.
        const reset = resized || this.width !== width || this.rows.length !== height || this.depth !== depth;
        if (reset || this.grid !== grid) {
            this.grid = grid;
            this.cache = new WeakMap();
        }
        if (reset) {
            this.width = width;
            this.depth = depth;
            this.hits.clear();
            this.selectable = 0;
            this.layers = Array.from({ length: height }, () => []);
            this.rows = Array(height).fill(Array(width).fill(blank));
        }
        const layers = Array.from({ length: height }, (): Span[] => []);
        const frame: Frame = { rows: this.rows.slice(), changes: [], reset };
        // Stable sort preserves submission order at equal Z.
        for (const command of commands.toSorted((a, b) => a.region.z - b.region.z)) {
            if (command.kind === "surface") {
                if (command.pixels) frame.wantsPixels = true;
                if (command.needsCellSize) frame.needsCellSize = true;
            }
            let spans = this.cache.get(command);
            if (!spans) {
                spans = expand(command, width, height, depth, grid);
                this.cache.set(command, spans);
            }
            for (const span of spans) {
                for (let y = span.top; y < span.bottom; y++) layers[y]!.push(span);
            }
        }

        for (let y = 0; y < height; y++) {
            const spans = layers[y]!;
            const ranges = damage(this.layers[y]!, spans, width);
            if (!ranges.length) continue;
            const previous = this.rows[y]!;
            const row = ranges[0]!.right - ranges[0]!.left === width ? Array<Cell>(width) : previous.slice();
            const runs: number[] = [];
            for (const range of ranges) {
                const { left, right } = range;
                row.fill(blank, left, right);
                if (this.hits.size) {
                    for (let x = left; x < right; x++) this.hits.delete(y * width + x);
                }
                for (const span of spans) {
                    const start = Math.max(left, span.left), end = Math.min(right, span.right);
                    if (start >= end) continue;
                    if (span.glyphs) paint(row, span, start, end);
                    if (span.target !== undefined) {
                        for (let x = start; x < end; x++) this.hits.set(y * width + x, span.target);
                    } else if (this.hits.size) {
                        for (let x = start; x < end; x++) this.hits.delete(y * width + x);
                    }
                }
                this.selectable += diffCells(previous, row, runs, left, right);
            }
            frame.rows[y] = row;
            if (runs.length) frame.changes.push({ y, runs });
        }
        this.rows = frame.rows;
        this.layers = layers;
        if (this.selectable) frame.selectable = true;
        return frame;
    }
}
