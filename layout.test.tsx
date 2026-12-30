import { expect, test } from "bun:test";
import { CreateSignal, Dialog, Panel, ScrollBox, type Component } from "clemtui";
import { Tree } from "./tree";
import { Drawer } from "./drawer";

function mount(page: Component) {
    const tree = new Tree(page, {}, () => {});
    const drawer = new Drawer();
    return {
        draw(width: number, height: number) {
            const { commands, targets } = tree.refresh().layout(width, height);
            const frame = drawer.compose(commands, width, height, 1);
            const bounds = [...targets.values()].map(({ region: r }) => [r.x, r.y, r.width, r.height]);
            const rows = frame.rows.map(row => row.map(cell => cell.glyph).join("").trimEnd());
            return { bounds, rows, hits: drawer.hits };
        },
        [Symbol.dispose]() { tree.dispose(); },
    };
}

test("percentages use the parent content area, inside borders and padding, on each axis", () => {
    using app = mount(() => <box flexWidth={80} height={14} padding={1}>
        <vertical flexWidth={50} flexHeight={80} padding={{ left: 1, top: 2 }}>
            <clickable flexWidth={50} flexHeight={50} />
            <absolute x={2} y={1} flexWidth={75} flexHeight={50}><clickable /></absolute>
        </vertical>
    </box>);
    expect(app.draw(40, 20).bounds).toEqual([[3, 4, 6, 3], [5, 5, 9, 3]]);
    expect(app.draw(60, 20).bounds).toEqual([[3, 4, 10, 3], [5, 5, 15, 3]]);
});

test("fixed, percentage and hug bases grow after gaps; odd cells go to earlier siblings", () => {
    const share = CreateSignal(25);
    const growing = CreateSignal(true);
    let runs = 0;
    function Page() {
        runs++;
        return <horizontal padding={{ horizontal: 1 }} gap={1} height={3}>
            <clickable width={3} />
            <>
                <clickable flexWidth={share} expand={{ width: growing }} />
                <clickable width={2} expand={{ width: true }} />
            </>
            <clickable><text>!</text></clickable>
            <absolute x={1} width={1} height={1}><text>*</text></absolute>
        </horizontal>;
    }
    using app = mount(Page);
    expect(app.draw(31, 5).bounds).toEqual([[1, 0, 3, 3], [5, 0, 14, 3], [20, 0, 8, 3], [29, 0, 1, 1]]);
    share.value = 50;
    expect(app.draw(31, 5).bounds).toEqual([[1, 0, 3, 3], [5, 0, 17, 3], [23, 0, 5, 3], [29, 0, 1, 1]]);
    growing.value = false;
    expect(app.draw(31, 5).bounds).toEqual([[1, 0, 3, 3], [5, 0, 14, 3], [20, 0, 8, 3], [29, 0, 1, 1]]);
    growing.value = true;
    expect(app.draw(30, 5).bounds).toEqual([[1, 0, 3, 3], [5, 0, 17, 3], [23, 0, 4, 3], [28, 0, 1, 1]]);
    expect(runs).toBe(1);
});

test("hug expansion tracks natural size changes and remeasures content at its final width", () => {
    const word = CreateSignal("ab");
    using app = mount(() => <horizontal>
        <clickable expand={{ width: true }}><text>{word}</text></clickable>
        <clickable width={0} expand={{ width: true }}><text>abcdefgh</text></clickable>
        <text>!</text>
    </horizontal>);
    expect(app.draw(13, 4).rows).toEqual(["ab     abcde!", "       fgh", "", ""]);
    word.value = "abcdef";
    const next = app.draw(13, 4);
    expect(next.bounds).toEqual([[0, 0, 9, 1], [9, 0, 3, 3]]);
    expect(next.rows).toEqual(["abcdef   abc!", "         def", "         gh", ""]);
    expect(next.hits.size).toBe(18);
});

test("expanded panes pass their final dimensions down to nested percentage children", () => {
    using app = mount(() => <vertical height={12} width={20} gap={1}>
        <text>header</text>
        <horizontal expand={{ height: true, width: true }}>
            <Panel flexWidth={50} flexHeight={100}><clickable flexWidth={100} flexHeight={100} /></Panel>
            <clickable width={1} height={1} expand={{ height: true, width: true }} />
        </horizontal>
        <text>footer</text>
    </vertical>);
    const { bounds, rows } = app.draw(40, 14);
    expect(bounds).toEqual([[2, 3, 6, 6], [10, 2, 10, 8]]);
    expect(rows[11]).toBe("footer");
});

test("a descendant's hug size can change while its percentage allocation stays constant", () => {
    const word = CreateSignal("a");
    using app = mount(() => <horizontal>
        <clickable expand={{ width: true }}>
            <vertical flexWidth={100}><text>{word}</text></vertical>
        </clickable>
        <clickable width={0} expand={{ width: true }} />
    </horizontal>);
    expect(app.draw(11, 4).bounds.map(r => r[2])).toEqual([6, 5]);
    word.value = "hello";
    expect(app.draw(11, 4).bounds.map(r => r[2])).toEqual([8, 3]);
    word.value = "a";
    expect(app.draw(11, 4).bounds.map(r => r[2])).toEqual([6, 5]);
});

test("hug height accounts for wrapping after cross-axis expansion, including nested rows", () => {
    using app = mount(() => <vertical>
        <clickable width={2} expand={{ width: true, height: true }}>
            <horizontal>
                <vertical width={1} expand={{ width: true }}><text>abcdefghijklmnop</text></vertical>
                <text>!</text>
            </horizontal>
        </clickable>
        <clickable height={0} expand={{ height: true }} />
    </vertical>);
    expect(app.draw(20, 10).bounds.map(r => r[3])).toEqual([6, 4]);
    expect(app.draw(8, 10).bounds.map(r => r[3])).toEqual([7, 3]);
});

test("clipping a pane preserves its percentage grid, alignment and inset edges", () => {
    using app = mount(() => <absolute x={5} width={20} height={6}>
        <clickable flexWidth={50} flexHeight={50} />
        <horizontal width={15} align="right" padding={{ right: 1 }}>
            <text>abcd</text>
        </horizontal>
        <vertical width={15} height={5} align="bottom">
            <text>bottom</text>
        </vertical>
    </absolute>);
    const whole = app.draw(25, 6);
    expect(whole.rows[0]).toBe("               abcd");
    expect(whole.rows[4]).toBe("     bottom");
    const clipped = app.draw(17, 4);
    expect(clipped.bounds).toEqual([[5, 0, 10, 3]]);
    expect(clipped.rows).toEqual(["               ab", "", "", ""]);
});

test("overfull percentage boxes crop at the parent edge without moving their borders", () => {
    using app = mount(() => <horizontal height={3} gap={1}>
        <box flexWidth={50} flexHeight={100} />
        <box flexWidth={50} flexHeight={100} background={{ color: "red" }}><text>abcdef</text></box>
    </horizontal>);
    expect(app.draw(12, 3).rows).toEqual(["┌────┐ ┌────", "│    │ │abcd", "└────┘ └────"]);
    expect(app.draw(13, 3).rows).toEqual(["┌────┐ ┌────┐", "│    │ │abcd│", "└────┘ └────┘"]);
});

test("percentage stacks align inside their own allocation and clip overflowing siblings", () => {
    const pct = CreateSignal(50);
    using app = mount(() => <screen align={{ horizontal: "center", vertical: "middle" }}>
        <horizontal flexWidth={pct} height={2} align="right">
            <clickable width={3}><text>xyz</text></clickable>
        </horizontal>
    </screen>);
    expect(app.draw(20, 4).bounds).toEqual([[12, 1, 3, 1]]);
    pct.value = 10;
    expect(app.draw(20, 4).rows).toEqual(["", "         yz", "", ""]);
    pct.value = 0;
    expect(app.draw(20, 4).hits.size).toBe(0);
    pct.value = 110;
    expect(app.draw(20, 4).bounds).toEqual([[17, 1, 3, 1]]);
});

test("absolute expansion starts at its offset; a single child can fill its parent on both axes", () => {
    using app = mount(() => <absolute x={2} y={1} width={1} flexHeight={20} expand={{ width: true, height: true }}>
        <box expand={{ width: true, height: true }}>
            <clickable width={2} height={1} expand={{ width: true, height: true }} />
        </box>
    </absolute>);
    expect(app.draw(16, 7).bounds).toEqual([[3, 2, 12, 4]]);
});

test("a percentage dialog stays centered, with a full-size modal backdrop", () => {
    using app = mount(() => <Dialog title="Test" flexWidth={60} flexHeight={50} onClose={() => {}}>Body</Dialog>);
    expect(app.draw(50, 20).bounds.slice(0, 2)).toEqual([[0, 0, 50, 20], [10, 5, 30, 10]]);
    expect(app.draw(80, 24).bounds.slice(0, 2)).toEqual([[0, 0, 80, 24], [16, 6, 48, 12]]);
});

function checkSizeTypes() {
    // @ts-expect-error Choose cells or percent for width.
    <box width={10} flexWidth={50} />;
    // @ts-expect-error Choose cells or percent for height.
    <clickable height={4} flexHeight={30} />;
    // @ts-expect-error A stack has the same sizing rules.
    <vertical height={2} flexHeight={3} />;
    // @ts-expect-error Panels forward these props to their box.
    <Panel width={10} flexWidth={50} />;
    // @ts-expect-error A dialog width cannot be both cells and a percentage.
    <Dialog width={40} flexWidth={50} title="Test" onClose={() => {}} />;
    // @ts-expect-error A scroll pane cannot specify two different height bases.
    <ScrollBox height={3} flexHeight={50} />;
    // @ts-expect-error Percentages are numeric, just like cell counts.
    <absolute flexWidth="20%" />;
}
