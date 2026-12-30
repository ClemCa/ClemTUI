import { expect, spyOn, test } from "bun:test";
import { encode } from "fast-png";
import {
    ASCII, CreateSignal, Image, SetSignal, Terminal, type Component, type ImageFit, type ImageSource, type RGBAImage,
} from "clemtui";
import { Drawer } from "./drawer";
import { Input } from "./keyboard";
import { Mouse } from "./mouse";
import { frameDiff } from "./terminal";
import { TerminalBuffer } from "./terminal-buffer";
import { Tree } from "./tree";
import { surface } from "./surface";

function mount(page: Component, width: number, height: number) {
    const drawer = new Drawer(), mouse = new Mouse();
    let update = Promise.withResolvers<void>();
    let interrupted = false;
    const tree = new Tree(page, {}, () => update.resolve());
    const input = new Input(event => mouse.focus.key(event), report => mouse.feed(report),
        () => { interrupted = true; }, () => mouse.focus.capturesCtrlC);
    function draw(depth = 24, resize = false) {
        update = Promise.withResolvers<void>();
        const scene = tree.refresh(resize).layout(width, height);
        const frame = drawer.compose(scene.commands, width, height, depth);
        mouse.present(drawer.hits, width, scene.targets);
        const rows = frame.rows.map(row => row.map(c => c.glyph).join("").trimEnd());
        return { frame, rows, text: rows.join("\n").trimEnd() };
    }
    return {
        draw, send(bytes: string) { input.feed(bytes); },
        get interrupted() { return interrupted; },
        resize(w: number, h: number) { width = w; height = h; return draw(24, true); },
        async until(ready: (text: string) => boolean) {
            const timeout = Promise.withResolvers<never>();
            const timer = setTimeout(() => timeout.reject(new Error("Timed out waiting for media")), 3500);
            try {
                for (;;) {
                    const result = draw();
                    if (ready(result.text)) return result;
                    await Promise.race([update.promise, timeout.promise]);
                }
            } finally { clearTimeout(timer); }
        },
        [Symbol.dispose]() { input.dispose(); tree.dispose(); },
    };
}

const stripes: RGBAImage = {
    width: 4, height: 2,
    data: new Uint8Array([0, 85, 170, 255, 0, 85, 170, 255].flatMap(n => [n, n, n, 255])),
};
const ramp = "0123456789";

test("Image draws two colored samples per cell, skips transparent pixels, and degrades to ASCII", () => {
    const src = { width: 4, height: 2, data: new Uint8Array([
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0,
        0, 0, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0,
    ]) };
    using app = mount(() => <><text>....</text><Image src={src} /></>, 4, 1);
    const { frame, text } = app.draw();
    expect(text).toBe("▀▀▄.");
    expect(frame.rows[0]!.map(c => c.style)).toEqual([
        "38;2;255;0;0;48;2;0;0;255", "38;2;0;255;0", "38;2;255;255;255", "",
    ]);
    expect(app.draw().frame.changes).toEqual([]);
    expect(app.draw(8).frame.rows[0]![0]!.style).toBe("38;5;196;48;5;21");
    expect(app.draw(4).frame.rows[0]![0]!.style).toBe("31;44");
    const plain = app.draw(1);
    expect(plain.text).toBe(".*@.");
    expect(plain.frame.rows[0]!.every(c => !c.style)).toBe(true);
});

test("ASCII distinguishes centered fill, cover and stretch, with live percentages and a custom ramp", () => {
    const fit = CreateSignal<ImageFit>("fill");
    using app = mount(() => <ascii src={stripes} fit={fit} ramp={ramp} color="cyan" flexWidth={50} height={4} />, 8, 4);
    const first = app.draw();
    expect(first.rows).toEqual(["", "0369", "", ""]);
    expect(first.frame.rows[1]![0]!.style).toBe("36");
    fit.value = "cover";
    expect(app.draw().rows).toEqual(Array(4).fill("3366"));
    fit.value = "stretch";
    expect(app.draw().rows).toEqual(Array(4).fill("0369"));
    expect(app.resize(16, 5).rows).toEqual([...Array(4).fill("00336699"), ""]);
});

test("image fitting precedes clipping, and spare cells change both the image and the sibling's position", () => {
    using app = mount(() => <vertical>
        <horizontal gap={1}>
            <ASCII src={stripes} width={0} height={1} expand={{ width: true }} fit="stretch" ramp={ramp} />
            <text>!</text>
        </horizontal>
        <absolute x={-2} y={1} width={8} height={1}>
            <image src={stripes} width={8} height={1} fit="stretch" />
        </absolute>
    </vertical>, 10, 2);
    expect(app.draw(1).rows).toEqual(["00336699 !", "--**@@"]);
    app.resize(6, 2);
    expect(app.draw(1).rows).toEqual(["0369 !", "--**@@"]);
});

test("a natural image size that fits exactly leaves the next row for siblings", () => {
    const src = { width: 25, height: 50, data: new Uint8Array(25 * 50 * 4).fill(255) };
    using app = mount(() => <vertical>
        <ascii src={src} />
        <text>footer</text>
    </vertical>, 7, 8);
    expect(app.draw().rows).toEqual([...Array(7).fill("@@@@@@@"), "footer"]);
    expect(app.resize(8, 7).rows).toEqual(Array(7).fill("@@@@@@@"));
});

test("encoded images decode asynchronously; failures are reported once and source changes recover", async () => {
    const png = encode(stripes);
    const src = CreateSignal<ImageSource>(png);
    const errors: Error[] = [];
    using app = mount(() => <ASCII src={src} ramp={ramp} alt="missing" onError={e => errors.push(e)} />, 12, 2);
    expect((await app.until(text => !!text)).text).toBe("0369");
    SetSignal(src, new Uint8Array([1, 2, 3]));
    expect((await app.until(text => !!text)).text).toBe("missing");
    app.resize(10, 3);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
    SetSignal(src, new Blob([png]));
    expect(app.draw().text).toBe("");
    SetSignal(src, { ...stripes, width: 8, height: 1 });
    expect(app.draw().text).toBe("03690369");
    const jpeg = await new Bun.Image(png).jpeg({ quality: 100 }).bytes();
    SetSignal(src, jpeg);
    expect((await app.until(text => !!text)).text).toBe("0369");
    expect(errors).toHaveLength(1);
});

test("invalid RGBA is bounded and ASCII ramps cannot produce terminal control bytes", () => {
    using bad = mount(() => <image src={{ ...stripes, width: 999 }} alt="bad" />, 8, 2);
    expect(bad.draw().text).toBe("bad");
    using unsafe = mount(() => <ascii src={stripes} ramp={"\x1b[X"} />, 8, 2);
    expect(() => unsafe.draw()).toThrow("printable ASCII");
});

test("child ANSI is contained in the pane, including cursor moves, alternate screen and wide cells", async () => {
    const replies: (string | Uint8Array)[] = [];
    const buffer = new TerminalBuffer(12, 2, s => replies.push(s), () => {});
    using cleanup = { [Symbol.dispose]() { buffer.vt.dispose(); } };
    const revision = CreateSignal(0);
    async function write(s: string) {
        await new Promise<void>(resolve => buffer.vt.write(s, resolve));
        revision.value++;
    }
    using app = mount(() => {
        void revision.value;
        return <box width={14} height={4}>{surface({
            width: 12, height: 2, paint: (view, put) => buffer.paint(view, put, true),
        })}</box>;
    }, 14, 4);
    await write("outside\x1b[?1049h\x1b[2J\x1b[H\x1b]0;title\x07\x1b]52;c;dGVzdA==\x07" +
        "\x1b[1;31;48;2;1;2;3m猫👨‍👨‍👦é\x1b[m\x1b[2;3Hok\x1b[6n\x1b[?25l");
    const { frame, rows } = app.draw();
    expect(rows).toEqual(["┌────────────┐", "│猫👨‍👨‍👦é       │", "│  ok        │", "└────────────┘"]);
    expect(frame.rows[1]!.slice(1, 6).map(c => c.width)).toEqual([2, 0, 2, 0, 1]);
    expect(frame.rows[1]![1]!.style).toBe("1;31;48;2;1;2;3");
    expect(frameDiff(frame)).not.toContain("\x1b]");
    expect(replies).toContain("\x1b[2;5R");
    await write("\x1b[?1049l\x1b[?25h");
    const restored = app.draw();
    expect(restored.rows[1]).toBe("│outside     │");
    expect(restored.frame.rows[1]![8]!.style).toBe("7");
});

test("terminal input respects application cursor keys, bracketed paste, focus and SGR mouse modes", async () => {
    const bytes: (string | Uint8Array)[] = [];
    const buffer = new TerminalBuffer(20, 5, s => bytes.push(s), () => {});
    using cleanup = { [Symbol.dispose]() { buffer.vt.dispose(); } };
    const input = new Input(e => buffer.key(e), () => {}, () => {});
    input.feed("\x1b[A\t\x1b[3~\x1bOP\x1b[1;5D\x1b[Z");
    await new Promise<void>(resolve => buffer.vt.write("\x1b[?1;2004;1004;1000;1006h", resolve));
    input.feed("\x1b[A\x1b[200~cat\n猫\x1b[201~");
    buffer.focus(false);
    const p = { x: 10, y: 8, localX: 4, localY: 2 };
    buffer.pointer(p, "press");
    buffer.pointer(p, "release");
    buffer.pointer(p, "down");
    expect(bytes).toEqual(["\x1b[A", "\t", "\x1b[3~", "\x1bOP", "\x1b[1;5D",
        "\x1bOA", "\x1b[200~cat\r猫\x1b[201~", "\x1b[O", "\x1b[<0;5;3M", "\x1b[<0;5;3m", "\x1b[<65;5;3M"]);
});

test("the wheel scrolls local history until the child asks for mouse reports; typing returns to the bottom", async () => {
    const bytes: (string | Uint8Array)[] = [];
    const buffer = new TerminalBuffer(12, 3, s => bytes.push(s), () => {});
    using cleanup = { [Symbol.dispose]() { buffer.vt.dispose(); } };
    const p = { x: 0, y: 0, localX: 0, localY: 0 };
    await new Promise<void>(resolve => buffer.vt.write("1\r\n2\r\n3\r\n4\r\n5\r\n6", resolve));
    const screen = buffer.vt.buffer.active;
    const first = () => screen.getLine(screen.viewportY)?.translateToString(true);
    expect(first()).toBe("4");
    buffer.pointer(p, "up");
    expect(first()).toBe("1");
    buffer.key({ key: "a", text: "a", held: false });
    expect(first()).toBe("4");
    await new Promise<void>(resolve => buffer.vt.write("\x1b[?1000;1006h", resolve));
    buffer.pointer(p, "up");
    expect(first()).toBe("4");
    expect(bytes).toEqual(["a", "\x1b[<64;1;1M"]);
});

test("real PTY receives its allocated size, focus, keys and resize without restarting; exit preserves output", async () => {
    const code = `
        process.stdin.setRawMode(true);
        const show = msg => process.stdout.write("\\x1b[2J\\x1b[H" + msg);
        const size = () => process.stdout.columns + "x" + process.stdout.rows;
        process.stdout.on("resize", () => show("RESIZE " + size() + " " + process.pid));
        process.stdin.on("data", data => {
            if (data.includes(3)) { show("FINAL"); process.exit(7); }
            if (data.includes(120)) show("KEY x");
        });
        show(process.env.TEST_LABEL + " " + size() + " " + process.pid + " " + process.stdin.isTTY);
    `;
    const exits: number[] = [];
    let other = 0;
    using app = mount(() => <vertical>
        <clickable focusable onFocus={() => { other++; }}><text>other</text></clickable>
        <Terminal command={[process.execPath, "-e", code]} autoFocus captureCtrlC env={{ TEST_LABEL: "READY" }}
            flexWidth={50} expand={{ height: true }} onExit={code => exits.push(code)} />
    </vertical>, 72, 6);
    const first = await app.until(text => text.includes("READY") && text.includes("true"));
    expect(first.rows[1]).toMatch(/^READY 36x5 \d+ true$/);
    const pid = first.rows[1]!.split(" ")[2]!;
    app.send("\x1b[Z");
    expect(other).toBe(1);
    app.send("\t");
    app.draw();
    app.send("x");
    await app.until(text => text.includes("KEY x"));
    app.resize(88, 8);
    expect((await app.until(text => text.includes("RESIZE"))).rows[1]).toBe(`RESIZE 44x7 ${pid}`);
    app.send("\x03");
    expect(app.interrupted).toBe(false);
    expect((await app.until(() => !!exits.length)).text).toBe("other\nFINAL");
    app.resize(80, 8);
    expect(exits).toEqual([7]);
    expect(other).toBe(2);
    app.send("\x03");
    expect(app.interrupted).toBe(true);
});

test("keyed terminals share a row and keep input, focus and screen state when reordered", async () => {
    const code = `
        process.stdin.setRawMode(true);
        const show = key => process.stdout.write("\\x1b[2J\\x1b[H" +
            process.env.PANE + process.stdout.columns + ":" + key);
        process.stdin.on("data", bytes => show(bytes[0]));
        show("ready");
    `;
    const swapped = CreateSignal(false);
    using app = mount(() => {
        const command = [process.execPath, "-e", code];
        const a = <terminal key="a" command={command} env={{ PANE: "A" }} flexWidth={40} autoFocus />;
        const b = <terminal key="b" command={command} env={{ PANE: "B" }} width={0} expand={{ width: true }} />;
        return <horizontal gap={1}>{swapped.value ? [b, a] : [a, b]}</horizontal>;
    }, 60, 3);
    const row = async (left: string, right: string, column: number) => {
        const result = await app.until(text => text.includes(left) && text.includes(right));
        expect(result.text).toBe(left.padEnd(column) + right);
    };
    await row("A24:ready", "B35:ready", 25);
    app.send("\t"); // Tab is delivered to the focused child.
    await row("A24:9", "B35:ready", 25);
    app.send("\x1b[Zb");
    await row("A24:9", "B35:98", 25);
    swapped.value = true;
    await row("B35:98", "A24:9", 36);
    app.send("c");
    await row("B35:99", "A24:9", 36);
});

test("subterminal defers hidden commands, reports spawn failure once, and starts a replacement", async () => {
    const width = CreateSignal(0), command = CreateSignal(["missing-clemtui-executable"]);
    const errors: Error[] = [], exits: number[] = [];
    using app = mount(() => <terminal command={command} width={width} height={3}
        onExit={code => exits.push(code)} onError={error => errors.push(error)} />, 40, 4);
    app.draw();
    expect(errors).toHaveLength(0);
    width.value = 38;
    await app.until(() => !!errors.length);
    app.resize(42, 4);
    expect(errors).toHaveLength(1);
    SetSignal(command, [process.execPath, "-e", 'process.stdout.write("replaced")']);
    expect((await app.until(() => !!exits.length)).text).toBe("replaced");
    expect(exits).toEqual([0]);
});

test("equivalent props retain the child; replacing and removing a live pane close its PTY and reap the process", async () => {
    using spawn = spyOn(Bun, "spawn");
    const stage = CreateSignal(0);
    const exits: number[] = [];
    const program = `process.stdout.write("READY " + process.pid); setInterval(() => {}, 10000);`;
    using app = mount(() => {
        const n = stage.value;
        if (n === 3) return <text>gone</text>;
        const env = n === 0 ? { A: "a", B: "b" } : n === 1 ? { B: "b", A: "a" } : { A: "a", B: "b", TERM: undefined };
        return <Terminal command={[process.execPath, "-e", program]} env={env} onExit={code => exits.push(code)} />;
    }, 40, 4);
    const first = await app.until(text => text.startsWith("READY"));
    const child = spawn.mock.results[0]!.value as Bun.Subprocess;
    expect(first.text).toBe(`READY ${child.pid}`);
    stage.value = 1;
    expect(app.draw().text).toBe(first.text);
    expect(spawn).toHaveBeenCalledTimes(1);
    stage.value = 2;
    app.draw();
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(child.terminal!.closed).toBe(true);
    await child.exited;
    const next = spawn.mock.results[1]!.value as Bun.Subprocess;
    await app.until(text => text === `READY ${next.pid}`);
    stage.value = 3;
    expect(app.draw().text).toBe("gone");
    expect(next.terminal!.closed).toBe(true);
    await next.exited;
    app.draw();
    expect(exits).toEqual([]);
});

function checkMediaTypes() {
    // @ts-expect-error The aliases and the named components both enforce one unit per axis.
    <image src={stripes} width={2} flexWidth={50} />;
    // @ts-expect-error Only the three documented fit modes are supported.
    <ASCII src={stripes} fit="tile" />;
    // @ts-expect-error A terminal never runs an implicit shell.
    <terminal />;
    // @ts-expect-error Terminal sizes have the same unit constraints.
    <Terminal command="sh" flexHeight={50} height={2} />;
}
