import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { decode, encode } from "fast-png";
import { CreateSignal, Image, SetSignal, type Component, type ImageFit, type RGBAImage } from "clemtui";
import { Drawer } from "./drawer";
import { Graphics } from "./graphics";
import { Input } from "./keyboard";
import { sixel } from "./sixel";
import { frameDiff } from "./terminal";
import { Tree } from "./tree";

const stripe: RGBAImage = { width: 4, height: 1, data: new Uint8Array([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
]) };

// Poorly compressible pixels exercise the transfer limits.
function noise(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    let seed = 49;
    for (let i = 0; i < data.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = i % 4 === 3 ? 1 + (seed >>> 24) % 255 : seed >>> 24;
    }
    return { width, height, data };
}

function mount(page: Component, env: NodeJS.ProcessEnv, depth = 24, invalidate = () => {}) {
    const tree = new Tree(page, {}, invalidate);
    const drawer = new Drawer();
    const graphics = new Graphics(env, depth >= 4);
    return {
        drawer, graphics,
        draw(width: number, height: number, canQuery = true) {
            const { commands } = tree.refresh().layout(width, height);
            const frame = drawer.compose(commands, width, height, depth, graphics.grid);
            const text = frameDiff(frame);
            return { frame, text, output: graphics.present(frame, text, canQuery) };
        },
        [Symbol.dispose]() { graphics.clear(); tree.dispose(); },
    };
}

test("native graphics are opt-in, reactive, and disabled for plain and nested terminals", () => {
    const highRes = CreateSignal(false);
    const page = () => <Image src={stripe} width={4} height={1} fit="stretch" highRes={highRes} />;
    using kitty = mount(page, { TERM: "xterm-kitty" });
    const normal = kitty.draw(4, 1);
    expect(normal.output).toBe(normal.text);
    expect(normal.text).toContain("▀");
    highRes.value = true;
    expect(kitty.draw(4, 1).output).toContain("\x1b_Ga=T");
    for (const env of [{ TERM: "screen-256color" }, { TERM: "tmux" }, { TMUX: "1" }, { STY: "1" },
        { TERM_PROGRAM: "ClemTUI" }, { TERM: "dumb" }]) {
        using nested = mount(page, { ...env, KITTY_WINDOW_ID: "2" });
        expect(nested.draw(4, 1).output).toBe(normal.text);
    }
    using plain = mount(page, { TERM_PROGRAM: "iTerm.app" }, 1);
    const ascii = plain.draw(4, 1);
    expect(ascii.output).toBe(ascii.text);
    expect(ascii.frame.rows[0]!.map(c => c.glyph).join("")).toBe(":*.@");
    highRes.value = false;
    const back = kitty.draw(4, 1);
    expect(back.output).toContain("\x1b_Ga=d,d=I,");
    expect(back.output).toContain("▀");
    expect(kitty.graphics.clear()).toBe("");
});

test("Kitty sends compressed RGBA in quiet chunks, then deletes only its own placements", () => {
    const src = noise(64, 32);
    using app = mount(() => <image src={src} highRes flexWidth={100} flexHeight={100} />, { TERM: "xterm-ghostty" });
    const { output } = app.draw(8, 2);
    const chunks = [...output.matchAll(/\x1b_G([^;]+);([^ \x1b]+)\x1b\\/g)];
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]![1]).toContain("a=T,f=32,o=z,i=1,s=64,v=32,c=8,r=2,C=1,q=2,m=1");
    expect(chunks.at(-1)![1]).toBe("q=2,m=0");
    expect(chunks.every(c => c[2]!.length <= 4096)).toBe(true);
    expect(inflateSync(Buffer.from(chunks.map(c => c[2]).join(""), "base64"))).toEqual(Buffer.from(src.data));
    expect(app.draw(8, 2).output).toBe("");
    expect(app.graphics.report("\x1b[6;19;10t")).toBe(true);
    const resized = app.draw(6, 3).output;
    expect(resized).toContain("\x1b_Ga=d,d=I,i=1,q=2\x1b\\");
    expect(resized).toContain("i=2,s=60,v=57,c=6,r=3");
    expect(app.graphics.clear()).toBe("\x1b_Ga=d,d=I,i=2,q=2\x1b\\");
});

test("large inline PNGs split on cell boundaries and reassemble without losing pixels or alpha", () => {
    const cols = 99, rows = 37;
    const src = noise(cols * 8, rows * 16);
    using app = mount(() => <image src={src} highRes width={cols} height={rows} />, { TERM_PROGRAM: "WezTerm" });
    const { output } = app.draw(cols, rows);
    const packets = [...output.matchAll(/\x1b\[(\d+);(\d+)H\x1b\]1337;File=inline=1;width=(\d+);height=(\d+);[^:]+:([^\x07]+)\x07/g)];
    expect(packets.length).toBeGreaterThan(1);
    const restored = Buffer.alloc(src.data.length);
    for (const [packet, y, x, w, h, png] of packets) {
        expect(packet.length).toBeLessThan(1024 * 1024);
        const { width, height, data } = decode(Buffer.from(png!, "base64"), { checkCrc: true });
        expect([width, height]).toEqual([Number(w) * 8, Number(h) * 16]);
        const offset = (Number(y) - 1) * 16 * src.width + (Number(x) - 1) * 8;
        for (let row = 0; row < height; row++) {
            restored.set(data.subarray(row * width * 4, (row + 1) * width * 4), (offset + row * src.width) * 4);
        }
    }
    expect(restored.equals(src.data)).toBe(true);
    expect(app.draw(cols, rows).output).toBe("");
});

test("native pixels use the cell aspect ratio for fill and cover, and stretch independently", () => {
    const fit = CreateSignal<ImageFit>("fill");
    using app = mount(() => <Image highRes src={stripe} width={1} height={1} fit={fit} />, { TERM_PROGRAM: "iTerm.app" });
    function pixels() {
        const { output } = app.draw(1, 1);
        const payload = /\x1b\]1337;File=inline=1;width=1;height=1;preserveAspectRatio=0;doNotMoveCursor=1:(.+)\x07/.exec(output);
        const { width, height, data } = decode(Buffer.from(payload![1]!, "base64"));
        expect([width, height]).toEqual([8, 16]);
        return (x: number, y: number) => Array.from(data.subarray((y * width + x) * 4, (y * width + x + 1) * 4));
    }
    const fill = pixels();
    expect(fill(0, 0)).toEqual([0, 0, 0, 0]);
    expect(fill(0, 7)).toEqual([255, 0, 0, 255]);
    fit.value = "cover";
    const cover = pixels();
    expect(cover(0, 0)).toEqual([0, 255, 0, 255]);
    expect(cover(7, 15)).toEqual([0, 0, 255, 255]);
    fit.value = "stretch";
    const stretch = pixels();
    expect(stretch(0, 0)).toEqual([255, 0, 0, 255]);
    expect(stretch(7, 15)).toEqual([255, 255, 255, 255]);
});

test("the media demo keeps the same center when toggling half blocks and native pixels", () => {
    const src = { width: 16, height: 9, data: new Uint8Array(16 * 9 * 4).fill(255) };
    const highRes = CreateSignal(false);
    using app = mount(() => <Image src={src} flexWidth={100} flexHeight={100} highRes={highRes} />,
        { TERM: "xterm-kitty" });
    const first = app.draw(37, 8);
    const row = first.frame.rows[4]!;
    const left = row.findIndex(c => c.glyph === "▀");
    const right = row.findLastIndex(c => c.glyph === "▀") + 1;
    expect((left + right) / 2).toBe(18.5);
    expect(first.output).toContain("\x1b[16t");
    expect(first.output).not.toContain("\x1b_G");
    expect(app.graphics.report("\x1b[6;19;10t")).toBe(true);

    // At 10×19 pixels per cell the image is 270 pixels wide in a 370-pixel pane.
    for (const native of [false, true, false]) {
        highRes.value = native;
        const { frame } = app.draw(37, 8);
        const line = frame.rows[4]!.map(c => c.graphic ? "#" : c.glyph).join("");
        expect(line).toBe("     " + (native ? "#" : "▀").repeat(27) + "     ");
    }
    expect(app.draw(37, 8).output).toBe("");
});

test("an odd cover crop samples both sides of the center before clipping", () => {
    const highRes = CreateSignal(false);
    using app = mount(() => <absolute x={-1} width={3} height={1}>
        <image src={stripe} fit="cover" width={3} height={1} highRes={highRes} />
    </absolute>, { TERM_PROGRAM: "WezTerm" });
    // Fitting eight samples into three columns crops 2.5 columns from each edge.
    const blocks = app.draw(2, 1).frame.rows[0]!;
    expect(blocks[0]!.style).toBe("38;2;0;128;128;48;2;0;128;128");
    highRes.value = true;
    const pixels = app.draw(2, 1).frame.rows[0]![0]!.graphic!;
    expect(Array.from(pixels.data.slice(3 * 4, 5 * 4))).toEqual([0, 255, 0, 255, 0, 0, 255, 255]);
});

test("fill tracks native width and height as the demo pane resizes", () => {
    const src = { width: 16, height: 9, data: new Uint8Array(16 * 9 * 4).fill(255) };
    const highRes = CreateSignal(false);
    using app = mount(() => <Image src={src} flexWidth={100} flexHeight={100} highRes={highRes} />,
        { TERM: "xterm-kitty" });
    app.draw(38, 8);
    app.graphics.report("\x1b[6;19;10t");
    for (const [w, h, expected, margin] of [
        [38, 8, "     ▐" + "▀".repeat(26) + "▌     ", 55],
        [43, 10, "    ▋" + "▀".repeat(33) + "▍    ", 46],
        [32, 11, "▂" + "▀".repeat(9) + "▆", 14],
    ] as const) {
        highRes.value = false;
        const { rows } = app.draw(w, h).frame;
        const column = w === 32;
        const line = column ? rows.map(row => row[0]!) : rows[0]!;
        expect(line.map(cell => cell.glyph).join("")).toBe(expected);
        highRes.value = true;
        const bitmap = app.draw(w, h).frame.rows[0]!.find(c => c.graphic)!.graphic!;
        const length = column ? bitmap.height : bitmap.width;
        const stride = column ? bitmap.width * 4 : 4;
        const alpha = Array.from({ length }, (_, i) => bitmap.data[i * stride + 3]);
        expect([alpha.findIndex(Boolean), length - 1 - alpha.findLastIndex(Boolean)]).toEqual([margin, margin]);
    }
});

test("the first block image on xterm measures its cells before highRes is enabled", () => {
    const highRes = CreateSignal(false);
    const src = { width: 16, height: 9, data: new Uint8Array(16 * 9 * 4).fill(255) };
    using app = mount(() => <image src={src} width={38} height={8} highRes={highRes} />, { TERM: "xterm" });
    const first = app.draw(38, 9);
    expect(first.output).toBe("\x1b[16t" + first.text);
    expect(app.graphics.report("\x1b[?63;4c")).toBe(false); // Unsolicited DA1.
    expect(app.graphics.report("\x1b[6;19;10t")).toBe(true);
    const blocks = app.draw(38, 9);
    expect(blocks.frame.rows[0]!.map(c => c.glyph).join("")).toBe("     ▐" + "▀".repeat(26) + "▌     ");
    highRes.value = true;
    expect(app.draw(38, 9).output).toBe("\x1b[c");
    expect(app.graphics.report("\x1b[?63;4c")).toBe(true);
    expect(app.draw(38, 9).output).toContain('\x1bP0;1;q"1;1;280;152');
    highRes.value = false;
    expect(app.draw(38, 9).frame.rows).toEqual(blocks.frame.rows);
});

test("fractional letterboxing keeps equal margins and includes both source edges on resize", () => {
    const src = { width: 16, height: 9, data: new Uint8Array(16 * 9 * 4) };
    for (let i = 0; i < 16 * 9; i++) {
        src.data[i * 4] = i % 16 === 0 || i % 16 === 15 ? 255 : 0;
        src.data[i * 4 + 3] = 255;
    }
    using app = mount(() => <image src={src} flexWidth={100} flexHeight={100} />, { TERM: "xterm-kitty" });
    app.draw(37, 8);
    app.graphics.report("\x1b[6;15;8t");
    // At 8×15 pixels per cell each margin covers five pixels. The two
    // outer cells contain only red; the adjacent cells include a little red.
    const row = app.draw(8, 2).frame.rows[0]!;
    expect(row.map(c => c.glyph).join("")).toBe("▋▀▀▀▀▀▀▍");
    expect(row[0]!.style).toBe("7;38;2;255;0;0");
    expect(row[7]!.style).toBe("38;2;255;0;0");
    expect(row[1]!.style).toBe("38;2;21;0;0;48;2;21;0;0");
    expect(row[6]!.style).toBe(row[1]!.style);
});

test("fill draws mirrored eighths on all four edges and inherits the background", () => {
    const src = CreateSignal<RGBAImage>(stripe);
    const background = CreateSignal("blue");
    using app = mount(() => <screen>
        <text background={background}>....</text>
        <image src={src} flexWidth={100} flexHeight={100} />
    </screen>, {});
    for (let n = 1; n <= 7; n++) {
        // 2 + n/4 columns, centered over four columns. Top red, bottom blue.
        const width = 8 + n, data = new Uint8Array(width * 8 * 4);
        for (let i = 0; i < width * 8; i++) data.set(i < width * 4 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
        SetSignal(src, { width, height: 8, data });
        const row = app.draw(4, 1).frame.rows[0]!;
        const inverse = n === 1 || n === 4 ? "" : "7;";
        expect(row[0]).toMatchObject({ glyph: "▕▊▋▐▍▎▏"[n - 1], style: inverse + "38;2;128;0;128;44" });
        expect(row[3]).toMatchObject({ glyph: "▏▎▍▌▋▊▉"[n - 1], style: "38;2;128;0;128;44" });
        expect(row[1]).toMatchObject({ glyph: "▀", style: "38;2;255;0;0;48;2;0;0;255" });
        // Same fractions vertically. The top edge paints from the bottom up.
        SetSignal(src, { width: 4, height: 8 + n, data: new Uint8Array(4 * (8 + n) * 4).fill(255) });
        const rows = app.draw(2, 4).frame.rows;
        expect(rows[0]![0]).toMatchObject({ glyph: "▁▂▃▄▅▆▇"[n - 1], style: "38;2;255;255;255;44" });
        expect(rows[3]![0]).toMatchObject({ glyph: "▔▆▅▀▃▂▁"[n - 1], style: inverse + "38;2;255;255;255" });
    }
    background.value = "green";
    expect(app.draw(2, 4).frame.rows[0]![0]!.background).toBe("42");
    expect(app.draw(2, 4).output).toBe("");
});

test("a half-width edge with transparent pixels uses a quadrant, even when clipped", () => {
    const src = { width: 3, height: 2, data: new Uint8Array([
        255, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0,
        0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 255, 255,
    ]) };
    const x = CreateSignal(0);
    using app = mount(() => <absolute x={x} width={4} height={1}>
        <image src={src} width={4} height={1} />
    </absolute>, {});
    const row = app.draw(4, 1).frame.rows[0]!;
    expect(row[0]).toMatchObject({ glyph: "▝", style: "38;2;255;0;0" });
    expect(row[3]).toMatchObject({ glyph: "▖", style: "38;2;0;0;255" });
    x.value = -1;
    expect(app.draw(3, 1).frame.rows[0]).toEqual(row.slice(1));
});

test("very thin fill images stay visible and centered when opposite edges share a cell", () => {
    const solid = (width: number, height: number) => ({
        width, height, data: new Uint8Array(width * height * 4).fill(255),
    });
    const src = CreateSignal(solid(1, 24));
    using app = mount(() => <image src={src} width={3} height={3} />, {});
    const draw = () => app.draw(3, 3).frame.rows.map(row => row.map(c => c.glyph).join(""));
    expect(draw()).toEqual([" │ ", " │ ", " │ "]);
    SetSignal(src, solid(1, 12));
    expect(draw()).toEqual([" ┃ ", " ┃ ", " ┃ "]);
    SetSignal(src, solid(24, 1));
    expect(draw()).toEqual(["   ", "───", "   "]);
    SetSignal(src, solid(6, 1));
    expect(draw()).toEqual(["   ", "━━━", "   "]);
});

test("transparent edges on an exact cell boundary stay symmetric in both modes", () => {
    const src = { width: 7, height: 4, data: new Uint8Array(7 * 4 * 4) };
    for (let y = 0; y < 4; y++) {
        for (const x of [0, 6]) src.data.fill(255, (y * 7 + x) * 4, (y * 7 + x + 1) * 4);
    }
    const highRes = CreateSignal(false);
    using app = mount(() => <image src={src} width={27} height={8} highRes={highRes} />, { TERM: "xterm-kitty" });
    app.draw(27, 8);
    app.graphics.report("\x1b[6;19;10t");
    // Two pixels of padding plus a 38-pixel stripe fill exactly four cells.
    for (const native of [false, true]) {
        highRes.value = native;
        const row = app.draw(27, 8).frame.rows[0]!;
        const mask = row.map(c => c.graphic || c.glyph !== " " ? "#" : " ").join("");
        expect(mask).toBe("####" + " ".repeat(19) + "####");
    }
});

test("sized images negotiate cell dimensions while their source decodes", async () => {
    const pending = Promise.withResolvers<void>();
    const src = encode(stripe);
    using app = mount(() => <Image src={src} highRes width={4} height={2} fit="stretch" />,
        { TERM_PROGRAM: "kitty" }, 24, pending.resolve);
    const loading = app.draw(4, 2);
    expect(loading.output).toContain("\x1b[16t");
    expect(loading.output).not.toContain("\x1b_G");
    app.graphics.report("\x1b[6;19;10t");
    await pending.promise;
    const ready = app.draw(4, 2);
    expect(ready.output).toContain("s=40,v=38,c=4,r=2");
    expect(ready.output).not.toContain("\x1b[16t");
});

test("scrolling crops at the allocated image size and replaces the previous placement", () => {
    const offset = CreateSignal(0);
    const src = { ...stripe, width: 1, height: 4 };
    using app = mount(() => <clickable width={1} height={2} scrollY={offset}>
        <image src={src} highRes width={1} height={4} fit="stretch" />
    </clickable>, { TERM: "xterm-kitty" });
    const first = app.draw(1, 2).frame.rows[0]![0]!.graphic!;
    expect(Array.from(first.data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(first.data.subarray(-4))).toEqual([0, 255, 0, 255]);
    offset.value = 2;
    const moved = app.draw(1, 2);
    const second = moved.frame.rows[0]![0]!.graphic!;
    expect(moved.output).toContain("a=d,d=I,i=1,");
    expect(Array.from(second.data.subarray(0, 4))).toEqual([0, 0, 255, 255]);
    expect(Array.from(second.data.subarray(-4))).toEqual([255, 255, 255, 255]);
});

test("transparent cells leave underlying text and its hit target visible", () => {
    const src = { ...stripe, data: stripe.data.slice() };
    src.data[7] = 0;
    using app = mount(() => <screen>
        <clickable><text>abcd</text></clickable>
        <image src={src} highRes width={4} height={1} fit="stretch" />
    </screen>, { TERM_PROGRAM: "WezTerm" });
    const { frame, output } = app.draw(4, 1);
    expect(frame.rows[0]!.map(c => c.glyph).join("")).toBe(" b  ");
    expect([...app.drawer.hits.keys()]).toEqual([1]);
    expect(output.match(/\x1b\]1337;/g)).toHaveLength(2);
});

test("native graphics are fitted before clipping and split around wide overlays", () => {
    const overlay = CreateSignal(false);
    using app = mount(() => <screen>
        <absolute x={-2} width={8} height={1}>
            <clickable><image src={stripe} width={8} height={1} fit="stretch" highRes /></clickable>
        </absolute>
        {overlay.value && <absolute x={2}><text>界</text></absolute>}
    </screen>, { TERM_PROGRAM: "WezTerm" });
    function tiles() {
        const { output } = app.draw(6, 1);
        return [...output.matchAll(/\x1b\[1;(\d+)H\x1b\]1337;File=[^:]+:([^\x07]+)\x07/g)].map(([, col, png]) => {
            const { width, data } = decode(Buffer.from(png!, "base64"));
            return [Number(col), width, ...data.subarray(0, 4)];
        });
    }
    expect(tiles()).toEqual([[1, 48, 0, 255, 0, 255]]);
    expect(app.drawer.hits.size).toBe(6);
    overlay.value = true;
    expect(tiles()).toEqual([[1, 16, 0, 255, 0, 255], [5, 16, 255, 255, 255, 255]]);
    expect([...app.drawer.hits.keys()]).toEqual([0, 1, 4, 5]);
    overlay.value = false;
    expect(tiles()).toEqual([[1, 48, 0, 255, 0, 255]]);
});

test("unchanged inline graphics survive byte-saving text diffs and parent renders", () => {
    const label = CreateSignal("A");
    using app = mount(() => <horizontal>
        <text>{label.value}</text>
        <image src={stripe} highRes width={1} height={1} expand={{ height: true }} fit="stretch" />
        <text>{label.value}</text>
    </horizontal>, { TERM_PROGRAM: "WezTerm" });
    expect(app.draw(3, 1).output).toContain("\x1b]1337;");
    label.value = "B";
    expect(app.draw(3, 1).output).toBe("\x1b[HB\x1b[CB");
    label.value = " ";
    expect(app.draw(3, 1).output).toBe("\x1b[H \x1b[C ");
});

test("SIXEL waits for size and DA1 in either order; reports never become typed keys", () => {
    const size = "\x1b[6;20;10t", da = "\x1b[?61;4;6;7;14;21;22;23;24;28;32;42c";
    for (const reports of [[size, da], [da, size]]) {
        using app = mount(() => <image src={stripe} highRes width={4} height={2} fit="stretch" />, { TERM: "xterm" });
        const keys: string[] = [];
        const input = new Input(e => keys.push(e.text!), () => {}, () => {}, undefined, s => app.graphics.report(s));
        expect(app.graphics.report(da)).toBe(false);
        const first = app.draw(4, 2);
        expect(first.output).toContain("\x1b[c\x1b[16t");
        expect(first.text).toContain("▀");
        input.feed("a\x1b[?4;6;24c\x1b[6;4000;40t\x1b[200~" + da + "\x1b[201~");
        input.feed(reports[0]!.slice(0, 4));
        input.feed(reports[0]!.slice(4));
        expect(app.draw(4, 2).output).toBe("");
        input.feed(reports[1]! + "b");
        expect(keys).toEqual(["a", da, "b"]);
        const active = app.draw(4, 2);
        expect(active.output).toContain('\x1bP0;1;q"1;1;40;20');
        expect(active.frame.rows[1]![0]!.glyph).toBe("▀"); // prevent scrolling at screen bottom
        expect(app.draw(4, 2).output).toBe("");
        input.dispose();
    }
});

test("SIXEL emits only painted bits, including the final partial band", () => {
    const data = new Uint8Array(8 * 7 * 4);
    for (let i = 0; i < 8; i++) {
        data.set([255, 0, 0, 255], i * 4);
        data.set([0, 0, 255, 255], (8 * 6 + i) * 4);
    }
    expect(sixel({ width: 8, height: 7, data })).toBe(
        '\x1bP0;1;q"1;1;8;7#180;2;100;0;0#5;2;0;0;100#180!8@$-#5!8@$\x1b\\');
});

test("SIXEL combines sparse columns and keeps partial transparency aligned across crops", () => {
    const data = new Uint8Array(16 * 6 * 4);
    for (const y of [0, 1, 3, 5]) {
        for (let x = 6; x < 12; x++) data.set([0, 255, 0, 255], (y * 16 + x) * 4);
    }
    for (const y of [2, 4]) {
        for (let x = 0; x < 16; x++) data.set([255, 0, 0, 255], (y * 16 + x) * 4);
    }
    expect(sixel({ width: 16, height: 6, data })).toContain("#180!16S$#30!6?!6j$");
    const half = { width: 8, height: 4, data: new Uint8Array(8 * 4 * 4) };
    for (let i = 0; i < half.data.length; i += 4) half.data.set([255, 0, 0, 128], i);
    expect(sixel(half)).toContain("#180DIDIDIDI$");
    expect(sixel(half, 1, 0)).toContain("#180IDIDIDID$");
});

test("unknown terminals, unavailable input and oversized native images keep half blocks", () => {
    const page = () => <image src={stripe} highRes flexWidth={100} flexHeight={100} fit="stretch" />;
    using unknown = mount(page, { TERM: "xterm-256color" });
    const fallback = unknown.draw(4, 2, false);
    expect(fallback.output).toBe(fallback.text);
    expect(fallback.output).toContain("▀");
    expect(unknown.draw(4, 2).output).toBe("\x1b[c\x1b[16t");
    expect(unknown.graphics.report("\x1b[?62;1;6;22c")).toBe(false);
    expect(unknown.graphics.report("\x1b[6;20;10t")).toBe(true);
    expect(unknown.draw(4, 2).output).toBe("");
    using huge = mount(page, { TERM: "xterm-kitty" });
    huge.draw(1, 1);
    huge.graphics.report("\x1b[6;256;128t");
    const result = huge.draw(16, 9);
    expect(result.output).toContain("▀");
    expect(result.output).not.toContain("a=T,");
});

if (false) {
    // @ts-expect-error native rendering belongs to Image, never ASCII
    <ascii src={stripe} highRes />;
    // @ts-expect-error switch, not an arbitrary terminal escape sequence
    <Image src={stripe} highRes="kitty" />;
}
