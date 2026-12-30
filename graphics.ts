import { crc32, deflateSync } from "node:zlib";
import type { Frame } from "./drawer";
import type { Graphic } from "./spans";
import type { Bitmap, PixelGrid } from "./surface";
import { sixel } from "./sixel";

type Protocol = "kitty" | "iterm" | "sixel";
export type Position = (y: number, x: number) => string;
type Tile = {
    graphic: Graphic;
    left: number; top: number; right: number; bottom: number;
    id: number;
    dirty: boolean;
};

/** Join adjacent visible runs into rectangles. A modal or a wide glyph can
 * cover part of an image; no protocol has to understand our z-order. */
function tiles(frame: Frame) {
    const result = new Map<number, Tile>();
    const above: Tile[] = [];
    let change = 0;
    for (const [y, row] of frame.rows.entries()) {
        const runs = frame.changes[change]?.y === y ? frame.changes[change++]!.runs : undefined;
        for (let x = 0; x < row.length;) {
            const graphic = row[x]!.graphic;
            if (!graphic) { x++; continue; }
            const left = x++;
            while (x < row.length && row[x]!.graphic === graphic) x++;
            let tile = above[left];
            if (tile?.bottom === y && tile.right === x && tile.graphic === graphic) tile.bottom++;
            else {
                tile = above[left] = { graphic, left, top: y, right: x, bottom: y + 1, id: 0, dirty: false };
                result.set(y * row.length + left, tile);
            }
            // Text output (e.g. a changed background) can erase an inline image.
            if (runs) for (let i = 0; i < runs.length; i += 2) {
                if (runs[i]! < x && runs[i + 1]! > left) { tile.dirty = true; break; }
            }
        }
    }
    return result;
}

function crop({ graphic, left, top, right, bottom }: Tile, { cellWidth, cellHeight }: PixelGrid) {
    const width = (right - left) * cellWidth, height = (bottom - top) * cellHeight;
    if (width === graphic.width && height === graphic.height) return graphic;
    const data = new Uint8Array(width * height * 4);
    let start = ((top - graphic.top) * cellHeight * graphic.width + (left - graphic.left) * cellWidth) * 4;
    for (let y = 0; y < height; y++, start += graphic.width * 4) {
        data.set(graphic.data.subarray(start, start + width * 4), y * width * 4);
    }
    return { width, height, data };
}

// Only 8-bit RGBA is needed here. Use native zlib for both graphics
// protocols so encoding a large photo doesn't stall input during resize.
function pngChunk(type: "IHDR" | "IDAT" | "IEND", data: Uint8Array) {
    const chunk = Buffer.allocUnsafe(data.length + 12);
    chunk.writeUInt32BE(data.length);
    chunk.write(type, 4, "ascii");
    chunk.set(data, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return chunk;
}

function png({ width, height, data }: Omit<Bitmap, "visible">) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // bit depth
    header[9] = 6; // truecolor with alpha
    const stride = width * 4;
    const rows = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        // Each scanline starts with a zero byte (no PNG filter).
        rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(rows, { level: 1 })), pngChunk("IEND", new Uint8Array()),
    ]).toString("base64");
}

function draw(tile: Tile, grid: PixelGrid, protocol: Protocol, position?: Position): string {
    const { left, top, right, bottom, id } = tile;
    const cols = right - left, lines = bottom - top;
    // Keep individual OSCs below 1 MiB, even for incompressible RGBA.
    // Split before cropping so each pixel is copied at most once.
    if (protocol === "iterm" && (cols * grid.cellWidth * 4 + 1) * lines * grid.cellHeight > 750_000) {
        const horizontal = (cols * grid.cellWidth > lines * grid.cellHeight && cols > 1) || lines === 1;
        const middle = horizontal ? left + Math.floor(cols / 2) : top + Math.floor(lines / 2);
        const a = horizontal ? { ...tile, right: middle } : { ...tile, bottom: middle };
        const b = horizontal ? { ...tile, left: middle } : { ...tile, top: middle };
        return draw(a, grid, protocol, position) + draw(b, grid, protocol, position);
    }
    const image = crop(tile, grid);
    const { width, height, data } = image;
    let output = position ? position(top, left) : `\x1b[${top + 1};${left + 1}H`;
    if (protocol === "sixel") return output + sixel(image, left * grid.cellWidth, top * grid.cellHeight);
    if (protocol === "iterm") {
        return output + `\x1b]1337;File=inline=1;width=${cols};height=${lines};preserveAspectRatio=0;doNotMoveCursor=1:${png(image)}\x07`;
    }
    // Direct transfer of zlib-compressed RGBA. No paths or original file
    // metadata reach the terminal. Only the first chunk carries geometry.
    const payload = deflateSync(data, { level: 1 }).toString("base64");
    const header = `a=T,f=32,o=z,i=${id},s=${width},v=${height},c=${cols},r=${lines},C=1,`;
    for (let i = 0; i < payload.length; i += 4096) {
        const more = i + 4096 < payload.length ? 1 : 0;
        output += `\x1b_G${i ? "" : header}q=2,m=${more};${payload.slice(i, i + 4096)}\x1b\\`;
    }
    return output;
}

/** One session owns its placements and probes for graphics only when an image opts in. */
export class Graphics {
    private enabled: boolean;
    private protocol?: Protocol;
    private size?: PixelGrid;
    private askedForSize = false;
    private askedForSixel = false;
    private active = new Map<number, Tile>();

    constructor(env: NodeJS.ProcessEnv, color: boolean, private nextId = 1) {
        const term = env.TERM, program = env.TERM_PROGRAM;
        this.enabled = color && !env.TMUX && !env.STY && !/^(?:screen|tmux|dumb)/.test(term ?? "") && program !== "ClemTUI";
        if (!this.enabled) return;
        if (term === "xterm-kitty" || term === "xterm-ghostty" || env.KITTY_WINDOW_ID ||
            program === "ghostty" || program === "kitty") this.protocol = "kitty";
        else if (program === "iTerm.app" || program === "WezTerm") this.protocol = "iterm";
        // These protocols scale to a cell rectangle even if no size report arrives.
        if (this.protocol) this.size = { cellWidth: 8, cellHeight: 16 };
    }

    get grid() { return this.size; }

    report(sequence: string) {
        if (!this.askedForSize) return false;
        const before = this.grid;
        const size = /^\x1b\[6;(\d+);(\d+)t$/.exec(sequence);
        if (size) {
            const cellWidth = Number(size[2]), cellHeight = Number(size[1]);
            if (cellWidth > 0 && cellWidth <= 128 && cellHeight >= 6 && cellHeight <= 256 &&
                (this.size?.cellWidth !== cellWidth || this.size.cellHeight !== cellHeight)) {
                this.size = { cellWidth, cellHeight, blocksOnly: !this.protocol, reserveLastRow: this.protocol === "sixel" };
            }
        } else if (this.askedForSixel && !this.protocol && /^\x1b\[\?\d+(?:;\d+)*c$/.test(sequence) &&
            sequence.slice(3, -1).split(";").slice(1).includes("4")) {
            // DA1 attribute 4 advertises SIXEL. It also needs a measured cell size.
            this.protocol = "sixel";
            if (this.size) this.size = { ...this.size, blocksOnly: false, reserveLastRow: true };
        }
        return this.grid !== before;
    }

    present(frame: Frame, text: string, canQuery: boolean, position?: Position) {
        if (!this.enabled) return text;
        // Measure the first proportional image, even in block mode. Probe
        // SIXEL separately so enabling highRes doesn't change the fit.
        let query = "";
        if (canQuery && (frame.wantsPixels || frame.needsCellSize)) {
            if (frame.wantsPixels && !this.protocol && (!this.askedForSixel || frame.reset)) {
                this.askedForSixel = true;
                query = "\x1b[c";
            }
            if (!this.askedForSize || frame.reset || (query && !this.size)) {
                this.askedForSize = true;
                query += "\x1b[16t";
            }
        }
        if (!this.protocol || !this.size || (!frame.wantsPixels && !this.active.size)) return query + text;
        // A clipped local frame may still contain previously drawn images.
        const next = tiles(frame);
        let output = "";
        for (const [key, tile] of next) {
            const old = this.active.get(key);
            if (old?.graphic === tile.graphic && old.right === tile.right && old.bottom === tile.bottom &&
                !frame.reset && (!tile.dirty || this.protocol === "kitty")) {
                tile.id = old.id;
                this.active.delete(key);
                continue;
            }
            tile.id = this.nextId++;
            output += draw(tile, this.size, this.protocol, position);
        }
        const remove = this.clear();
        this.active = next;
        return query + remove + text + output;
    }

    clear() {
        let output = "";
        if (this.protocol === "kitty") {
            for (const { id } of this.active.values()) output += `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`;
        }
        this.active.clear();
        return output;
    }
}
