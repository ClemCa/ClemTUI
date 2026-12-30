import { expect, spyOn, test } from "bun:test";
import { CreateSignal, CreateTUI, type Component } from "clemtui";
import { Drawer } from "./drawer";
import { Mouse } from "./mouse";
import { Selection } from "./selection";
import { frameDiff, Terminal } from "./terminal";
import { Tree } from "./tree";

function mount(page: Component, width = 16, height = 6) {
    const tree = new Tree(page, {}, () => {});
    const drawer = new Drawer(), selection = new Selection(() => {}), mouse = new Mouse(selection);
    function draw(columns = width) {
        const { commands, targets } = tree.refresh().layout(columns, height);
        const frame = selection.present(drawer.compose(commands, columns, height, 4));
        mouse.present(drawer.hits, columns, targets);
        return frame;
    }
    // Zero-based test coordinates, one-based SGR mouse reports.
    function send(x: number, y: number, button: number, action = "M") {
        mouse.feed(`\x1b[<${button};${x + 1};${y + 1}${action}`);
        return draw();
    }
    draw();
    return {
        draw, selection, mouse,
        press: (x: number, y: number) => send(x, y, 0),
        move: (x: number, y: number) => send(x, y, 32),
        release: (x: number, y: number) => send(x, y, 0, "m"),
        [Symbol.dispose]() { tree.dispose(); },
    };
}

test("selection spans rendered descendants, including fragments, raw children and component output", () => {
    const selected: string[] = [];
    const word = CreateSignal("one");
    function Label() { return () => <text>{word}</text>; }
    function Details() { return <><horizontal><Label />{" two"}</horizontal>{3}</>; }
    using app = mount(() => <vertical gap={1}>
        <text>outside</text>
        <selectable onSelect={s => selected.push(s)}><Details />{"four"}</selectable>
        <text>outside</text>
    </vertical>, 12, 9);
    word.value = "ONE";
    expect(app.draw().rows.map(row => row.map(c => c.glyph).join("").trimEnd()))
        .toEqual(["outside", "", "ONE two", "", "3", "", "four", "", "outside"]);
    app.press(1, 2);
    const drag = app.move(1, 6);
    expect(drag.changes).toEqual([{ y: 2, runs: [1, 7] }, { y: 4, runs: [0, 1] }, { y: 6, runs: [0, 2] }]);
    const extended = app.move(2, 6);
    expect(extended.changes).toEqual([{ y: 6, runs: [2, 3] }]);
    expect(extended.rows[2]).toBe(drag.rows[2]);
    expect(extended.rows[4]).toBe(drag.rows[4]);
    expect(selected).toEqual([]);
    expect(app.release(2, 6).changes).toEqual([]);
    expect(selected).toEqual(["NE two\n3\nfou"]);
    app.press(3, 6);
    app.release(0, 0);
    expect(selected.at(-1)).toBe("ONE two\n3\nfour");
});

test("only the starting scope participates, even with nested wrappers and identical handlers", () => {
    const selected: string[] = [];
    const record = (s: string) => selected.push(s);
    using app = mount(() => <horizontal>
        <selectable onSelect={record}>
            <text>AB</text><selectable onSelect={record}>CD</selectable><text>EF</text>
        </selectable>
        <selectable onSelect={record}>GH</selectable>
        <text>IJ</text>
    </horizontal>);
    app.press(0, 0);
    expect(app.release(9, 0).changes).toEqual([{ y: 0, runs: [0, 2, 4, 6] }]);
    app.press(2, 0);
    app.release(9, 0);
    app.press(7, 0);
    app.release(0, 0);
    app.press(9, 0);
    app.release(0, 0);
    expect(selected).toEqual(["ABEF", "CD", "GH"]);
    expect(app.selection.active).toBe(false);
});

test("borders, padding, backgrounds, images and ASCII cannot start or contribute to a selection", () => {
    const selected: string[] = [];
    const src = { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) };
    using app = mount(() => <selectable onSelect={s => selected.push(s)}>
        <vertical>
            <text>first</text>
            <box padding={{ left: 1 }} background={{ color: "red" }}><text>mid</text></box>
            <horizontal>
                <ascii src={src} width={1} height={1} ramp="@" />
                <image src={src} width={1} height={1} />
                <text>last</text>
            </horizontal>
        </vertical>
    </selectable>);
    for (const [x, y] of [[0, 1], [1, 2], [0, 4], [1, 4], [12, 0]] as const) {
        app.press(x, y);
        app.release(5, 4);
    }
    expect(selected).toEqual([]);
    app.press(0, 0);
    expect(app.release(5, 4).changes).toEqual([
        { y: 0, runs: [0, 5] }, { y: 2, runs: [2, 5] }, { y: 4, runs: [2, 6] },
    ]);
    expect(selected).toEqual(["first\nmid\nlast"]);
});

test("selection follows visible glyphs through overlays, including a half-covered wide glyph", () => {
    const selected: string[] = [];
    const cover = CreateSignal(true);
    using app = mount(() => <screen>
        <selectable onSelect={s => selected.push(s)}>A猫BCD</selectable>
        {cover.value && <absolute x={2}><text>!!</text></absolute>}
    </screen>);
    app.press(1, 0); // Cleared half of 猫.
    app.release(5, 0);
    app.press(2, 0); // Unrelated overlay.
    app.release(5, 0);
    app.press(0, 0);
    app.release(5, 0);
    expect(selected).toEqual(["ACD"]);
    cover.value = false;
    app.draw();
    expect(app.selection.active).toBe(false);
    app.press(0, 0);
    app.release(5, 0);
    expect(selected.at(-1)).toBe("A猫BCD");
});

test("dragging either way includes entire graphemes and toggles inverse without mutating retained styles", () => {
    const selected: string[] = [];
    using app = mount(() => <selectable onSelect={s => selected.push(s)}>
        <text bold inverse color="red" background="blue">{"x猫e\u0301🤝y"}</text>
    </selectable>);
    const before = app.press(5, 0);
    const drag = app.move(2, 0);
    expect(drag.changes).toEqual([{ y: 0, runs: [1, 6] }]);
    expect(frameDiff(drag)).toContain("猫e\u0301🤝");
    expect(drag.rows[0]![1]!.style).toEndWith(";27");
    expect(drag.rows[0]![2]!.style).toBe(drag.rows[0]![1]!.style);
    expect(app.release(2, 0).changes).toEqual([]);
    expect(selected).toEqual(["猫e\u0301🤝"]);
    expect(app.selection.key({ key: "Escape", held: false }, () => {})).toBe(true);
    const cleared = app.draw();
    expect(cleared.rows).toEqual(before.rows);
    expect(cleared.changes).toEqual(drag.changes);
    expect(app.draw().changes).toEqual([]);
});

test("a click still activates controls, a drag suppresses activation, and scrolling clears stale text", () => {
    const selected: string[] = [], offset = CreateSignal(1);
    let clicks = 0;
    using app = mount(() => <clickable focusable width={4} height={2} scrollY={offset}
        onClick={() => clicks++} onWheel={delta => { offset.value += delta; }}>
        <selectable onSelect={s => selected.push(s)}><text>{"hide\nABCDEFGH\nlast"}</text></selectable>
    </clickable>);
    app.press(1, 0);
    app.release(1, 0);
    expect(clicks).toBe(1);
    expect(selected).toEqual([]);
    app.press(1, 0);
    app.move(3, 0);
    app.release(3, 1);
    expect(clicks).toBe(1);
    expect(selected).toEqual(["BCD\nEFGH"]);
    app.mouse.feed("\x1b[<65;2;1M");
    app.draw();
    expect(offset.value).toBe(2);
    expect(app.selection.active).toBe(false);
    app.press(0, 0);
    app.release(12, 5);
    expect(selected.at(-1)).toBe("EFGH\nlast");
});

test("identical-looking replacements update ownership and retire a drag without firing stale handlers", () => {
    const id = CreateSignal(0), selected: string[] = [];
    using app = mount(() => id.value < 2
        ? <selectable key={id.value} onSelect={s => selected.push(s)}>same</selectable>
        : <text>same</text>);
    app.press(0, 0);
    id.value = 1;
    expect(app.draw().changes).toEqual([]);
    app.release(3, 0);
    expect(selected).toEqual([]);
    app.press(0, 0);
    app.release(3, 0);
    expect(selected).toEqual(["same"]);
    id.value = 2;
    expect(app.draw().changes).toEqual([{ y: 0, runs: [0, 4] }]);
    expect(app.selection.enabled).toBe(false);
    expect(app.selection.active).toBe(false);
});

test("reversing a drag repaints only changed cells and keeps the latest handler across redraws", () => {
    const revision = CreateSignal(0), suffix = CreateSignal("!"), bold = CreateSignal(false);
    const selected: string[] = [];
    using app = mount(() => {
        const id = revision.value;
        return <horizontal>
            <selectable onSelect={s => selected.push(`${id}:${s}`)}><text bold={bold}>abcdef</text></selectable>
            <text>{suffix}</text>
        </horizontal>;
    });
    app.press(3, 0);
    expect(app.move(5, 0).changes).toEqual([{ y: 0, runs: [3, 6] }]);
    expect(app.move(1, 0).changes).toEqual([{ y: 0, runs: [1, 3, 4, 6] }]);
    suffix.value = "?";
    expect(app.draw().changes).toEqual([{ y: 0, runs: [6, 7] }]);
    bold.value = true;
    expect(app.draw().rows[0]!.slice(0, 6).map(cell => cell.style)).toEqual(["1", "1;7", "1;7", "1;7", "1", "1"]);
    revision.value++;
    expect(app.draw().changes).toEqual([]);
    app.release(1, 0);
    expect(selected).toEqual(["1:bcd"]);
});

test("changing a wide character under the press or resizing mid-drag cancels selection", () => {
    const selected: string[] = [], word = CreateSignal("猫abc");
    using app = mount(() => <selectable onSelect={s => selected.push(s)}><text>{word}</text></selectable>);
    app.press(1, 0); // The continuation cell itself still contains "" after the update.
    word.value = "犬abc";
    app.draw();
    app.release(4, 0);
    expect(selected).toEqual([]);
    app.press(0, 0);
    app.move(2, 0);
    expect(app.selection.active).toBe(true);
    expect(app.draw(12).reset).toBe(true);
    expect(app.selection.active).toBe(false);
    app.release(4, 0);
    expect(selected).toEqual([]);
});

test("a text-only app tracks the mouse and copies rendered text on Ctrl+C before resuming normal exit", async () => {
    let receive!: (chunk: string) => void;
    using open = spyOn(Terminal.prototype, "open").mockImplementation((_, send) => { receive = send; });
    using mouse = spyOn(Terminal.prototype, "enableMouse").mockReturnValue({ top: 0, pointer: undefined });
    using present = spyOn(Terminal.prototype, "present").mockImplementation(() => {});
    using copy = spyOn(Terminal.prototype, "copy").mockImplementation(() => {});
    const app = CreateTUI(() => <selectable><text>{"\x1b[31mred\x1b[0m\t猫"}</text></selectable>, {});
    try {
        app.run();
        expect(mouse).toHaveBeenCalledWith(true, true);
        receive("\x1b[<0;1;1M\x1b[<32;8;");
        receive("1M\x1b[<0;8;1m");
        await Promise.resolve();
        expect(copy).not.toHaveBeenCalled();
        expect(app.mousePosition).toEqual({ x: 7, y: 0 });
        receive("\x03");
        expect(copy).toHaveBeenCalledWith("red    猫");
        expect(app.mousePosition).toBeDefined();
        receive("\x03");
        expect(app.mousePosition).toBeUndefined();
    } finally { app.stop(); }
});
