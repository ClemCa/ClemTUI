import { expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Terminal } from "@xterm/headless";
import { CreateSignal, CreateTUI, ScrollBox, type Component, type TUI } from "clemtui";
import { LocalWindow } from "./local-window";

function readLines(vt: Terminal) {
    const buffer = vt.buffer.active;
    return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)!.translateToString(true).trimEnd());
}

// Run the public app against a normal terminal buffer, including its scrollback.
// Keep replies separate so we can exercise partial and delayed cursor reports.
function host(columns: number, rows: number, interactive = true) {
    const vt = new Terminal({ cols: columns, rows, allowProposedApi: true });
    const replies: string[] = [];
    vt.onData(data => replies.push(data));
    let output = "", app: TUI | undefined;
    const stdin = Object.assign(new EventEmitter(), {
        isTTY: interactive, isRaw: false,
        setRawMode(raw: boolean) { this.isRaw = raw; },
        resume() {}, pause() {},
    });
    const stdout = Object.assign(new EventEmitter(), {
        isTTY: interactive, columns, rows,
        write(text: string) { output += text; return true; },
    });
    const streams = { stdin: process.stdin, stdout: process.stdout };
    const saved = new Map(["TERM", "TERM_PROGRAM", "VTE_VERSION"].map(k => [k, process.env[k]]));
    process.env.TERM = "xterm-256color";
    delete process.env.TERM_PROGRAM;
    delete process.env.VTE_VERSION;
    Object.assign(process, { stdin, stdout });

    function write(text: string) {
        return new Promise<void>(resolve => vt.write(text, resolve));
    }

    return {
        vt, replies, stdin, write,
        run(page: Component, localHeight?: number, onError?: (error: Error) => void) {
            app = CreateTUI(page, {}, { localHeight });
            app.run(onError);
            return app;
        },
        send(data: string) { stdin.emit("data", data); },
        resize(width: number, height: number) {
            vt.resize(width, height);
            stdout.columns = width;
            stdout.rows = height;
            stdout.emit("resize");
        },
        async flush() {
            await Promise.resolve();
            let bytes = "";
            while (output) {
                const next = output;
                output = "";
                bytes += next;
                await write(next);
            }
            return bytes;
        },
        lines: () => readLines(vt),
        [Symbol.dispose]() {
            try { app?.stop(); }
            finally {
                Object.assign(process, streams);
                for (const [key, value] of saved) {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                }
                vt.dispose();
            }
        },
    };
}

test("printOnce keeps a single local frame in history and never opens an input session", async () => {
    using tty = host(24, 6);
    await tty.write("earlier\r\n");
    const label = CreateSignal("ready");
    let disposed = false;
    const app = CreateTUI((_, onDispose) => {
        onDispose(() => { disposed = true; });
        return () => <vertical>
            <text bold>{label.value}</text><text>result</text><text>clipped</text>
        </vertical>;
    }, {}, { localHeight: 2, printOnce: true });
    app.run();
    expect(disposed).toBe(true);
    expect(tty.stdin.isRaw).toBe(false);
    expect(tty.stdin.listenerCount("data")).toBe(0);
    const output = await tty.flush();
    expect(output.replace(/\x1b\[[\d;]*m/g, "")).toBe("ready\nresult\n");
    label.value = "changed";
    tty.resize(25, 6);
    app.stop();
    expect(await tty.flush()).toBe("");
    expect(tty.lines()[0]).toBe("earlier");
});

test("localHeight uses just the requested rows, including the last column, and returns the cursor on stop", async () => {
    using tty = host(10, 6);
    await tty.write("above\r\nold 1\r\nold 2\r\nbelow\r\x1b[2A");
    const text = CreateSignal("0123456789\n01234567猫\nclipped");
    const app = tty.run(() => <text>{text}</text>, 2);
    const first = await tty.flush();
    expect(first).not.toMatch(/\x1b\[\?1049|\x1b\[\d*J|\x1b\[\d*;\d*H|\x1b\[6n/);
    expect(tty.vt.buffer.active.type).toBe("normal");
    expect(tty.lines()).toEqual(["above", "0123456789", "01234567猫", "below", "", ""]);
    text.value = "0123456780\nshort";
    const patch = await tty.flush();
    expect(patch).not.toContain("01234567");
    expect(patch).not.toContain("\n");
    expect(tty.lines()).toEqual(["above", "0123456780", "short", "below", "", ""]);
    app.stop();
    app.stop();
    expect(await tty.flush()).not.toContain("1049");
    expect(tty.stdin.isRaw).toBe(false);
    expect(tty.lines()).toEqual(["above", "", "", "below", "", ""]);
    await tty.write("after");
    expect(tty.lines()[1]).toBe("after");
});

test("reserving space at the bottom scrolls once; local updates leave scrollback alone", async () => {
    using tty = host(10, 4);
    await tty.write("a\r\nb\r\nc\r\n");
    const text = CreateSignal("one\ntwo\nthree");
    tty.run(() => <text>{text}</text>, 3);
    await tty.flush();
    const screen = tty.vt.buffer.active;
    expect(screen.baseY).toBe(2);
    tty.vt.scrollToTop();
    text.value = "abc\n\ndef";
    await tty.flush();
    expect(screen.viewportY).toBe(0);
    expect(tty.lines()).toEqual(["a", "b", "c", "abc", "", "def"]);
    tty.vt.scrollToBottom();
    tty.send("\x03");
    await tty.flush();
    expect(tty.lines()).toEqual(["a", "b", "c", "", "", ""]);
    expect(screen.cursorY).toBe(1);
    expect(screen.cursorX).toBe(0);
});

// Supply the same observations as a native terminal, using xterm's real
// scrollback offset. Keep rendering, input, and mouse mode changes intact.
function viewport(vt: Terminal) {
    let update!: (pointer?: { x: number; y: number; down: boolean }) => void;
    const watch = spyOn(LocalWindow.prototype, "watch").mockImplementation(function (this: LocalWindow, invalidate) {
        update = pointer => {
            const { baseY, viewportY } = vt.buffer.active;
            if (this.update({ scroll: baseY - viewportY, pointer })) invalidate();
        };
    });
    return {
        scroll(lines: number) { vt.scrollLines(lines); update(); },
        point(y: number, down = false) { update({ x: 1, y, down }); },
        [Symbol.dispose]() { watch.mockRestore(); },
    };
}

test("local updates wait for hidden rows and catch up as they come back into view", async () => {
    using tty = host(12, 5);
    using view = viewport(tty.vt);
    const history = ["a", "b", "c", "d", "e", "f", "g"];
    await tty.write(history.join("\r\n") + "\r\n");
    const label = CreateSignal("one\ntwo\nthree");
    const renders: string[] = [];
    const app = tty.run(() => {
        renders.push(label.value);
        return <selectable><text>{label.value}</text></selectable>;
    }, 3);
    await tty.flush();
    tty.send(tty.replies.shift()!);
    view.scroll(-1);
    label.value = "One\n\nhidden";
    await tty.flush();
    expect(tty.lines()).toEqual([...history, "One", "", "three"]);
    view.scroll(-3);
    label.value = "skipped\nframe";
    expect(await tty.flush()).toBe("");
    label.value = "猫\nback\n";
    expect(await tty.flush()).toBe("");
    expect(renders.at(-1)).toBe("One\n\nhidden");
    view.scroll(2);
    await tty.flush();
    expect(tty.lines()).toEqual([...history, "猫", "", "three"]);
    view.scroll(2);
    await tty.flush();
    expect(tty.lines()).toEqual([...history, "猫", "back", ""]);
    view.scroll(-4);
    app.stop();
    await tty.flush();
    expect(tty.lines()).toEqual([...history, "", "", ""]);
    expect(tty.vt.buffer.active.viewportY).toBe(1);
});

test("input can reach updated handlers while a hidden resize waits for the window to return", async () => {
    using tty = host(12, 4);
    using view = viewport(tty.vt);
    await tty.write("a\r\nb\r\nc\r\nd\r\ne\r\nf\r\n");
    const text = CreateSignal("before");
    const keys: string[] = [];
    tty.run(() => {
        const label = text.value;
        return <clickable focusable onKey={e => { keys.push(label + e.key); }}>
            <text>{label}</text>
        </clickable>;
    }, 2);
    await tty.flush();
    tty.send(tty.replies.shift()!);
    await tty.flush();
    view.scroll(-4);
    tty.resize(14, 4);
    text.value = "after";
    tty.send("!");
    expect(keys).toEqual(["after!"]);
    expect(await tty.flush()).toBe("");
    view.scroll(4);
    await tty.flush();
    expect(tty.lines()).toEqual(["a", "b", "c", "d", "e", "f", "after", ""]);
});

test("only visible local rows capture the mouse and a drag stays with its starting owner", async () => {
    using tty = host(12, 5);
    using view = viewport(tty.vt);
    await tty.write("a\r\nb\r\nc\r\nd\r\ne\r\n");
    const clicks: number[] = [];
    const app = tty.run(() => <clickable onClick={e => clicks.push(e.y)}>
        <text>{"one\ntwo\nthree"}</text>
    </clickable>, 3);
    await tty.flush();
    tty.send(tty.replies.shift()!);
    view.point(1);
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("none");
    view.point(3, true); // A native selection crosses the menu.
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("none");
    view.point(3);
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("any");
    expect(app.mousePosition).toEqual({ x: 1, y: 1 });
    view.point(1, true);
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("any");
    view.point(1);
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("none");
    expect(app.mousePosition).toBeUndefined();
    view.scroll(-2);
    view.point(4);
    await tty.flush();
    expect(app.mousePosition).toEqual({ x: 1, y: 0 });
    tty.send("\x1b[<0;2;3M\x1b[<0;2;3m"); // Host reports live buffer coordinates.
    expect(clicks).toEqual([0]);
    view.scroll(-1);
    await tty.flush();
    expect(tty.vt.modes.mouseTrackingMode).toBe("none");
    expect(app.mousePosition).toBeUndefined();
});

test("full-width local rows survive narrower, shorter and taller terminals without leaking into history", async () => {
    using tty = host(12, 6);
    await tty.write("a\r\nb\r\nc\r\nd\r\n");
    const middle = CreateSignal(true);
    const app = tty.run(() => {
        const width = process.stdout.columns;
        return <text>{["A", middle.value ? "B" : "", "C", "D"].map(c => c.repeat(width)).join("\n")}</text>;
    }, 3);
    await tty.flush();
    middle.value = false;
    await tty.flush();
    for (const [width, height] of [[11, 6], [14, 8], [14, 2], [14, 1], [14, 5], [8, 5]] as const) {
        tty.resize(width, height);
        await tty.flush();
        const expected = ["A".repeat(width), "", "C".repeat(width)].slice(0, height);
        expect(tty.lines().filter(Boolean)).toEqual(["a", "b", "c", "d", ...expected.filter(Boolean)]);
        expect(tty.lines().slice(4, 4 + expected.length)).toEqual(expected);
    }
    app.stop();
    await tty.flush();
    expect(tty.lines().filter(Boolean)).toEqual(["a", "b", "c", "d"]);
});

test("tmux reflow accounts for erased cells and leaves the line below the visible window alone", async () => {
    using tty = host(12, 9);
    process.env.TERM = "tmux-256color";
    await tty.write("above\r\n\r\n\r\n\r\nbelow\r\x1b[3A");
    const tail = CreateSignal("C".repeat(12));
    const app = tty.run(() => <text>{`one\ntwo\n${tail.value}`}</text>, 3);
    await tty.flush();
    tty.send(tty.replies.shift()!);
    tail.value = "";
    await tty.flush();

    // xterm.js skips the cursor line on resize. Supply the visible rows that
    // tmux 3.4 leaves in the pane before the app receives each resize.
    async function reflow(width: number, header: boolean, visible: number) {
        tty.resize(width, 9);
        const prefix = header ? "above\r\n" : "";
        await tty.write("\x1b[H\x1b[2J" + prefix + "old\r\n".repeat(visible) + `below\r\x1b[${visible}A`);
        await tty.flush();
        tty.send(tty.replies.shift()!);
        const expected = [...(header ? ["above"] : []), "one", "two", "", "below"];
        expect(tty.lines().slice(0, expected.length)).toEqual(expected);
    }

    await reflow(11, false, 4); // The cleared tail still counts toward the old 36 cells.
    await reflow(18, true, 2);
    await reflow(8, false, 4); // One of the five rewrapped rows is already in history.
    app.stop();
    await tty.flush();
    expect(tty.lines().filter(Boolean)).toEqual(["below"]);
});

test("Kitty can move the window up on a height change while leaving the cursor behind", async () => {
    using tty = host(12, 6);
    process.env.TERM = "xterm-kitty";
    await tty.write("a\r\nb\r\nc\r\n");
    const app = tty.run(() => <text>{"one\ntwo"}</text>, 3);
    await tty.flush();
    tty.resize(12, 5);
    // Reproduce Kitty's viewport after the resize: the blank last row is
    // still part of the window, but the cursor is now at the start of "two".
    tty.vt.reset();
    await tty.write("b\r\nc\r\none\r\ntwo\r\n \r\x1b[A");
    await tty.flush();
    expect(tty.lines()).toEqual(["b", "c", "one", "two", ""]);
    expect(tty.vt.buffer.active.cursorY).toBe(2);
    app.stop();
    await tty.flush();
    expect(tty.lines()).toEqual(["b", "c", "", "", ""]);
});

test("VTE reflow can push the start of a wide first row into history", async () => {
    using tty = host(12, 9);
    process.env.VTE_VERSION = "7600";
    const app = tty.run(() => <text>{["A", "B", "C"].map(c => c.repeat(process.stdout.columns)).join("\n")}</text>, 3);
    expect(await tty.flush()).toContain("\x1b[12G\x1b7\r");
    tty.resize(11, 9);
    // VTE tracks the saved last cell of the first row. The first 11 A's
    // have already scrolled away; only five of six wrapped rows are visible.
    tty.vt.reset();
    await tty.write("A\r\nBBBBBBBBBBB\r\nB\r\nCCCCCCCCCCC\r\nC\r\nbelow\x1b[H\x1b7");
    await tty.flush();
    expect(tty.lines()).toEqual(["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC", "below", "", "", "", "", ""]);
    app.stop();
    await tty.flush();
    expect(tty.lines()[3]).toBe("below");
});

test("resizing a real PTY preserves the lines on both sides, including with ConPTY reflow", async () => {
    // ConPTY reflows and retransmits the visible console itself. Don't have
    // the outer decoder independently reflow that same output into history.
    const vt = new Terminal({ cols: 12, rows: 10, allowProposedApi: true,
        scrollback: process.platform === "win32" ? 0 : 1000 });
    let update = Promise.withResolvers<void>();
    const child = Bun.spawn([process.execPath, "-e", String.raw`
        import { CreateTUI } from "./index";
        import { jsx } from "./jsx-runtime";
        process.stdout.write("above\r\n\r\n\r\n\r\nbelow\r\x1b[3A");
        CreateTUI(() => {
            const w = process.stdout.columns;
            return jsx("text", { children: [0, 1, 2].map(n => String.fromCharCode(65 + w + n).repeat(w)).join("\n") });
        }, {}, { localHeight: 3 }).run();
    `], {
        cwd: import.meta.dir, env: { ...process.env, TERM: "xterm-256color", VTE_VERSION: "" },
        terminal: { cols: 12, rows: 10, data(_, data) { vt.write(data, () => update.resolve()); } },
    });
    async function check(width: number) {
        const content = [0, 1, 2].map(n => String.fromCharCode(65 + width + n).repeat(width));
        const expected = ["above", ...content, "below"];
        const timer = setTimeout(() => update.reject(new Error(`Unexpected PTY output: ${readLines(vt).join("|")}`)), 2500);
        try {
            while (readLines(vt).slice(0, 5).join("\n") !== expected.join("\n")) {
                await update.promise;
                update = Promise.withResolvers<void>();
            }
            expect(readLines(vt)).toEqual([...expected, "", "", "", "", ""]);
        } finally { clearTimeout(timer); }
    }
    try {
        await check(12);
        for (const width of [11, 18, 8]) {
            vt.resize(width, 10);
            child.terminal!.resize(width, 10);
            await check(width);
        }
        child.terminal!.write("\x03");
        await check(0);
    } finally {
        if (child.exitCode === null) child.kill();
        child.terminal!.close();
        await child.exited;
        vt.dispose();
    }
});

test("local wheel input follows the window after a host resize, even when the layout size stays fixed", async () => {
    using tty = host(20, 6);
    await tty.write("a\r\nb\r\nc\r\nd\r\n");
    const offsets: number[] = [];
    const app = tty.run(() => <ScrollBox flexWidth={100} flexHeight={100} onScroll={n => offsets.push(n)}>
        <text>{"one\ntwo\nthree\nfour\nfive\nsix\nseven"}</text>
    </ScrollBox>, 3);
    await tty.flush();
    expect(tty.replies).toEqual(["\x1b[4;1R"]);
    tty.send(tty.replies.shift()! + "\x1b[<65;2;3M");
    await tty.flush();
    expect(offsets).toEqual([]);
    tty.send("\x1b[<65;2;4M");
    await tty.flush();
    expect(offsets).toEqual([3]);
    expect(app.mousePosition).toEqual({ x: 1, y: 0 });
    expect(tty.lines().slice(0, 6)).toEqual(["a", "b", "c", "d", "four", "five"]);
    tty.resize(20, 5);
    await tty.flush();
    expect(tty.replies).toEqual(["\x1b[3;1R"]);
    tty.send(tty.replies.shift()! + "\x1b[<64;2;3M");
    await tty.flush();
    expect(offsets).toEqual([3, 0]);
    expect(tty.lines().slice(0, 6)).toEqual(["a", "b", "c", "d", "one", "two"]);
});

test("resizing rechecks hover at the physical pointer and cancels an outstanding press", async () => {
    using tty = host(12, 4);
    await tty.write("above\r\nhere\r\n");
    const show = CreateSignal(true);
    const events: string[] = [];
    const app = tty.run(() => show.value ? <vertical>
        {["one", "two"].map(label => <clickable key={label} onHoverEnter={() => events.push(`+${label}`)}
            onHoverLeave={() => events.push(`-${label}`)} onClick={() => events.push("click")}>
            <text>{label}</text>
        </clickable>)}
    </vertical> : <text>done</text>, 2);
    await tty.flush();
    tty.send(tty.replies.shift()! + "\x1b[<0;1;3M");
    expect(events).toEqual(["+one"]);
    tty.resize(12, 3);
    await tty.flush();
    expect(app.mousePosition).toBeUndefined();
    tty.send(tty.replies.shift()! + "\x1b[<0;1;2m");
    expect(events).toEqual(["+one", "-one", "+two", "-two", "+one"]);
    show.value = false;
    tty.resize(12, 5);
    await tty.flush();
    expect(events.at(-1)).toBe("-one");
});

test("cursor reports can be split or pending across a resize; F3 and keyboard input still work", async () => {
    using tty = host(12, 4);
    await tty.write("earlier\r\noutput\r\n");
    const keys: string[] = [], clicks: number[] = [];
    tty.run(() => <clickable focusable onClick={e => clicks.push(e.y)} onKey={e => { keys.push(e.key); }}>
        <text>target</text>
    </clickable>, 2);
    await tty.flush();
    tty.send("a\x1bOR\x1b[1;5R");
    tty.resize(12, 3);
    await tty.flush();
    expect(tty.replies).toEqual(["\x1b[3;1R", "\x1b[2;1R"]);
    tty.send("\x1b[3;");
    tty.send("1R\x1b[<0;2;3M\x1b[<0;2;3m");
    expect(clicks).toEqual([]);
    tty.send("\x1b[2;1R\x1b[<0;2;2M\x1b[<0;2;2m\x1b[1;1R");
    await tty.flush();
    // A cursor report alone can't tell us where the user is in scrollback.
    expect(tty.vt.modes.mouseTrackingMode).toBe("none");
    expect(clicks).toEqual([0]);
    expect(keys).toEqual(["a", "F3", "F3", "F3"]);
});

test("a reply for a control hidden during resize cannot reactivate it at the old origin", async () => {
    using tty = host(12, 5);
    await tty.write("a\r\nb\r\nc\r\n");
    const show = CreateSignal(true);
    const clicks: number[] = [];
    tty.run(() => show.value
        ? <clickable onClick={e => clicks.push(e.y)}><text>click</text></clickable>
        : <text>hidden</text>, 2);
    await tty.flush();
    show.value = false;
    tty.resize(12, 4);
    await tty.flush();
    expect(tty.replies).toEqual(["\x1b[4;1R", "\x1b[3;1R"]);
    tty.send(tty.replies.shift()!);
    show.value = true;
    await tty.flush();
    tty.send("\x1b[<0;2;4M\x1b[<0;2;4m");
    expect(clicks).toEqual([]);
    tty.send(tty.replies.shift()! + "\x1b[<0;2;3M\x1b[<0;2;3m");
    expect(clicks).toEqual([0]);
});

test("native image tiles share the local text origin and only their own IDs are deleted", async () => {
    using tty = host(12, 6);
    await tty.write("header\r\n");
    const src = { width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) };
    const saved = new Map(["TERM", "TERM_PROGRAM", "TMUX", "STY", "NO_COLOR"].map(k => [k, process.env[k]]));
    try {
        for (const key of saved.keys()) delete process.env[key];
        process.env.TERM = "xterm-kitty";
        const app = tty.run(() => <absolute x={3} y={1} width={2} height={1}>
            <image src={src} highRes fit="stretch" flexWidth={100} flexHeight={100} />
        </absolute>, 3);
        const first = await tty.flush();
        const placement = /\x1b8\x1b\[1B\x1b\[3C\x1b_Ga=T,f=32,o=z,i=(\d+),/.exec(first);
        expect(placement).not.toBeNull();
        expect(tty.lines()[0]).toBe("header");
        expect(tty.vt.buffer.active.cursorY).toBe(1);
        app.stop();
        expect(await tty.flush()).toContain(`\x1b_Ga=d,d=I,i=${placement![1]},q=2\x1b\\`);
        expect(tty.lines().filter(Boolean)).toEqual(["header"]);
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});

test("a failed refresh clears only the local rows and releases the terminal for another run", async () => {
    using tty = host(12, 5);
    await tty.write("before\r\n\r\n\r\nafter\r\x1b[2A");
    const fail = CreateSignal(false), errors: string[] = [];
    tty.run(() => {
        if (fail.value) throw new Error("failed");
        return <text>{"a\nb"}</text>;
    }, 2, error => errors.push(error.message));
    await tty.flush();
    fail.value = true;
    await tty.flush();
    expect(errors).toEqual(["failed"]);
    expect(tty.stdin.isRaw).toBe(false);
    expect(tty.lines()).toEqual(["before", "", "", "after", ""]);
    tty.run(() => <text>next</text>, 1);
    await tty.flush();
    expect(tty.lines()).toEqual(["before", "next", "", "after", ""]);
});

test("plain local snapshots are capped and the default interactive mode still uses the alternate screen", async () => {
    {
        using tty = host(10, 5, false);
        tty.run(() => <text>{"one\ntwo\nthree"}</text>, 2);
        expect(await tty.flush()).toBe("one\ntwo\n");
    }
    using tty = host(10, 5);
    await tty.write("before");
    const app = tty.run(() => <text>full</text>);
    expect(await tty.flush()).toContain("\x1b[?1049h");
    expect(tty.vt.buffer.active.type).toBe("alternate");
    app.stop();
    expect(await tty.flush()).toContain("\x1b[?1049l");
    expect(tty.lines()[0]).toBe("before");
});

test("a local height is a positive whole number of rows", () => {
    for (const localHeight of [-1, 0, 1.5, NaN, Infinity]) {
        expect(() => CreateTUI(() => <text />, {}, { localHeight })).toThrow(RangeError);
    }
});
