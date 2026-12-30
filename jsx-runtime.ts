import { isSignal, unwrap, type Signal } from "./signal";
import type { ClickHandlers } from "./mouse";
import type { SelectionScope } from "./selection";
import type { SurfaceProps } from "./surface";
import { Image, ASCII, type ImageProps, type ASCIIProps } from "./image";
import { Terminal, type TerminalProps } from "./subterminal";

export const Fragment = Symbol("clemtui.fragment");
export type Children = JSX.Element | string | number | null | undefined | boolean | readonly Children[];
export type OnDispose = (cleanup: () => void) => void;
export type Render<P> = (props: P) => Children;
export type Component<P = any> = (props: P, onDispose: OnDispose) => Children | Render<P>;
export type TextStyle = { color?: string; background?: string; bold?: boolean; underline?: boolean; inverse?: boolean };

/** A base size in cells or percent of the parent's content area, independently on each axis. */
export type SizeProps =
    ({ width?: number; flexWidth?: never } | { width?: never; flexWidth: number }) &
    ({ height?: number; flexHeight?: never } | { height?: never; flexHeight: number }) & {
        /** Share space left over after measuring siblings and gaps. */
        expand?: { width?: boolean; height?: boolean };
    };

export enum ElementType {
    Component = "component",
    Fragment = "fragment",
    Screen = "screen",
    Absolute = "absolute",
    Clickable = "clickable",
    Selectable = "selectable",
    Vertical = "vertical",
    Horizontal = "horizontal",
    Box = "box",
    Surface = "surface",
    Text = "text"
}

import Kind = ElementType;
export namespace JSX {
    export type ElementType = keyof IntrinsicElements | Component;
    export type Element = Node<Kind>;
    export type Node<K extends Kind> = K extends Kind.Component ? ComponentNode
        : K extends Kind ? NodeShape<K> : never;

    interface ComponentNode {
        key: string | undefined;
        type: Kind.Component;
        component: Component;
        props: Record<string, unknown>;
        children?: never;
    }

    // Keep recursive children behind an interface so the union can resolve first.
    interface NodeShape<T extends Kind> {
        key: string | undefined;
        type: T;
        props: T extends Kind.Text ? TextStyle & { children: StringEquivalent }
            : T extends Kind.Surface ? SurfaceProps
            : T extends keyof IntrinsicElements ? Omit<IntrinsicElements[T], "children">
            : {};
        children?: T extends Kind.Text ? never : Children;
    }
    export interface ElementChildrenAttribute { children: unknown }
    export interface IntrinsicAttributes { key?: string | number }
    export interface IntrinsicElements {
        screen: WithChildren<{ z?: number, align?: Alignment }>
        /** Relative to the parent's content origin; excluded from alignment, sizing and gaps. */
        absolute: WithChildren<SizeProps & { x?: number, y?: number }>
        clickable: IntrinsicAttributes & SizeProps & ClickHandlers & { scrollY?: number, children?: JSX.Element }
        /** Allow a drag to select visible descendant text without adding a layout box. */
        selectable: WithChildren<SelectionScope>
        vertical: WithChildren<SizeProps & { padding?: Padding, gap?: number, align?: VerticalAlignment }>
        horizontal: WithChildren<SizeProps & { padding?: Padding, gap?: number, align?: HorizontalAlignment }>
        box: IntrinsicAttributes & SizeProps & { padding?: Padding, border?: { type: "line" | "double" | "round" | "bold", color?: string }, background?: { color?: string }, children?: JSX.Element }
        text: IntrinsicAttributes & TextStyle & { children?: StringEquivalent }
        image: IntrinsicAttributes & ImageProps
        ascii: IntrinsicAttributes & ASCIIProps
        terminal: IntrinsicAttributes & TerminalProps
    }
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

type WithChildren<T> = T & JSX.IntrinsicAttributes & { children?: Children };

type StringEquivalent = string | number | boolean | null | undefined | Signal<unknown> | StringEquivalent[] | { [key: string]: StringEquivalent } | (() => StringEquivalent);

export type Tag = keyof JSX.IntrinsicElements | typeof Fragment | Component;
export type PropsFor<T extends Tag> = T extends keyof JSX.IntrinsicElements ? JSX.IntrinsicElements[T]
    : T extends typeof Fragment ? WithChildren<{}>
    : T extends Component<infer P> ? P : never;
export type ElementFor<T extends Tag> = T extends typeof Fragment ? JSX.Node<ElementType.Fragment>
    : T extends "image" | "ascii" | "terminal" ? JSX.Node<ElementType.Component>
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
        case ElementType.Selectable:
            return embedChildren(ElementType.Selectable, transformedKey, props);
        case ElementType.Vertical:
            return embedChildren(ElementType.Vertical, transformedKey, props);
        case ElementType.Horizontal:
            return embedChildren(ElementType.Horizontal, transformedKey, props);
        case ElementType.Box:
            return embedChildren(ElementType.Box, transformedKey, props);
        case "image":
        case "ascii":
        case "terminal":
            return { key: transformedKey, type: ElementType.Component,
                component: type === "terminal" ? Terminal : type === "image" ? Image : ASCII, props };
        case ElementType.Text:
            // Fold static text, leaving live inputs for the mounted binding.
            const children = props.children;
            return { key: transformedKey, type: ElementType.Text, props: {
                ...props,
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
