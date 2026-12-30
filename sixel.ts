import type { RGBAImage } from "./image";

// Keep register numbers stable between images: some terminals share a
// palette across the screen. Use 216 cube colors plus 40 shades of gray.
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function index(r: number, g: number, b: number, x: number, y: number) {
    if (r === g && g === b) return 216 + Math.round(r * 39 / 255);
    const bias = (bayer[(y & 3) * 4 + (x & 3)]! + 0.5) / 16;
    return Math.floor(r / 51 + bias) * 36 + Math.floor(g / 51 + bias) * 6 + Math.floor(b / 51 + bias);
}

function define(i: number) {
    const gray = Math.round((i - 216) * 100 / 39);
    const rgb = i >= 216 ? `${gray};${gray};${gray}`
        : `${Math.floor(i / 36) * 20};${Math.floor(i / 6) % 6 * 20};${i % 6 * 20}`;
    return `#${i};2;${rgb}`;
}

function repeat(bits: number, count: number) {
    const char = String.fromCharCode(63 + bits);
    return count > 3 ? `!${count}${char}` : char.repeat(count);
}

/** A SIXEL is a column of six pixels in a single color. Send only the
 * color planes used by each band, leaving zero bits transparent. */
export function sixel({ width, height, data }: RGBAImage, left = 0, top = 0) {
    const planes: number[][] = [];
    let palette = "", body = "";
    for (let y = 0; y < height; y += 6) {
        const used: number[] = [];
        const end = Math.min(y + 6, height);
        for (let x = 0; x < width; x++) {
            for (let row = y, p = (y * width + x) * 4; row < end; row++, p += width * 4) {
                // SIXEL has binary transparency. Dither partial alpha, keeping
                // the pattern aligned when an overlay splits the picture.
                const alpha = data[p + 3]!;
                if (alpha < 255 && alpha < bayer[((x + left) & 3) * 4 + ((row + top) & 3)]! * 16 + 8) continue;
                const color = index(data[p]!, data[p + 1]!, data[p + 2]!, x + left, row + top);
                let plane = planes[color];
                if (!plane) {
                    planes[color] = plane = [];
                    palette += define(color);
                }
                // Pack the column and its six bits together. Sparse planes
                // avoid scanning the whole band once for every palette entry.
                const n = plane.length, bit = 1 << (row - y);
                if (!n) used.push(color);
                if (n && plane[n - 1]! >>> 6 === x) plane[n - 1] = plane[n - 1]! | bit;
                else plane.push(x << 6 | bit);
            }
        }
        if (y) body += "-";
        const band: string[] = [];
        for (const color of used) {
            const plane = planes[color]!;
            band.push(`#${color}`);
            for (let i = 0, x = 0; i < plane.length;) {
                const entry = plane[i++]!, start = entry >>> 6, bits = entry & 63;
                if (start > x) band.push(repeat(0, start - x));
                x = start + 1;
                while (i < plane.length && plane[i] === (x << 6 | bits)) { i++; x++; }
                band.push(repeat(bits, x - start));
            }
            band.push("$");
            plane.length = 0;
        }
        body += band.join("");
    }
    return `\x1bP0;1;q"1;1;${width};${height}${palette}${body}\x1b\\`;
}
