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
        hover(x: number, y: number) { return send(`\x1b[<35;${x};${y}M`); },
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

test("auto width grows and shrinks in cells and scrolls at the cap", () => {
    const cap = CreateSignal(5);
    using app = mount(() => <TextInput width="auto" minWidth={3} maxWidth={cap} />);
    expect(app.send("a")).toContain("[a│ ]");
    expect(app.send("猫")).toContain("[a猫│]");
    expect(app.send("bc")).toContain("[猫bc│]");
    cap.value = 6;
    expect(app.render()).toContain("[a猫bc│]");
    expect(app.send("\x7f\x7f")).toContain("[a猫│]");
});

test("auto width measures the placeholder and masked graphemes, reserving space on blur", () => {
    using app = mount(() => <vertical>
        <TextInput width="auto" placeholder="Name" mask />
        <Button>Next</Button>
    </vertical>);
    expect(app.render()).toContain("[│Name]");
    expect(app.send("猫e\u0301")).toContain("[••│]");
    expect(app.send("\t")).toContain("[•• ]");
});

test("held arrows stop at text boundaries and fresh presses move focus in either direction", () => {
    using app = mount(() => <horizontal>
        <Button>Before</Button>
        <TextInput autoFocus defaultValue="猫a" width={5} />
        <Button>After</Button>
    </horizontal>);
    app.send("\x1b[1;1:1D");
    expect(app.send("\x1b[1;1:2D\x1b[1;1:2D")).toContain("│猫a");
    expect(app.send("\x1b[1;1:3D")).toContain("│猫a");
    expect(app.send("\x1b[D")).toContain("›[ Before ]");
    app.send("\t\x1b[C");
    expect(app.send("\x1b[1;1:2C\x1b[1;1:2C")).toContain("猫a│");
    expect(app.send("\x1b[1;1:3C\x1b[1;1:1C")).toContain("›[ After ]");
});

test("legacy navigation infers rapid repeats until explicit keyboard reports are available", () => {
    const held: boolean[] = [];
    const input = new Input(event => held.push(event.held), () => {}, () => {});
    input.feed("\x1b[D", 0);
    input.feed("\x1b[D", 35);
    input.feed("\x1b[D", 200);
    input.feed("x\x1b[D", 220);
    input.feed("\x1b[?2u\x1b[D\x1b[1;1:", 230);
    input.feed("2D\x1b[1;1:3D", 700);
    expect(held).toEqual([false, true, false, false, false, false, true]);
});

test("Kitty explicit keys preserve typed text and Shift+Tab leaves a pane only once", () => {
    const submitted: string[] = [];
    using app = mount(() => <vertical>
        <Button>Before</Button>
        <TextInput autoFocus onSubmit={s => submitted.push(s)} />
    </vertical>);
    app.send("\x1b[?26u\x1b[104;2;72u\x1b[104;1:3u\x1b[49;2;33u\x1b[0;;101:");
    app.send("769u\x1b[57404;129;53u\x1b[104;;27u\x1b[0;;1114112u\x1b[13u\x1b[13;1:3u");
    expect(submitted).toEqual(["H!é5"]);
    expect(app.send("\x1b[57441;2u\x1b[9;2u\x1b[57441;1:3u\x1b[9;1:3u")).toContain("›[ Before ]");
    expect(app.send("\x1b[9u\x1b[9;1:3u")).toContain("H!é5│");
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

test("custom navigation can consume, wrap locally, or hand off to spatial and Tab navigation", () => {
    const calls: string[] = [];
    function Picker() {
        const index = CreateSignal(0);
        return () => <clickable focusable navigation={{
            left: () => { index.value = (index.value + 2) % 3; },
            right: () => {
                if (index.value === 2) return false;
                index.value++;
            },
            tab: () => { calls.push("tab"); },
            shiftTab: () => false,
        }}><text>Item {index}</text></clickable>;
    }
    using app = mount(() => <horizontal>
        <Picker />
        <Button disabled>Skip</Button>
        <Button navigation={{ left: () => false }}>Next</Button>
    </horizontal>);
    expect(app.send("\x1b[D")).toContain("Item 2");
    expect(app.send("\t")).not.toContain("›[ Next ]");
    expect(calls).toEqual(["tab"]);
    expect(app.send("\x1b[C")).toContain("›[ Next ]");
    expect(app.send("\x1b[D")).not.toContain("›[ Next ]");
    expect(app.send("\x1b[Z")).toContain("›[ Next ]");
});

test("Right wraps from Open only to search instead of moving diagonally to Crew", () => {
    using app = mount(() => <vertical>
        <horizontal><TextInput width={10} /><Switch>Open only</Switch></horizontal>
        <horizontal padding={{ left: 32 }}><Button>Crew</Button></horizontal>
    </vertical>);
    expect(app.send("\t\x1b[C")).toContain("›[│");
    expect(app.send("\x1b[D")).toContain("›●─ OFF");
    expect(app.send("\x1b[B")).toContain("›[ Crew ]");
});

test("directions use geometry, Tab uses layout order and overrides replace built-in handling", () => {
    const changes: string[] = [];
    using app = mount(() => <vertical>
        <horizontal>
            <Tabs options={["A", "B"]} navigation={{ right: () => false }} onChange={v => changes.push(v)} />
            <Button>Side</Button>
        </horizontal>
        <horizontal>
            <Button>Bottom</Button>
            <Button>End</Button>
        </horizontal>
    </vertical>);
    expect(app.send("\x1b[C")).toContain("›[ Side ]");
    expect(changes).toEqual([]);
    expect(app.send("\x1b[C")).toContain("›[ A ]");
    expect(app.send("\x1b[D")).toContain("›[ Side ]");
    expect(app.send("\t")).toContain("›[ Bottom ]");
    expect(app.send("\x1b[C")).toContain("›[ End ]");
    expect(app.send("\x1b[A")).toContain("›[ Side ]");
});

test("horizontal moves follow the active list row, even after returning from a side control", () => {
    using app = mount(() => <horizontal gap={2}>
        <List options={["one", "two", "three"]} />
        <vertical><Button>First</Button><Button>Middle</Button><Button>Last</Button></vertical>
    </horizontal>);
    expect(app.send("\x1b[C")).toContain("›[ First ]");
    expect(app.send("\x1b[D\x1b[B\x1b[B\x1b[C")).toContain("›[ Last ]");
});

test("Up and Down leave the selected tab alone and wrap between rows of controls", () => {
    const changes: string[] = [];
    using app = mount(() => <vertical>
        <Tabs options={["Tasks", "Log"]} onChange={id => changes.push(id)} />
        <Button disabled>Skipped</Button>
        <TextInput width={12} />
        <Button>New</Button>
    </vertical>);
    const up = "\x1b[A", down = "\x1b[B";
    expect(app.send(up)).toContain("›[ New ]");
    expect(app.send(down)).toContain("›[ Tasks ]");
    expect(app.send(down)).toContain("›[│");
    expect(app.send(up)).toContain("›[ Tasks ]");
    expect(changes).toEqual([]);
    expect(app.send("\x1b[C")).toContain("›[ Log ]");
    expect(app.send(down + down + down)).toContain("›[ Log ]");
    expect(changes).toEqual(["Log"]);
});

test("Tab and vertical arrows enter table rows and return to the originating header", () => {
    const events: string[] = [];
    using app = mount(() => <vertical>
        <TextInput width={20} />
        <Table sortable columns={[{ label: "Task", width: 10 }, { label: "Crew", width: 6 }]}
            rows={[{ id: "1", cells: ["First", "Site"] }, { id: "2", cells: ["Second", "Arts"] }]}
            onNavigate={id => events.push(id)} onSelect={id => events.push(`open ${id}`)} />
        <Button>New</Button>
    </vertical>);
    const up = "\x1b[A", down = "\x1b[B";
    expect(app.send(down)).toContain("›Task");
    expect(app.send("\t")).toContain("›Crew");
    expect(app.send(down)).toContain("›◆ First");
    expect(app.send(down)).toContain("›  Second");
    app.send(up);
    expect(app.send(up)).toContain("›Crew");
    expect(app.send(up)).toContain("›[│");
    expect(app.send("\t\t\t")).toContain("›◆ First");
    expect(app.send("\t")).toContain("›[ New ]");
    expect(app.send("\x1b[Z")).toContain("›◆ First");
    app.send(down + "\r");
    expect(events).toEqual(["2", "1", "2", "2", "open 2"]);
});

test("moving from tabs to a menu hands keyboard navigation to the hovered row", () => {
    const events: string[] = [];
    using app = mount(() => <vertical>
        <Tabs options={["Form", "Menu"]} onChange={id => events.push(`tab ${id}`)} />
        <NavigationMenu options={["Mode", "Files", "Builds"]}
            onChange={id => events.push(`menu ${id}`)} onSelect={id => events.push(`select ${id}`)} />
        <List options={["one", "two"]} onSelect={id => events.push(`list ${id}`)} />
    </vertical>);
    expect(app.hover(4, 3)).not.toContain("›[ Form ]");
    expect(events).toEqual([]);
    expect(app.send("\x1b[B")).toContain("›◆ Builds");
    app.send("\r");
    app.hover(4, 6);
    app.send("\r");
    expect(events).toEqual(["menu Builds", "select Builds", "list two"]);
    app.send("\t");
    app.render(true);
    app.send("\x1b[C");
    expect(events.at(-1)).toBe("tab Menu");
});

test("a text input can hand an unhandled arrow to the hovered group", () => {
    using app = mount(() => <vertical>
        <TextInput width={10} />
        <List options={["one", "two", "three"]} />
    </vertical>);
    app.hover(4, 3);
    expect(app.send("\x1b[B")).toContain("›  three");
    expect(app.send("\x1b[A")).toContain("›  two");
    expect(app.send("\t")).toContain("│");
    expect(app.render()).not.toContain("›  two");
});

test("menu hover previews the entire row without interrupting typing or changing the open panel", () => {
    const events: string[] = [];
    using app = mount(() => <vertical>
        <TextInput width={12} />
        <NavigationMenu options={[
            { value: "a", label: "Projects", content: "Project panel" },
            { value: "b", label: "Git", content: "Git panel" },
            { value: "c", label: "Hidden", disabled: true },
        ]} onNavigate={id => events.push(`preview ${id}`)}
            onChange={id => events.push(`change ${id}`)} onSelect={id => events.push(`select ${id}`)} />
    </vertical>);
    const preview = app.hover(10, 3);
    expect(preview).toContain("·  Git");
    expect(preview).toContain("◆ Projects");
    expect(preview).toContain("Project panel");
    expect(app.send("x")).toContain("x│");
    app.hover(5, 3);
    expect(app.hover(4, 4)).not.toContain("·  Git");
    app.click(4, 4);
    expect(events).toEqual(["preview b"]);
    app.hover(4, 3);
    expect(app.click(10, 3)).toContain("Git panel");
    expect(events).toEqual(["preview b", "preview b", "change b", "select b"]);
});

test("hover stays under the pointer and a stationary pointer does not undo keyboard or wheel navigation", () => {
    const events: string[] = [];
    using app = mount(() => <List height={3} options={["one", "two", "three", "four", "five"]}
        onNavigate={id => events.push(id)} onSelect={id => events.push(`select ${id}`)} />);
    expect(app.hover(4, 3)).toContain("›  three\n  1–3 / 5");
    expect(app.send("\x1b[B")).toContain("›  four\n  2–4 / 5");
    expect(app.send("\x1b[<65;4;3M")).toContain("›  five\n  3–5 / 5");
    app.render(true);
    expect(events).toEqual(["three", "four", "five"]);
    app.click(4, 3);
    expect(events.at(-1)).toBe("select five");
});

test("disabled rows ignore hover and clicks but still let the list scroll", () => {
    const events: string[] = [];
    using app = mount(() => <vertical>
        <TextInput width={10} />
        <List height={2} options={["A", { value: "B", label: "B", disabled: true }, "C"]}
            onNavigate={id => events.push(id)} onSelect={id => events.push(`select ${id}`)} />
    </vertical>);
    app.hover(4, 3);
    app.click(4, 3);
    expect(app.send("x")).toContain("x│");
    expect(events).toEqual([]);
    expect(app.send("\x1b[<65;4;3M")).toContain("2–3 / 3");
    expect(events).toEqual(["C"]);
});

test("tabs, radio choices, multi-select and open dropdowns only commit on confirmation", () => {
    const events: string[] = [];
    const options = ["A", "B"];
    using app = mount(() => <vertical>
        <Tabs options={options} onChange={id => events.push(id)} />
        <RadioGroup options={options} onChange={id => events.push(id)} />
        <MultiSelect options={options} onChange={ids => events.push(ids.join())} />
        <Select options={options} onChange={id => events.push(id)} />
    </vertical>);
    expect(app.hover(10, 1)).toContain("[ A ]›  B");
    expect(app.hover(5, 3)).toContain("›( ) B");
    expect(app.hover(5, 5)).toContain("›  [ ] B");
    app.click(3, 6);
    expect(app.hover(4, 8)).toContain("[ A ▴ ]");
    expect(events).toEqual([]);
    expect(app.click(4, 8)).toContain("[ B ▾ ]");
    expect(app.click(4, 5)).toContain("[✓] B");
    expect(app.click(4, 3)).toContain("(●) B");
    expect(app.click(10, 1)).toContain("[ B ]");
    expect(events).toEqual(["B", "B", "B", "B"]);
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

test("a flexible ScrollBox pages by the actual viewport and reserves a row for its indicator", () => {
    const percent = CreateSignal(50);
    using app = mount(() => <vertical>
        <ScrollBox flexWidth={50} flexHeight={percent}>
            {Array.from({ length: 10 }, (_, i) => <text key={i}>line {i + 1}</text>)}
        </ScrollBox>
        <text>after</text>
    </vertical>, 42, 10);
    expect(app.render().split("\n")).toEqual(["line 1", "line 2", "line 3", "line 4", "›─ 1–4 / 10 ↓", "after"]);
    expect(app.send("\x1b[6~")).toContain("5–8 / 10");
    percent.value = 80;
    expect(app.render()).toContain("4–10 / 10");
    expect(app.send("\x1b[5~")).toContain("1–7 / 10");
    // Wheel events outside the half-width viewport leave it in place.
    expect(app.send("\x1b[<65;22;2M")).toContain("1–7 / 10");
    expect(app.send("\x1b[<65;21;2M")).toContain("4–10 / 10");
});

test("expanding scroll panes share room with fixed siblings and can return to hugging content", () => {
    const grow = CreateSignal(true);
    using app = mount(() => <vertical>
        <text>header</text>
        <ScrollBox expand={{ height: grow }}><text>one</text><text>two</text></ScrollBox>
        <text>footer</text>
    </vertical>, 24, 8);
    expect(app.render().split("\n")).toEqual(["header", "one", "two", "", "", "", "›─ 1–2 / 2 ─", "footer"]);
    grow.value = false;
    expect(app.render().split("\n")).toEqual(["header", "one", "two", "›─ 1–2 / 2 ─", "footer"]);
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

test("Escape closes the palette even when followed immediately by a mouse report", () => {
    const open = CreateSignal(false);
    const close = () => { open.value = false; };
    using app = mount(() => <>
        <screen><Button onClick={() => { open.value = true; }}>Commands</Button></screen>
        {open.value && <CommandPalette options={["One", "Two"]} onSelect={() => {}}
            onClose={close} />}
    </>, 60, 20);
    expect(app.send("\r")).toContain("Search commands");
    app.send("\x1b");
    const result = app.send("\x1b[<35;2;2M");
    expect(result).not.toContain("[<35");
    expect(result).toBe("›[ Commands ]");
    expect(app.send("\r\x1b\x1b[B")).toBe("›[ Commands ]");
});

test("command palette shares the hovered command with the focused search field", () => {
    const events: string[] = [];
    using app = mount(() => <CommandPalette options={["Alpha", "Beta", "Gamma"]}
        onSelect={id => events.push(id)} onClose={() => events.push("closed")} />, 60, 20);
    const lines = app.render().split("\n");
    const y = lines.findIndex(line => line.includes("Beta"));
    const x = lines[y]!.indexOf("Beta");
    expect(app.hover(x + 1, y + 1)).toContain("·◆ Beta");
    expect(events).toEqual([]);
    expect(app.send("\x1b[A")).toContain("◆ Alpha");
    expect(app.render()).not.toContain("·  Beta");
    app.hover(x + 2, y + 1);
    app.send("\r");
    expect(events).toEqual(["Beta", "closed"]);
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
