import { expect, test } from "bun:test";
import { ElementType, jsx, type JSX } from "./jsx-runtime";
import { jsxDEV } from "./jsx-dev-runtime";

test("nested nodes retain their typed props", () => {
    const text = jsx("text", { children: ["Count: ", 2] });
    const box = jsxDEV("box", { width: 20, children: text });
    const column = jsx("vertical", { gap: 1, children: box });
    expect(column.props.gap).toBe(1);
    expect(column.children).toBe(box);
    expect(box.props.width).toBe(20);
    expect(box.children).toBe(text);
    expect(text.props.children).toBe("Count: 2");
});

test("selectable is a keyed intrinsic with separate children and selection handler", () => {
    const children = ["prefix", jsx("text", { children: "suffix" })];
    const onSelect = (text: string) => {};
    const node = jsxDEV("selectable", { children, onSelect }, 42);
    expect(node.type).toBe(ElementType.Selectable);
    expect(node.key).toBe("42");
    expect(node.props.onSelect).toBe(onSelect);
    expect(node.children).toBe(children);
});

function checkTypes(element: JSX.Element) {
    if (element.type === ElementType.Box) {
        const width: number | undefined = element.props.width;
        // @ts-expect-error Only layout nodes have a gap.
        element.props.gap;
    }
    // @ts-expect-error Text cannot take a box width.
    jsx("text", { width: 10 });
    // @ts-expect-error Component inputs must match the component signature.
    jsx((props: { id: number }) => element, { id: "invalid" });
}
