import type { Region } from "./tui";
import type { ClickHandlers, Target } from "./mouse";

const borders = {
    line: "┌┐└┘─│",
    double: "╔╗╚╝═║",
    round: "╭╮╰╯─│",
    bold: "┏┓┗┛━┃",
};
const colors = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
type Command = { region: Region } & (
    | { kind: "clickable"; target: Target }
    | { kind: "text"; lines: readonly string[] }
    | { kind: "box"; border: keyof typeof borders; foreground?: string; background?: string }
);
type Cell = { glyph: string; width: number; style: string; background: string };

// Only known colors or parsed RGB values can reach an escape sequence.
function color(value: string | undefined, background: boolean, depth: number): string {
    if (!value || depth < 4) return "";
    const name = value.toLowerCase();
    const index = colors.indexOf(name);
    if (index >= 0) return String((background ? 40 : 30) + index);
    if (!/^#[a-f0-9]{6}$/.test(name)) return "";
    const rgb = [1, 3, 5].map(i => parseInt(name.slice(i, i + 2), 16));
    if (depth >= 24) return `${background ? 48 : 38};2;${rgb.join(";")}`;
    if (depth >= 8) {
        const code = rgb.reduce((n, v) => n * 6 + Math.round(v / 51), 0);
        return `${background ? 48 : 38};5;${16 + code}`;
    }
    return String((background ? 40 : 30) + rgb.reduce((n, v, i) => n | (v >= 128 ? 1 << i : 0), 0));
}

/** One command buffer per frame. No cells are painted during tree traversal. */
export class Drawer {
    private readonly commands: Command[] = [];
    readonly hits = new Map<number, Target>();
    constructor(private width: number, private height: number) {}

    clickable(region: Region, handlers: ClickHandlers): Target {
        const target = { id: region.path ?? String(this.commands.length), region, handlers };
        this.commands.push({ kind: "clickable", region, target });
        return target;
    }

    private hit(x: number, y: number, target?: Target) {
        const index = y * this.width + x;
        if (target) this.hits.set(index, target);
        else this.hits.delete(index);
    }

    drawBox(region: Region, border: keyof typeof borders, foreground?: string, background?: string) {
        this.commands.push({ kind: "box", region, border, foreground, background });
    }

    drawText(region: Region, lines: readonly string[]) {
        this.commands.push({ kind: "text", region, lines });
    }

    finish(depth: number): string[] {
        this.hits.clear();
        const rows = Array.from({ length: this.height }, () => new Array<Cell | undefined>(this.width));
        // Stable sort preserves JSX order within a layer, including box backgrounds.
        this.commands.sort((a, b) => a.region.z - b.region.z);
        for (const command of this.commands) {
            const { region } = command;
            const x0 = Math.trunc(region.originX ?? region.x), y0 = Math.trunc(region.originY ?? region.y);
            const left = Math.max(0, Math.trunc(region.x)), top = Math.max(0, Math.trunc(region.y));
            const right = Math.trunc(region.x + region.width) - 1;
            const bottom = Math.trunc(region.y + region.height) - 1;
            const end = Math.min(this.width, right + 1);
            const fg = command.kind === "box" ? color(command.foreground, false, depth) : "";
            const bg = command.kind === "box" ? color(command.background, true, depth) : "";
            for (let y = top; y <= bottom && y < this.height; y++) {
                const row = rows[y]!;
                if (command.kind === "clickable") {
                    for (let x = left; x < end; x++) this.hit(x, y, command.target);
                } else if (command.kind === "text") {
                    let x = x0;
                    const line = command.lines[y - y0] ?? "";
                    for (const { segment } of graphemes.segment(line)) {
                        if (x >= end) break;
                        const width = Bun.stringWidth(segment);
                        if (width > 0 && x >= left && x + width <= end) {
                            paint(row, x, segment, width, "", "");
                            for (let i = 0; i < width; i++) this.hit(x + i, y, region.target);
                        }
                        x += width;
                    }
                } else {
                    const glyphs = borders[command.border];
                    for (let x = left; x < end; x++) {
                        const edge = y === y0 ? 0 : y === bottom ? 2 : -1;
                        const glyph = edge >= 0 ? glyphs[x === x0 ? edge : x === right ? edge + 1 : 4]
                            : x === x0 || x === right ? glyphs[5] : undefined;
                        if (glyph || command.background) {
                            paint(row, x, glyph ?? " ", 1, glyph ? fg : "", bg);
                            this.hit(x, y, region.target);
                        }
                    }
                }
            }
        }
        return rows.map(serialize);
    }
}

function paint(row: (Cell | undefined)[], x: number, glyph: string, width: number, fg: string, bg: string) {
    const background = bg || row[x]?.background || "";
    // Covering either half of a wide glyph must also erase the other half.
    for (let i = x; i < x + width; i++) {
        const old = row[i];
        if (old && old.width !== 1) {
            const other = old.width === 0 ? i - 1 : i + 1;
            row[other] = { glyph: " ", width: 1, style: old.background, background: old.background };
        }
    }
    const style = fg && background ? `${fg};${background}` : fg || background;
    row[x] = { glyph, width, style, background };
    if (width === 2) row[x + 1] = { glyph: "", width: 0, style, background };
}

function serialize(row: (Cell | undefined)[]): string {
    let output = "", style = "";
    for (const cell of row) {
        const next = cell?.style ?? "";
        if (next !== style) {
            output += next ? `\x1b[0;${next}m` : "\x1b[0m";
            style = next;
        }
        output += cell?.glyph ?? " ";
    }
    return style ? output + "\x1b[0m" : output.trimEnd();
}
