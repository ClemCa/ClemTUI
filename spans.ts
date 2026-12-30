import type { Command } from "./drawer";
import type { SelectionScope } from "./selection";
import type { Bitmap, PixelGrid } from "./surface";

const borders = {
    line: "┌┐└┘─│",
    double: "╔╗╚╝═║",
    round: "╭╮╰╯─│",
    bold: "┏┓┗┛━┃",
};
const colors = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Only known colors or parsed RGB values can reach an escape sequence.
export function color(value: string | undefined, background: boolean, depth: number): string {
    if (!value || depth < 4) return "";
    const index = colors.indexOf(value.toLowerCase());
    if (index >= 0) return String((background ? 40 : 30) + index);
    if (!/^#[a-f0-9]{6}$/i.test(value)) return "";
    return rgb(parseInt(value.slice(1), 16), background, depth);
}

export function rgb(value: number, background: boolean, depth: number): string {
    if (depth < 4) return "";
    const r = (value >> 16) & 255, g = (value >> 8) & 255, b = value & 255;
    if (depth >= 24) return `${background ? 48 : 38};2;${r};${g};${b}`;
    if (depth >= 8) {
        const code = Math.round(r / 51) * 36 + Math.round(g / 51) * 6 + Math.round(b / 51);
        return `${background ? 48 : 38};5;${16 + code}`;
    }
    return String((background ? 40 : 30) + (r >> 7) + (g >> 7) * 2 + (b >> 7) * 4);
}

export type Range = { left: number; right: number }; // half-open terminal columns
export type Graphic = Bitmap & { left: number; top: number };
export type Span = Range & {
    top: number;
    bottom: number;
    z: number;
    // One entry per cell; "" continues a wide glyph. No glyphs = hit-only.
    glyphs?: string | string[];
    graphic?: Graphic;
    foreground: string;
    background: string;
    target?: number;
    scope?: SelectionScope;
    inverse?: boolean;
};

/** Split a clipped command into horizontal contributions, sharing identical rows. */
export function expand(command: Command, width: number, height: number, depth: number, grid?: PixelGrid) {
    const spans: Span[] = [];
    const r = command.region;
    const x0 = Math.trunc(r.originX ?? r.x), y0 = Math.trunc(r.originY ?? r.y);
    const left = Math.max(0, Math.trunc(r.x)), top = Math.max(0, Math.trunc(r.y));
    const right = Math.min(width, Math.trunc(r.x + r.width));
    const bottom = Math.min(height, Math.trunc(r.y + r.height));
    if (!(right > left && bottom > top)) return spans;

    if (command.kind === "clickable") {
        spans.push({ left, right, top, bottom, z: r.z, target: command.target, foreground: "", background: "" });
    } else if (command.kind === "surface") {
        const view = { width: r.fullWidth ?? r.width, height: r.fullHeight ?? r.height, depth,
            left: left - x0, top: top - y0, right: right - x0, bottom: bottom - y0 };
        // Some SIXEL terminals scroll the whole screen on entering the last
        // text row. Use the normal cell painter just for that row.
        const pixelBottom = grid?.reserveLastRow && bottom === height ? bottom - 1 : bottom;
        const bitmap = grid && !grid.blocksOnly && pixelBottom > top &&
            command.pixels?.({ ...view, bottom: pixelBottom - y0 }, grid);
        if (bitmap) {
            // Compose the image in the same layers as text. Transparent cells
            // let lower glyphs and hit targets through; overlays can split it.
            const graphic = { ...bitmap, left, top };
            const columns = right - left;
            for (let y = top; y < pixelBottom; y++) {
                const row = (y - top) * columns;
                let x = 0;
                while (x < columns) {
                    if (!bitmap.visible[row + x]) { x++; continue; }
                    const start = x++;
                    while (x < columns && bitmap.visible[row + x]) x++;
                    spans.push({ left: left + start, right: left + x, top: y, bottom: y + 1,
                        z: r.z, target: r.target, glyphs: " ".repeat(x - start), foreground: "", background: "", graphic });
                }
            }
            if (pixelBottom === bottom) return spans;
            view.top = pixelBottom - y0;
        }
        command.paint(view,
            (x, y, glyph, foreground = "", background = "", wide = false) => {
                x += x0;
                y += y0;
                const end = x + (wide ? 2 : 1);
                if (x < left || end > right || y < top || y >= bottom) return;
                const last = spans.at(-1);
                if (!wide && glyph.length === 1 && last?.right === x && last.top === y &&
                    last.foreground === foreground && last.background === background && typeof last.glyphs === "string") {
                    last.glyphs += glyph;
                    last.right++;
                } else {
                    spans.push({ left: x, right: end, top: y, bottom: y + 1, z: r.z, target: r.target,
                        glyphs: wide ? [glyph, ""] : glyph.length === 1 ? glyph : [glyph], foreground, background });
                }
            }, grid);
    } else if (command.kind === "text") {
        let foreground = color(command.color, false, depth);
        const background = color(command.background, true, depth);
        if (depth > 1 && (command.bold || command.underline || command.inverse)) {
            foreground = [command.bold && "1", command.underline && "4", command.inverse && "7", foreground]
                .filter(Boolean).join(";");
        }
        for (let y = top; y < bottom; y++) {
            const line = command.lines[y - y0];
            if (!line) continue;
            let start = left;
            let glyphs: string | string[];
            if (/^[ -~]+$/.test(line)) {
                glyphs = line.slice(left - x0, right - x0);
            } else {
                glyphs = [];
                let x = x0;
                for (const { segment } of graphemes.segment(line)) {
                    if (x >= right) break;
                    const size = Bun.stringWidth(segment);
                    if (size > 0 && x >= left && x + size <= right) {
                        if (!glyphs.length) start = x;
                        glyphs.push(segment);
                        if (size === 2) glyphs.push("");
                    }
                    x += size;
                }
            }
            if (glyphs.length) spans.push({ left: start, right: start + glyphs.length, top: y, bottom: y + 1,
                z: r.z, target: r.target, glyphs, foreground, background,
                scope: command.scope, inverse: depth > 1 && command.inverse });
        }
    } else {
        const glyphs = borders[command.border];
        const fg = color(command.foreground, false, depth);
        const bg = color(command.background, true, depth);
        const lastColumn = x0 + (r.fullWidth ?? r.width) - 1;
        function add(x: number, y: number, end: number, text: string, foreground = fg) {
            if (end > y && text) spans.push({ left: x, right: x + text.length, top: y, bottom: end,
                z: r.z, target: r.target, glyphs: text, foreground, background: bg });
        }
        function edge(y: number, offset: number) {
            const first = left === x0 ? glyphs[offset]! : "";
            const last = lastColumn === right - 1 && lastColumn !== x0 ? glyphs[offset + 1]! : "";
            add(left, y, y + 1, first + glyphs[4]!.repeat(right - left - first.length - last.length) + last);
        }
        if (top === y0) edge(top, 0);
        const last = y0 + (r.fullHeight ?? r.height) - 1;
        if (last < bottom && last >= top && last !== y0) edge(last, 2);
        const y = Math.max(top, y0 + 1);
        const end = Math.min(last, bottom);
        if (y < end) {
            if (left === x0) add(left, y, end, glyphs[5]!);
            const inner = Math.max(left, x0 + 1);
            const stop = Math.min(right, lastColumn);
            if (command.background && inner < stop) add(inner, y, end, " ".repeat(stop - inner), "");
            if (lastColumn === right - 1 && lastColumn !== x0) add(lastColumn, y, end, glyphs[5]!);
        }
    }
    return spans;
}

function same(a: Span, b: Span) {
    if (a === b) return true;
    if (a.left !== b.left || a.right !== b.right || a.z !== b.z || a.target !== b.target || a.scope !== b.scope ||
        a.foreground !== b.foreground || a.background !== b.background || a.graphic !== b.graphic) return false;
    if (a.glyphs === b.glyphs) return true;
    return Array.isArray(a.glyphs) && Array.isArray(b.glyphs) && a.glyphs.every((g, i) => g === b.glyphs![i]);
}

function subtract(ranges: Range[], cover: Range) {
    for (let i = ranges.length - 1; i >= 0; i--) {
        const range = ranges[i]!;
        if (range.right <= cover.left || range.left >= cover.right) continue;
        if (range.left < cover.left) {
            if (range.right > cover.right) ranges.push({ left: cover.right, right: range.right });
            range.right = cover.left;
        } else if (range.right > cover.right) range.left = cover.right;
        else ranges.splice(i, 1);
    }
}

function crosses(spans: Span[], x: number) {
    return spans.some(span => span.left < x && span.right > x && span.glyphs?.[x - span.left] === "");
}

function includeWide(ranges: Range[], old: Span[], next: Span[], width: number) {
    for (const range of ranges) {
        while (range.left > 0 && (crosses(old, range.left) || crosses(next, range.left))) range.left--;
        while (range.right < width && (crosses(old, range.right) || crosses(next, range.right))) range.right++;
    }
}

// Scattered changes crossed over to cheaper span replay at about 5% of
// columns in a 120x40 terminal. The final output still diffs individual cells.
function runBudget(width: number) {
    return Math.max(2, Math.ceil(width / 20));
}

function changedGlyphs(ranges: Range[], left: number, a: string | string[], b: string | string[]) {
    let start = 0, end = Math.max(a.length, b.length);
    while (start < end && a[start] === b[start]) start++;
    while (start < end && a[end - 1] === b[end - 1]) end--;
    if (start === end) return;

    // A dense animation can bypass run collection entirely. A false positive
    // just replays the gap, never skips a change.
    const mid = (start + end) >>> 1;
    if (end - start >= 32 && a[start + 1] !== b[start + 1] && a[mid] !== b[mid] && a[end - 2] !== b[end - 2]) {
        ranges.push({ left: left + start, right: left + end });
        return;
    }
    const first = ranges.length;
    const budget = runBudget(end - start);
    for (let x = start; x < end;) {
        if (ranges.length - first >= budget) {
            ranges.length = first;
            ranges.push({ left: left + start, right: left + end });
            return;
        }
        const from = x++;
        while (x < end && a[x] !== b[x]) x++;
        ranges.push({ left: left + from, right: left + x });
        while (x < end && a[x] === b[x]) x++;
    }
}

/** Compare ordered layers locally. An insertion on one row cannot shift another row's commands. */
export function damage(old: Span[], next: Span[], width: number): Range[] {
    let a = old.length, b = next.length;
    let opaqueFrom = width;
    while (a && b && same(old[a - 1]!, next[b - 1]!)) {
        a--;
        const span = next[--b]!;
        // Contiguous opaque upper spans (e.g. the edges and fill of a
        // dialog) can hide an entire row before comparing any lower text.
        if (span.background && span.right >= opaqueFrom) {
            opaqueFrom = Math.min(opaqueFrom, span.left);
            if (!opaqueFrom) return [];
        } else opaqueFrom = width;
    }
    if (!a && !b) return [];
    let first = 0;
    while (first < a && first < b && same(old[first]!, next[first]!)) first++;

    const ranges: Range[] = [];
    let background = false, visual = false;
    for (let i = first; i < Math.max(a, b); i++) {
        const before = i < a ? old[i] : undefined, after = i < b ? next[i] : undefined;
        if (before && after && same(before, after)) continue;
        visual ||= !!(before?.glyphs || after?.glyphs);
        if (before && after && before.left === after.left &&
            before.foreground === after.foreground && before.background === after.background &&
            before.target === after.target && before.scope === after.scope &&
            before.graphic === after.graphic && before.glyphs && after.glyphs) {
            background ||= !!before.background && before.right !== after.right;
            changedGlyphs(ranges, before.left, before.glyphs, after.glyphs);
        } else {
            background ||= !!(before?.background || after?.background);
            if (before) ranges.push({ left: before.left, right: before.right });
            if (after) ranges.push({ left: after.left, right: after.right });
        }
    }

    // Both cells of a wide glyph inherit the first cell's background. Its
    // other half can be affected even if an overlay hides the changed half.
    const wide = old.some(s => Array.isArray(s.glyphs)) || next.some(s => Array.isArray(s.glyphs));
    if (wide) {
        includeWide(ranges, old, next, width);
        background ||= visual && (old.some(s => s.background) || next.some(s => s.background));
    }
    // A hit-only overlay doesn't hide text; text may still inherit a changed background.
    for (let i = b; i < next.length && ranges.length; i++) {
        const cover = next[i]!;
        if ((visual && !cover.glyphs) || (background && !cover.background)) continue;
        if (!wide) {
            subtract(ranges, cover);
            continue;
        }
        // Two separate covers over opposite halves can still pass a
        // background from left to right through a glyph between their layers.
        let { left, right } = cover;
        while (left < right && (crosses(old, left) || crosses(next, left))) left++;
        while (right > left && (crosses(old, right) || crosses(next, right))) right--;
        if (right > left) subtract(ranges, { left, right });
    }
    if (!ranges.length) return ranges;
    if (ranges.length > 1) {
        ranges.sort((x, y) => x.left - y.left);
        let last = 0;
        for (let i = 1; i < ranges.length; i++) {
            const prev = ranges[last]!, current = ranges[i]!;
            if (current.left <= prev.right) prev.right = Math.max(prev.right, current.right);
            else ranges[++last] = current;
        }
        ranges.length = last + 1;
        if (ranges.length > runBudget(width) && b === next.length) {
            return [{ left: 0, right: width }];
        }
    }
    return ranges;
}
