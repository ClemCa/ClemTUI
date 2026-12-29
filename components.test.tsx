import { expect, test } from "bun:test";
import {
    Accordion, Button, Checkbox, CommandPalette, CreateSignal, Dialog, List, MultiSelect, NavigationMenu,
    RadioGroup, ScrollBox, Select, Slider, Switch, Table, Tabs, TextInput, Toast, TreeView,
    CreateToasts, type Component, type OnDispose,
} from "clemtui";
import { Tree } from "./tree";
import { Drawer } from "./drawer";
import { Mouse } from "./mouse";
import { Input } from "./keyboard";
import { flushSignals } from "./tracking";

function mount(page: Component, width = 48, height = 14, depth = 1) {
    const drawer = new Drawer(), mouse = new Mouse();
    let dirty = false, lines: string[] = [];
    const tree = new Tree(page, {}, () => { dirty = true; });
    function render(resize = false) {
        for (let count = 0; count < 10; count++) {
            flushSignals();
            dirty = false;
            const scene = tree.refresh(resize).layout(width, height);
            resize = false;
            const frame = drawer.compose(scene.commands, width, height, depth);
            mouse.present(drawer.hits, width, scene.targets);
            lines = frame.rows.map(row => row.map(cell => cell.glyph).join("").trimEnd());
            flushSignals();
            if (!dirty) return lines.join("\n").trimEnd();
        }
        throw new Error("Unstable component tree");
    }
    const input = new Input(event => { mouse.focus.key(event); render(); },
        report => { mouse.feed(report); render(); }, () => tree.dispose());
    function send(data: string) { input.feed(data); return render(); }
    render();
    return {
        render, send,
        click(x: number, y: number) { return send(`\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`); },
        [Symbol.dispose]() { input.dispose(); tree.dispose(); },
    };
}

test("keyed setup runs once, keeps state through resize and reordering, and disposes on removal", () => {
    const order = CreateSignal("ab"), logs: string[] = [];
    function Item({ id }: { id: string }, onDispose: OnDispose) {
        const n = CreateSignal(0);
        logs.push(`+${id}`);
        onDispose(() => logs.push(`-${id}`));
        return () => <Button onClick={() => { n.value++; }}>{id + n.value}</Button>;
    }
    function Group() { return [...order.value].map(id => <Item key={id} id={id} />); }
    {
        using app = mount(() => <vertical gap={1}><Group />{false}<text>end</text></vertical>);
        app.send("\r\r");
        order.value = "ba";
        expect(app.render(true)).toBe(" [ b0 ]\n\n›[ a2 ]\n\nend");
        order.value = "b";
        expect(app.render()).toBe("›[ b0 ]\n\nend");
        expect(logs).toEqual(["+a", "+b", "-a"]);
    }
    expect(logs.at(-1)).toBe("-b");
});

test("one failed cleanup does not strand callbacks on the same component or its siblings", () => {
    const closed: string[] = [];
    function Item({ id }: { id: string }, onDispose: OnDispose) {
        if (id === "a") onDispose(() => { throw new Error("failed to close a"); });
        onDispose(() => closed.push(id));
        return () => <text>{id}</text>;
    }
    const tree = new Tree(() => <><Item id="a" /><Item id="b" /></>, {}, () => {});
    tree.refresh();
    expect(() => tree.dispose()).toThrow("failed to close a");
    tree.dispose();
    expect(closed).toEqual(["a", "b"]);
});

test("render closures get fresh props and only subscribe to reads in the render", () => {
    const seed = CreateSignal(2), label = CreateSignal("first");
    let renders = 0;
    function Counter(_: { label: string }) {
        const value = CreateSignal(seed.value);
        return ({ label }: { label: string }) => {
            renders++;
            return <text>{label}: {value}</text>;
        };
    }
    using app = mount(() => <Counter label={label.value} />);
    seed.value = 42;
    expect(app.render()).toBe("first: 2");
    expect(renders).toBe(1);
    label.value = "second";
    expect(app.render()).toBe("second: 2");
    expect(renders).toBe(2);
});

test("timed notifications cancel their timers on replacement and unmount", async () => {
    const generation = CreateSignal(1);
    const events: string[] = [];
    function Page() {
        const n = generation.value;
        return <Toast key={n} message={`Build ${n}`} duration={15} onDismiss={() => events.push(`dismiss ${n}`)} />;
    }
    {
        using app = mount(Page);
        generation.value = 2;
        expect(app.render()).toContain("Build 2");
        await Bun.sleep(35);
        expect(app.render()).toBe("");
        generation.value = 3;
        app.render();
    }
    await Bun.sleep(35);
    expect(events).toEqual(["dismiss 2"]);
});

test("toast queues can be created outside a component and updated independently", () => {
    const { Toasts, notify, dismiss } = CreateToasts();
    const id = notify("First", "info", 0);
    using app = mount(Toasts);
    expect(app.render()).toContain("First");
    notify("Second", "success", 0);
    dismiss(id);
    expect(app.render()).toContain("Second");
    expect(app.render()).not.toContain("First");
});

test("style-only updates repaint existing glyphs and honor plain output", () => {
    const strong = CreateSignal(false);
    const tree = new Tree(() => <box><><text color="cyan" bold={strong}>tag</text><text>line</text></></box>, {}, () => {});
    const drawer = new Drawer();
    function draw(depth: number) {
        const { commands } = tree.refresh().layout(12, 4);
        return drawer.compose(commands, 12, 4, depth);
    }
    try {
        const initial = draw(4);
        expect(initial.rows[2]![1]!.glyph).toBe("l");
        const style = initial.rows[1]![1]!.style;
        strong.value = true;
        const next = draw(4);
        expect(next.rows[1]![1]!.style).toBe(`1;${style}`);
        expect(next.changes.map(change => change.y)).toEqual([1]);
        expect(draw(1).rows[1]![1]!.style).toBe("");
    } finally { tree.dispose(); }
});

test("keyboard and mouse share focus, disabled controls are skipped, collapsing removes children", () => {
    const events: boolean[] = [];
    using app = mount(() => <vertical>
        <Checkbox onChange={value => events.push(value)}>Build</Checkbox>
        <Button disabled onClick={() => { throw Error("disabled"); }}>Skip</Button>
        <Switch>Sound</Switch>
        <Accordion title="More"><Slider defaultValue={5} /></Accordion>
    </vertical>);
    expect(app.send(" \t ")).toContain("›─● ON");
    app.click(2, 2);
    app.click(3, 1);
    expect(events).toEqual([true, false]);
    expect(app.send("\x1b[Z\r")).toContain("▾ More");
    expect(app.send("\t\x1b[C")).toContain(" 6");
    expect(app.click(3, 4).split("\n")).toHaveLength(4);
});

test("disabling a button cancels held clicks and skips interactive content until re-enabled", () => {
    const disabled = CreateSignal(false);
    const clicks: string[] = [];
    using app = mount(() => <vertical>
        <Button disabled={disabled} onClick={() => clicks.push("button")}>
            <clickable focusable onClick={() => clicks.push("child")}><text>Save</text></clickable>
        </Button>
        <Button onClick={() => clicks.push("next")}>Next</Button>
    </vertical>);
    app.send("\x1b[<0;2;1M");
    disabled.value = true;
    expect(app.render()).toBe("×[ Save ]\n›[ Next ]");
    disabled.value = false;
    app.render();
    app.send("\x1b[<0;2;1m");
    disabled.value = true;
    app.render();
    app.click(5, 1);
    app.send("\t\r");
    expect(clicks).toEqual(["next"]);
    disabled.value = false;
    app.render();
    app.send("\t\r");
    app.click(2, 1);
    expect(clicks).toEqual(["next", "button", "button"]);
});

test("single-line editing handles Unicode, split keys, paste, masking and submit", () => {
    const submissions: string[] = [];
    using app = mount(() => <TextInput width={6} mask onSubmit={s => submissions.push(s)} />);
    app.send("A猫e\u0301\x1b[");
    app.send("D\x7f\x1b[20");
    app.send("0~B\nC\x1b[20");
    const text = app.send("1~\r");
    expect(submissions).toEqual(["AB Cé"]);
    expect(text).toContain("••••│•");
    expect(text).not.toContain("B");
    app.send("\x1b[H\x1b[3~\x1b[F!\r");
    expect(submissions[1]).toBe("B Cé!");
});

test("group navigation skips disabled options, keeps the active item visible and commits by value", () => {
    const events: string[] = [];
    const options = ["one", { value: "two", label: "two", disabled: true }, "three", "four"];
    using app = mount(() => <vertical>
        <Tabs options={[{ value: "a", label: "A", content: "panel A" }, { value: "b", label: "B", content: "panel B" }]} />
        <Select options={options} onChange={v => events.push(v)} />
        <List options={options} height={2} onSelect={v => events.push(v)} />
        <NavigationMenu options={options} onChange={v => events.push(v)} />
        <RadioGroup options={options} onChange={v => events.push(v)} />
    </vertical>, 48, 24);
    expect(app.send("\x1b[C")).toContain("panel B");
    expect(app.send("\t\r\x1b[B\r")).toContain("[ three ▾ ]");
    expect(app.send("\t\x1b[6~ ")).toContain("3–4 / 4");
    app.send("\t\x1b[B\t\x1b[F");
    expect(events).toEqual(["three", "four", "three", "four"]);
});

test("scrolled children keep clipped hit regions and wheel events reach their viewport", () => {
    let clicked = "";
    using app = mount(() => <ScrollBox height={2} width={16}>
        {["A", "B", "C", "D", "E"].map(id => <Button key={id} onClick={() => { clicked = id; }}>{id}</Button>)}
    </ScrollBox>);
    expect(app.send("\x1b[<65;3;1M")).toContain("4–5 / 5");
    app.click(4, 1);
    expect(clicked).toBe("D");
    expect(app.send("\x1b[H")).toContain("1–2 / 5");
    app.click(4, 2);
    expect(clicked).toBe("B");
});

test("tree expansion, multi-selection and table sorting retain row identities", () => {
    let active = "", checked: string[] = [];
    using app = mount(() => <vertical>
        <TreeView items={[{ id: "dir", label: "folder", children: [{ id: "doc", label: "file" }] }]}
            onSelect={id => { active = id; }} />
        <MultiSelect options={["a", "b"]} onChange={values => { checked = values; }} />
        <Table sortable columns={[{ label: "Test", width: 7 }, { label: "Time", width: 6, right: true }]}
            rows={[{ id: "a", cells: ["slow", 20] }, { id: "b", cells: ["fast", 3] }]}
            onSelect={id => { active = id; }} />
    </vertical>);
    expect(app.send("\x1b[C\x1b[B\r")).toContain("file");
    expect(active).toBe("doc");
    app.send("\t \x1b[B ");
    expect(checked).toEqual(["a", "b"]);
    const sorted = app.send("\t\t\r");
    expect(sorted.indexOf("fast")).toBeLessThan(sorted.indexOf("slow"));
    app.send("\t\r");
    expect(active).toBe("a");
});

test("palette filters by label and dispatches enabled command IDs from the search field", () => {
    const events: string[] = [];
    using app = mount(() => <CommandPalette options={[
        { value: "private", label: "Open private", disabled: true },
        { value: "folder", label: "Open folder" }, { value: "file", label: "Open file" }, "Close",
    ]} onSelect={id => events.push(id)} onClose={() => events.push("closed")} />);
    expect(app.send("open\x1b[B\r")).toContain("Open file");
    expect(events).toEqual(["file", "closed"]);
});

test("modal traps and restores focus; escape closes, toast dismisses once", async () => {
    let dismissed = 0;
    function Page() {
        const open = CreateSignal(false);
        const close = () => { open.value = false; };
        return () => <>
            <screen><vertical>
                <Button>First</Button>
                <Button onClick={() => { open.value = true; }}>Open</Button>
            </vertical></screen>
            {open.value && <Dialog title="Modal" onClose={close}>Body</Dialog>}
            <screen align={{ vertical: "bottom" }}><Toast message="Saved" duration={0} onDismiss={() => { dismissed++; }} /></screen>
        </>;
    }
    using app = mount(Page, 60, 16, 4);
    expect(app.send("\t\r\t")).toContain("›[ Close ]");
    app.send("\x1b");
    await Bun.sleep(55);
    expect(app.render()).toContain("›[ Open ]");
    expect(app.click(5, 15)).not.toContain("Saved");
    expect(dismissed).toBe(1);
});
