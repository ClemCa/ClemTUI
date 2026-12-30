/** @jsxImportSource clemtui */
import { read } from "./controls";
import type { OnDispose, SizeProps } from "./jsx-runtime";
import { CreateSignal, SetSignal, unwrap } from "./signal";
import { color, rgb } from "./spans";
import { surface, type Paint, type PaintPixels, type PixelGrid, type SurfaceProps } from "./surface";

export type RGBAImage = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
export type ImageSource = string | Blob | ArrayBuffer | Uint8Array | RGBAImage;
export type ImageFit = "cover" | "fill" | "stretch";
type PictureProps = SizeProps & {
    src: ImageSource;
    fit?: ImageFit;
    alt?: string;
    onError?: (error: Error) => void;
};
export type ImageProps = PictureProps & {
    /** Request terminal-native pixels, falling back to colored half blocks or ASCII. */
    highRes?: boolean;
};
export type ASCIIProps = PictureProps & {
    /** Printable ASCII, from dark to light. */
    ramp?: string;
    color?: string;
};

async function decode(src: Exclude<ImageSource, RGBAImage>): Promise<RGBAImage> {
    // Let Bun handle codecs, orientation and the large downsample off-thread.
    // Normalize to 8-bit RGBA before reading pixels; never pass input bytes to stdout.
    const bytes = await new Bun.Image(src, { maxPixels: 64_000_000 })
        .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 0 }).bytes();
    const { decode } = await import("fast-png");
    const { width, height, data, channels, depth } = decode(bytes);
    if (depth !== 8 || channels !== 4 || data instanceof Uint16Array) throw new Error("Expected RGBA pixels");
    return { width, height, data };
}

function naturalSize(image: RGBAImage): SurfaceProps["measure"] {
    // A terminal cell is approximately twice as tall as it is wide.
    const ratio = image.width * 2 / image.height;
    return (available, width, height) => {
        if (width !== undefined) return { width, height: height ?? (width && Math.max(1, Math.round(width / ratio))) };
        if (height !== undefined) return { width: height && Math.max(1, Math.round(height * ratio)), height };
        // Multiply before dividing so exact fits don't round up to an extra row or column.
        return {
            width: Math.min(image.width, available.width, Math.ceil(available.height * image.width * 2 / image.height)),
            height: Math.min(Math.ceil(image.height / 2), available.height,
                Math.ceil(available.width * image.height / (image.width * 2))),
        };
    };
}

/** Map pixel or cell boundaries back to source coordinates before viewport clipping. */
function sampler({ width, height, data }: RGBAImage, cols: number, rows: number, fit: ImageFit,
    target: "pixels" | "ascii" | PixelGrid) {
    const blocks = typeof target === "object";
    const cellWidth = blocks ? target.cellWidth : 1;
    const cellHeight = blocks ? target.cellHeight : target === "ascii" ? 2 : 1;
    function axis(source: number, count: number, cell: number, otherSource: number, otherPixels: number) {
        // Fitting the other axis would give numerator / denominator samples
        // per source pixel here. Delay division so exact edges stay exact.
        const denominator = otherSource * cell;
        const margin = (count * denominator - source * otherPixels) / 2;
        if (fit === "stretch" || (fit === "fill" ? margin <= 0 : margin >= 0)) {
            return { at: (i: number) => i * source / count, pad: 0 };
        }
        if (target === "ascii") {
            // Character art uses a whole number of glyphs.
            const length = Math.max(1, Math.round(source * otherPixels / denominator));
            const start = Math.floor((count - length) / 2);
            return { at: (i: number) => Math.min(source, Math.max(0, (i - start) * source / length)), pad: 0 };
        }
        const at = (i: number) => (i * denominator - margin) / otherPixels;
        if (margin < 0) return { at, pad: 0 }; // Center crop, including half-sample offsets.
        // Start with the same pixel margin in both modes. Only snap the two
        // outer edges; internal samples stay on the original projection.
        const pixels = Math.min(Math.floor((count * cell - 1) / 2), Math.ceil(margin / otherSource - 0.5));
        // Keep at least one eighth on each side of the midpoint, even for
        // a hairline centered between two cells.
        const pad = blocks ? Math.min(count * 4 - 1, Math.round(pixels * 8 / cell)) / 8 : pixels;
        const extent = count * cell - pixels * 2;
        const stroke = blocks && count % 2 && extent <= cell / 2 ? extent / cell : 0;
        return { at: (i: number) => i <= pad ? 0 : i >= count - pad ? source : at(i), pad, stroke };
    }
    const column = axis(width, cols, cellWidth, height, rows * cellHeight);
    const line = axis(height, rows, cellHeight, width, cols * cellWidth);

    function sample(x: number, y: number, step = 1) {
        const x0 = column.at(x), x1 = column.at(x + 1);
        const y0 = line.at(y), y1 = line.at(y + step);
        if (x1 <= x0 || y1 <= y0) return 0;
        const col = Math.floor(x0), row = Math.floor(y0);
        // At native size or when enlarging, most samples cover just one pixel.
        if (x1 <= col + 1 && y1 <= row + 1) {
            const i = (row * width + col) * 4;
            return data[i + 3] ? data[i]! << 24 | data[i + 1]! << 16 | data[i + 2]! << 8 | data[i + 3]! : 0;
        }
        // Area average in premultiplied alpha so transparent pixels never tint a thumbnail.
        let r = 0, g = 0, b = 0, total = 0;
        for (let j = row; j < y1; j++) {
            const dy = Math.min(j + 1, y1) - Math.max(j, y0);
            for (let i = col; i < x1; i++) {
                const index = (j * width + i) * 4;
                const weight = data[index + 3]! * dy * (Math.min(i + 1, x1) - Math.max(i, x0));
                total += weight;
                r += weight * data[index]!;
                g += weight * data[index + 1]!;
                b += weight * data[index + 2]!;
            }
        }
        if (!total) return 0;
        const alpha = Math.max(1, Math.round(total / ((x1 - x0) * (y1 - y0))));
        return Math.round(r / total) << 24 | Math.round(g / total) << 16 | Math.round(b / total) << 8 | alpha;
    }
    // Both edges can land in the same cell. A centered line approximates
    // these thin images better than a block anchored to either side.
    const stroke = column.stroke ? (column.stroke <= 0.25 ? "│" : "┃")
        : line.stroke ? (line.stroke <= 0.125 ? "─" : "━") : undefined;
    return { sample, left: column.pad, top: line.pad, stroke };
}

function pixels(image: RGBAImage | undefined, fit: ImageFit): PaintPixels {
    return (view, { cellWidth, cellHeight }) => {
        // A sized, loading surface lets us ask for cell dimensions during decode.
        if (!image) return;
        const columns = view.right - view.left;
        const width = columns * cellWidth, height = (view.bottom - view.top) * cellHeight;
        // Bound both allocation and encoding work, even for an implausibly large size report.
        if (width * height > 4_194_304) return;
        const data = new Uint8Array(width * height * 4);
        const visible = new Uint8Array(columns * (view.bottom - view.top));
        const { sample } = sampler(image, view.width * cellWidth, view.height * cellHeight, fit, "pixels");
        for (let y = 0, i = 0; y < height; y++) {
            const row = Math.floor(y / cellHeight) * columns;
            for (let x = 0; x < width; x++, i += 4) {
                const pixel = sample(view.left * cellWidth + x, view.top * cellHeight + y);
                if (!pixel) continue;
                data[i] = pixel >>> 24;
                data[i + 1] = pixel >>> 16;
                data[i + 2] = pixel >>> 8;
                data[i + 3] = pixel;
                visible[row + Math.floor(x / cellWidth)] = 1;
            }
        }
        return { width, height, data, visible };
    };
}

// Number of eighths to paint in a cell with a single partial edge.
function edge(i: number, count: number, pad: number) {
    if (!pad || 2 * i + 1 === count) return 0;
    const inset = pad - Math.min(i, count - i - 1);
    return inset > 0 && inset < 1 ? (1 - inset) * 8 : 0;
}

function cells(image: RGBAImage | undefined, mode: ImageFit, ascii: boolean, chars: string, tint?: string): Paint {
    return (view, put, grid) => {
        if (!image) return;
        const plain = ascii || view.depth < 4;
        const { sample, left, top, stroke } = sampler(image, view.width, view.height, mode,
            plain ? "ascii" : grid ?? { cellWidth: 8, cellHeight: 16 });
        const foreground = color(tint, false, view.depth);

        function paintEdge(x: number, y: number, amount: number, side: boolean) {
            // The margin needs one of the cell's two colors. Average the
            // visible part of the image for the other, respecting alpha.
            const rgba = sample(x, y);
            if (!rgba) return;
            const ink = rgb(rgba >>> 8, false, view.depth);
            if (stroke) return put(x, y, stroke, ink);
            const reverse = side ? x < view.width / 2 : y >= view.height / 2;
            if ((rgba & 255) < 255 && (side || amount > 4)) {
                const upper = sample(x, y, 0.5), lower = sample(x, y + 0.5, 0.5);
                if (!upper || !lower) {
                    if (!side || amount >= 6) put(x, y, upper ? "▀" : "▄", ink);
                    else put(x, y, upper ? reverse ? "▝" : "▘" : reverse ? "▗" : "▖", ink);
                    return;
                }
            }
            // Unicode has all eighths from the left and bottom. For the
            // missing right/top blocks, invert the complementary glyph.
            const blocks = side ? " ▏▎▍▌▋▊▉" : " ▁▂▃▄▅▆▇";
            if (!reverse) put(x, y, blocks[amount]!, ink);
            else if (amount === 4) put(x, y, side ? "▐" : "▀", ink);
            else if (amount === 1) put(x, y, side ? "▕" : "▔", ink);
            else put(x, y, blocks[8 - amount]!, `7;${ink}`);
        }

        const right = Math.min(view.right, view.width - Math.floor(left));
        const bottom = Math.min(view.bottom, view.height - Math.floor(top));
        for (let y = Math.max(view.top, Math.floor(top)); y < bottom; y++) {
            const across = edge(y, view.height, top);
            for (let x = Math.max(view.left, Math.floor(left)); x < right; x++) {
                if (plain) {
                    const rgba = sample(x, y);
                    if (!rgba) continue;
                    const pixel = rgba >>> 8;
                    const light = (pixel >> 16) * 0.2126 + ((pixel >> 8) & 255) * 0.7152 + (pixel & 255) * 0.0722;
                    put(x, y, chars[Math.round(light / 255 * (chars.length - 1))]!, foreground);
                    continue;
                }
                const side = edge(x, view.width, left);
                if (side || across || stroke) {
                    paintEdge(x, y, side || across, !!side);
                    continue;
                }
                const upper = sample(x, y, 0.5), lower = sample(x, y + 0.5, 0.5);
                if (upper) put(x, y, "▀", rgb(upper >>> 8, false, view.depth),
                    lower ? rgb(lower >>> 8, true, view.depth) : "");
                else if (lower) put(x, y, "▄", rgb(lower >>> 8, false, view.depth));
            }
        }
    };
}

function picture(ascii: boolean, onDispose: OnDispose) {
    const loaded = CreateSignal<RGBAImage | Error | undefined>(undefined);
    let previous: ImageSource | undefined;
    let generation = 0;
    let reported = false;
    let cached: { image?: RGBAImage; mode: ImageFit; native: boolean; chars: string; tint?: string;
        props: Pick<SurfaceProps, "measure" | "paint" | "pixels"> } | undefined;
    onDispose(() => { generation++; loaded[Symbol.dispose](); });

    return ({ src, fit = "fill", alt = "[image unavailable]", onError, ramp = " .:-=+*#%@", color: ink,
        highRes, ...size }: ImageProps & ASCIIProps) => {
        const source = read(src);
        if (source !== previous) {
            previous = source;
            cached = undefined;
            reported = false;
            const request = ++generation;
            if (typeof source === "object" && "data" in source) {
                const { width, height, data } = source;
                const valid = Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0
                    && (data instanceof Uint8Array || data instanceof Uint8ClampedArray) && data.length === width * height * 4;
                SetSignal(loaded, valid ? source : new Error("Expected width × height × 4 RGBA bytes"));
            } else {
                SetSignal(loaded, undefined);
                const accept = (result: RGBAImage | Error) => {
                    if (generation === request) SetSignal(loaded, result);
                };
                decode(source).then(accept, error => accept(error instanceof Error ? error : new Error(String(error))));
            }
        }
        const image = unwrap(loaded);
        if (image instanceof Error) {
            if (!reported) { reported = true; onError?.(image); }
            return <vertical {...size}><text>{alt}</text></vertical>;
        }
        const mode = read(fit), chars = read(ramp), tint = read(ink), native = !ascii && !!read(highRes);
        if (!/^[ -~]+$/.test(chars)) throw new Error("ASCII ramp must contain printable ASCII characters");
        // A new callback or expand object from the parent must not make us
        // resample and retransmit a large, unchanged image.
        if (!cached || cached.image !== image || cached.mode !== mode || cached.native !== native ||
            cached.chars !== chars || cached.tint !== tint) {
            cached = { image, mode, native, chars, tint, props: {
                measure: image && naturalSize(image),
                pixels: native ? pixels(image, mode) : undefined,
                paint: cells(image, mode, ascii, chars, tint),
            } };
        }
        return surface({ ...size, ...cached.props, needsCellSize: !ascii && mode !== "stretch" });
    };
}

export function Image(_: ImageProps, onDispose: OnDispose) { return picture(false, onDispose); }
export function ASCII(_: ASCIIProps, onDispose: OnDispose) { return picture(true, onDispose); }
