import { isSignal, unwrap, type Signal } from "./signal";
import type { ClickHandlers } from "./mouse";

export const Fragment = Symbol("clemtui.fragment");
export type Component = (props: any) => JSX.Element;

export namespace JSX {
    export type Element = Node<ElementType>;
    export type Node<K extends ElementType> = K extends ElementType.Component ? ComponentNode
        : K extends ElementType ? NodeShape<K> : never;

    interface ComponentNode {
        key: string | undefined;
        type: ElementType.Component;
        component: Component;
        props: Record<string, unknown>;
        children?: never;
    }

    // Keep recursive children behind an interface so the union can resolve first.
    interface NodeShape<T extends ElementType> {
        key: string | undefined;
        type: T;
        props: T extends ElementType.Text ? { children: StringEquivalent }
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
        box: IntrinsicAttributes & { padding?: Padding, width?: number, height?: number, border?: { type: "line" | "double" | "round" | "bold", color?: string }, background?: { color?: string }, children?: JSX.Element }
        text: IntrinsicAttributes & { children?: StringEquivalent }
    }
}

export enum ElementType {
    Component = "component",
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

type WithChildren<T> = T & JSX.IntrinsicAttributes & { children?: JSX.Element | JSX.Element[] };

type StringEquivalent = string | number | boolean | null | undefined | Signal<unknown> | StringEquivalent[] | { [key: string]: StringEquivalent } | (() => StringEquivalent);

export type Tag = keyof JSX.IntrinsicElements | typeof Fragment | Component;
export type PropsFor<T extends Tag> = T extends keyof JSX.IntrinsicElements ? JSX.IntrinsicElements[T]
    : T extends typeof Fragment ? WithChildren<{}>
    : T extends (props: infer P) => JSX.Element ? P : never;
export type ElementFor<T extends Tag> = T extends typeof Fragment ? JSX.Node<ElementType.Fragment>
    : T extends keyof JSX.IntrinsicElements ? JSX.Node<Extract<ElementType, T>>
    : JSX.Node<ElementType.Component>;

export function jsx<T extends Tag>(type: T, props: NoInfer<PropsFor<T>>, key?: string | number): ElementFor<T>;
export function jsx(
    type: Tag,
    props: Record<string, unknown>,
    key?: string | number,
): JSX.Element {
    // Identity belongs to the parent evaluating the list, even for signal keys.
    const transformedKey = key === undefined ? undefined : String(key);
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
            // Fold static text, leaving live inputs for the mounted binding.
            const children = props.children;
            return { key: transformedKey, type: ElementType.Text, props: {
                children: dynamic(children) ? children as StringEquivalent : toText(children),
            } };
        default:
            if (typeof type === "function") {
                return { key: transformedKey, type: ElementType.Component, component: type, props };
            }
            throw new Error("ClemTUI doesn't support this JSX element type yet: " + String(type));
    }
}

function embedChildren<K extends Exclude<ElementType, ElementType.Text | ElementType.Component>>(
    type: K, key: string | undefined, { children, ...props }: Record<string, unknown>,
): JSX.Node<K> {
    // Child nodes have already been constructed by the JSX transform.
    return { type, key, props, children } as JSX.Node<K>;
}

function dynamic(value: unknown): boolean {
    return isSignal(value) || typeof value === "function" || (Array.isArray(value) && value.some(dynamic));
}

export function toText(child: unknown): string {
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
