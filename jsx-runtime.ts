import { isSignal, unwrap } from "./signal";
import type { ClickHandlers } from "./mouse";

export const Fragment = Symbol("clemtui.fragment");

export namespace JSX {
    export type Element = Node<ElementType>;
    export type Node<K extends ElementType> = K extends ElementType ? NodeShape<K> : never;

    // Keep recursive children behind an interface so the union can resolve first.
    interface NodeShape<T extends ElementType> {
        key: string | undefined;
        type: T;
        props: T extends ElementType.Text ? { children: string }
            : T extends keyof IntrinsicElements ? Omit<IntrinsicElements[T], "children">
            : {};
        children?: T extends ElementType.Text ? never
            : T extends ElementType.Box | ElementType.Clickable ? Element : Element | Element[];
    }
    export interface ElementChildrenAttribute { children: unknown }
    export interface IntrinsicAttributes { key?: string | number }
    export interface IntrinsicElements {
        screen: WithChildren<{ z?: number, align?: Alignment }>
        /** Relative to the parent's content origin; excluded from alignment, sizing and gaps. */
        absolute: WithChildren<{ x?: number, y?: number, width?: number, height?: number }>
        clickable: ClickHandlers & { key?: string | number, width?: number, height?: number, children?: JSX.Element }
        vertical: WithChildren<{ padding?: Padding, gap?: number, align?: VerticalAlignment }>
        horizontal: WithChildren<{ padding?: Padding, gap?: number, align?: HorizontalAlignment }>
        box: { padding?: Padding, width?: number, height?: number, border?: { type: "line" | "double" | "round" | "bold", color?: string }, background?: { color?: string }, children?: JSX.Element }
        text: { children?: StringEquivalent }
    }
}

export enum ElementType {
    Fragment = "fragment",
    Screen = "screen",
    Absolute = "absolute",
    Clickable = "clickable",
    Vertical = "vertical",
    Horizontal = "horizontal",
    Box = "box",
    Text = "text"
}

export type Padding = number | {
    horizontal?: number; vertical?: number;
    left?: number; right?: number; top?: number; bottom?: number;
};

type Alignment = {
    vertical?: VerticalAlignment;
    horizontal?: HorizontalAlignment;
};

type VerticalAlignment = "top" | "middle" | "bottom";
type HorizontalAlignment = "left" | "center" | "right";

type WithChildren<T> = T & { children?: JSX.Element | JSX.Element[] };

type StringEquivalent = string | number | boolean | null | undefined | StringEquivalent[] | { [key: string]: StringEquivalent } | (() => StringEquivalent);

export type Tag = keyof JSX.IntrinsicElements | typeof Fragment | ((props: any) => JSX.Element);
export type PropsFor<T extends Tag> = T extends keyof JSX.IntrinsicElements ? JSX.IntrinsicElements[T]
    : T extends typeof Fragment ? WithChildren<{}>
    : T extends (props: infer P) => JSX.Element ? P : never;
export type ElementFor<T extends Tag> = T extends typeof Fragment ? JSX.Node<ElementType.Fragment>
    : T extends keyof JSX.IntrinsicElements ? JSX.Node<Extract<ElementType, T>>
    : JSX.Element;

export function jsx<T extends Tag>(type: T, props: NoInfer<PropsFor<T>>, key?: string | number): ElementFor<T>;
export function jsx(
    type: keyof JSX.IntrinsicElements | typeof Fragment | ((props: any) => JSX.Element),
    props: Record<string, unknown>,
    key?: string | number,
): JSX.Element {
    const transformedKey = transformKey(key);
    switch (type) {
        case Fragment:
            return embedChildren(ElementType.Fragment, transformedKey, props);
        case ElementType.Screen:
            return embedChildren(ElementType.Screen, transformedKey, props);
        case ElementType.Absolute:
            return embedChildren(ElementType.Absolute, transformedKey, props);
        case ElementType.Clickable:
            return embedChildren(ElementType.Clickable, transformedKey, props);
        case ElementType.Vertical:
            return embedChildren(ElementType.Vertical, transformedKey, props);
        case ElementType.Horizontal:
            return embedChildren(ElementType.Horizontal, transformedKey, props);
        case ElementType.Box:
            return embedChildren(ElementType.Box, transformedKey, props);
        case ElementType.Text:
            return { key: transformedKey, type: ElementType.Text, props: propsToText(props) };
        default:
            if (typeof type === "function") {
                return type(props);
            }
            throw new Error("ClemTUI doesn't support this JSX element type yet: " + String(type));
    }
}

function transformKey(key: string | number | undefined): string | undefined {
    if (key === undefined) return undefined;
    if (typeof key === "number") return key.toString();
    return key;
}

function embedChildren<K extends Exclude<ElementType, ElementType.Text>>(
    type: K, key: string | undefined, { children, ...props }: Record<string, unknown>,
): JSX.Node<K> {
    // Child nodes have already been constructed by the JSX transform.
    for (const [key, value] of Object.entries(props)) {
        if (isSignal(value)) props[key] = unwrap(value);
    }
    return { type, key, props, children } as JSX.Node<K>;
}

function propsToText(props: Record<string, unknown>): { children: string } {
    return { children: toText(props.children) };
}

function toText(child: unknown): string {
    if (isSignal(child)) return toText(unwrap(child));
    if (child == null) return "";
    if (Array.isArray(child)) return child.map(toText).join("");
    if (typeof child === "function") return toText(child());
    if (typeof child === "object" && !("toString" in child)) {
        throw new Error("Invalid child type for <text>");
    }
    return String(child);
}

export { jsx as jsxs };
