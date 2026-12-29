import { expect, test } from "bun:test";
import { CreateSignal, type Signal } from "./index";
import { Tree } from "./tree";
import { Drawer, type Command } from "./drawer";
import { frameDiff } from "./terminal";

test("keyed components move without rerunning; bindings reflow siblings and detach on removal", () => {
    const label = CreateSignal("a"), other = CreateSignal("b"), reverse = CreateSignal(false);
    let pages = 0, items = 0, wakes = 0;
    function Item({ name }: { name: Signal<string> }) {
        items++;
        return <clickable><text>{name}</text></clickable>;
    }
    function Page() {
        pages++;
        const a = <Item key="a" name={label} />, b = <Item key="b" name={other} />;
        return <horizontal>{reverse.value ? [b, a] : [a, b]}</horizontal>;
    }
    const tree = new Tree(Page, {}, () => wakes++);
    const render = () => [...tree.refresh().layout(20, 1).targets.values()];
    const [a, b] = render();
    label.value = "wide";
    expect(render()[1]!.region.x).toBe(4);
    expect([pages, items]).toEqual([1, 2]);
    reverse.value = true;
    expect(render().map(t => t.id)).toEqual([b!.id, a!.id]);
    expect([pages, items]).toEqual([2, 2]);
    tree.dispose();
    other.value = "gone";
    expect(wakes).toBe(2);
});

test("hidden updates survive a reveal, including wide glyph backgrounds and hit IDs", () => {
    const drawer = new Drawer();
    const region = { x: 0, y: 0, z: 0, width: 2, height: 1 };
    const text: Command = { kind: "text", region: { ...region, target: 7 }, lines: ["你"] };
    const cover: Command = { kind: "box", region: { ...region, z: 1 }, border: "line", background: "blue" };
    const draw = (...commands: Command[]) => drawer.compose(commands, 2, 1, 4);
    draw(text, cover);
    const changed = { ...text, lines: ["猫"] };
    expect(frameDiff(draw(changed, cover))).toBe("");
    expect(drawer.hits.size).toBe(0);
    const reveal = draw(changed);
    expect(frameDiff(reveal)).toContain("猫");
    expect([...drawer.hits.values()]).toEqual([7, 7]);
    const half = { ...cover, region: { ...cover.region, width: 1 } };
    draw(changed, half);
    const under = { ...half, background: "red", region: { ...half.region, z: -1 } };
    expect(draw(under, changed, half).rows[0]![1]).toMatchObject({ glyph: " ", background: "41" });
});
