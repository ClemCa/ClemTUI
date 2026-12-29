import { ElementType, type JSX, type Padding, type TextStyle } from "./jsx-runtime";
import { LayoutText } from "./text-layout";
import type { Command } from "./drawer";
import type { Target } from "./mouse";

export type Region = Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
    originX?: number;
    originY?: number;
    target?: number;
}>;

type Kind = Exclude<ElementType, ElementType.Component>;
export type LayoutElement = {
    [K in Kind]: { type: K; props: K extends ElementType.Text ? TextStyle & { children: string } : JSX.Node<K>["props"] }
}[Kind];
type Size = { width: number; height: number };
type Measurement = Size & { lines?: readonly string[] };
type Scene = { commands: Command[]; targets: Map<number, Target> };

function clip(parent: Region, x: number, y: number, width: number, height: number): Region {
    const left = Math.max(parent.x, x), top = Math.max(parent.y, y);
    return {
        x: left, y: top, z: parent.z, target: parent.target,
        width: Math.max(0, Math.min(parent.x + parent.width, x + width) - left),
        height: Math.max(0, Math.min(parent.y + parent.height, y + height) - top),
        originX: x < left ? x : undefined,
        originY: y < top ? y : undefined,
    };
}

function equalRegion(a: Region | undefined, b: Region) {
    return a === b || (a && a.x === b.x && a.y === b.y && a.z === b.z &&
        a.width === b.width && a.height === b.height && a.target === b.target &&
        a.originX === b.originX && a.originY === b.originY);
}

function insets(padding: Padding = 0, border = 0) {
    const p = typeof padding === "number" ? { horizontal: padding, vertical: padding } : padding;
    const cells = (n = 0) => border + (Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0);
    const left = cells(p.left ?? p.horizontal);
    const top = cells(p.top ?? p.vertical);
    return { left, top, width: left + cells(p.right ?? p.horizontal), height: top + cells(p.bottom ?? p.vertical) };
}

function inset(region: Region, padding: ReturnType<typeof insets>) {
    const x = region.originX ?? region.x, y = region.originY ?? region.y;
    return clip(region, x + padding.left, y + padding.top,
        region.x + region.width - x - padding.width, region.y + region.height - y - padding.height);
}

function samePadding(a?: Padding, b?: Padding) {
    if (a === b) return true;
    const before = insets(a), after = insets(b);
    return before.left === after.left && before.top === after.top &&
        before.width === after.width && before.height === after.height;
}

function offset(space: number, align?: string) {
    if (align === "middle" || align === "center") return Math.floor(space / 2);
    return align === "right" || align === "bottom" ? space : 0;
}

function measuresChildren(element: LayoutElement) {
    return element.type === ElementType.Vertical || element.type === ElementType.Horizontal ||
        element.type === ElementType.Fragment ||
        (element.type === ElementType.Clickable && element.props.scrollY !== undefined) ||
        ((element.type === ElementType.Box || element.type === ElementType.Clickable) &&
            (element.props.width === undefined || element.props.height === undefined));
}

let nextTarget = 1;

/** Persistent measurements and placements belong to one mounted intrinsic. */
export class LayoutNode {
    private parent?: LayoutNode;
    private children: LayoutNode[] = [];
    private pending?: Set<LayoutNode>;
    private measureDirty = true;
    private placementDirty = true;
    private constraints?: Size;
    private size: Measurement = { width: 0, height: 0 };
    private allocation?: Region;
    private command?: Command;
    private readonly id: number;

    constructor(private element: LayoutElement) {
        this.id = element.type === ElementType.Clickable ? nextTarget++ : 0;
    }

    private invalidate(measure: boolean) {
        this.measureDirty ||= measure;
        this.placementDirty = true;
        let child: LayoutNode = this;
        while (child.parent) {
            const pending = child.parent.pending ??= new Set();
            if (pending.has(child)) break;
            pending.add(child);
            child = child.parent;
        }
    }

    update(element: LayoutElement) {
        const old = this.element;
        this.element = element;
        if (element.type === ElementType.Text && old.type === ElementType.Text &&
            element.props.children === old.props.children) {
            const a = element.props, b = old.props;
            if (a.color !== b.color || a.background !== b.background || a.bold !== b.bold ||
                a.underline !== b.underline || a.inverse !== b.inverse) this.invalidate(false);
            return;
        }
        if (element.type === ElementType.Clickable && old.type === ElementType.Clickable &&
            element.props.width === old.props.width && element.props.height === old.props.height &&
            element.props.scrollY === old.props.scrollY) return;
        if (element.type === ElementType.Box && old.type === ElementType.Box) {
            const a = old.props, b = element.props;
            const measure = a.width !== b.width || a.height !== b.height || !samePadding(a.padding, b.padding);
            if (measure || a.border?.type !== b.border?.type || a.border?.color !== b.border?.color ||
                a.background?.color !== b.background?.color) this.invalidate(measure);
            return;
        }
        if ((element.type === ElementType.Vertical || element.type === ElementType.Horizontal) &&
            (old.type === ElementType.Vertical || old.type === ElementType.Horizontal)) {
            const a = old.props, b = element.props;
            const measure = a.gap !== b.gap || !samePadding(a.padding, b.padding);
            if (measure || a.align !== b.align) this.invalidate(measure);
            return;
        }
        this.invalidate(element.type !== ElementType.Screen && element.type !== ElementType.Absolute);
    }

    setChildren(children: LayoutNode[]) {
        if (this.children.length === children.length && children.every((child, i) => child === this.children[i])) return;
        for (const child of this.children) child.parent = undefined;
        this.children = children;
        for (const child of children) child.parent = this;
        if (this.pending) for (const child of this.pending) {
            if (child.parent !== this) this.pending.delete(child);
        }
        this.invalidate(true);
    }

    private flow(): LayoutNode[] {
        if (!this.children.some(child => child.element.type === ElementType.Fragment)) return this.children;
        return this.children.flatMap(child => child.element.type === ElementType.Fragment ? child.flow() : [child]);
    }

    // A fragment passed as the sole content of a box or target needs a real
    // measured size. Stacks flatten it; screens retain overlay semantics.
    private container(): LayoutElement {
        if (this.element.type === ElementType.Fragment &&
            (this.parent?.element.type === ElementType.Box || this.parent?.element.type === ElementType.Clickable)) {
            return { type: ElementType.Vertical, props: {} };
        }
        return this.element;
    }

    private measure(width: number, height: number): Measurement {
        if (!this.measureDirty && this.constraints?.width === width &&
            (this.element.type === ElementType.Text || this.constraints.height === height)) return this.size;
        this.constraints = { width, height };
        this.measureDirty = false;
        this.placementDirty = true;
        const element = this.container();
        switch (element.type) {
            case ElementType.Screen:
            case ElementType.Absolute:
            case ElementType.Fragment:
                // Overlays measure their children at placement, once the clip is known.
                return this.size = { width: 0, height: 0 };
            case ElementType.Text:
                return this.size = LayoutText(element.props.children, width);
            case ElementType.Clickable:
            case ElementType.Box: {
                const padding = element.type === ElementType.Box ? insets(element.props.padding, 1) : insets();
                const child = this.children[0];
                const content = child ? child.measure(
                    Math.max(0, Math.min(width, element.props.width ?? width) - padding.width),
                    Math.max(0, Math.min(height, element.props.height ?? height) - padding.height),
                ) : element.type === ElementType.Clickable ? { width, height } : { width: 0, height: 0 };
                return this.size = {
                    width: element.props.width ?? content.width + padding.width,
                    height: element.props.height ?? content.height + padding.height,
                };
            }
            case ElementType.Vertical:
            case ElementType.Horizontal: {
                const vertical = element.type === ElementType.Vertical;
                const padding = insets(element.props.padding);
                const w = Math.max(0, width - padding.width), h = Math.max(0, height - padding.height);
                let count = 0, along = 0, across = 0;
                for (const child of this.flow()) {
                    if (child.element.type === ElementType.Absolute) continue;
                    const size = child.measure(w, h);
                    if (count++) along += element.props.gap ?? 0;
                    along += vertical ? size.height : size.width;
                    across = Math.max(across, vertical ? size.width : size.height);
                }
                return this.size = {
                    width: padding.width + (vertical ? across : along),
                    height: padding.height + (vertical ? along : across),
                };
            }
        }
    }

    /** Recheck a dirty branch bottom-up and stop size propagation as soon as possible. */
    private remeasure(): boolean {
        if (this.pending) {
            for (const child of this.pending) {
                if (!child.remeasure()) continue;
                const element = this.element;
                if (element.type === ElementType.Screen) {
                    if (element.props.align) this.placementDirty = true;
                } else if (measuresChildren(element)) {
                    this.measureDirty = true;
                }
            }
        }
        if (this.element.type === ElementType.Fragment && !this.constraints) {
            // Stacks walk fragment descendants directly. Forward their changes
            // and release the pending set even though place() skips this node.
            this.pending = undefined;
            this.placementDirty = true;
            return true;
        }
        if (!this.measureDirty || !this.constraints) return false;
        const previous = this.size;
        this.measure(this.constraints.width, this.constraints.height);
        return previous.width !== this.size.width || previous.height !== this.size.height;
    }

    private overlay(region: Region, align?: JSX.IntrinsicElements["screen"]["align"]) {
        for (const child of this.children) {
            const size = child.measure(region.width + region.x - (region.originX ?? region.x),
                region.height + region.y - (region.originY ?? region.y));
            const type = child.element.type;
            if (!align || type === ElementType.Absolute || type === ElementType.Fragment || type === ElementType.Screen) {
                child.place(region);
            } else {
                const x = region.x + offset(region.width - size.width, align.horizontal);
                const y = region.y + offset(region.height - size.height, align.vertical);
                child.place(clip(region, x, y, size.width, size.height));
            }
        }
    }

    private place(region: Region) {
        const pending = this.pending;
        this.pending = undefined;
        if (!this.placementDirty && equalRegion(this.allocation, region)) {
            if (pending) for (const child of pending) {
                if (child.allocation) child.place(child.allocation);
            }
            return;
        }
        this.allocation = region;
        this.placementDirty = false;
        this.command = undefined;
        if (region.width <= 0 || region.height <= 0) return;
        const left = region.originX ?? region.x, top = region.originY ?? region.y;
        const element = this.container();
        switch (element.type) {
            case ElementType.Fragment:
                return this.overlay(region);
            case ElementType.Screen:
                return this.overlay({ ...region, z: element.props.z ?? region.z }, element.props.align);
            case ElementType.Absolute: {
                const { x = 0, y = 0, width, height } = element.props;
                return this.overlay(clip(region, left + x, top + y,
                    width ?? region.x + region.width - left - x,
                    height ?? region.y + region.height - top - y));
            }
            case ElementType.Clickable: {
                const bounds = clip(region, left, top, this.size.width, this.size.height);
                this.command = { kind: "clickable", region: bounds, target: this.id };
                const child = this.children[0];
                const scroll = element.props.scrollY;
                const limit = Math.max(0, (child?.size.height ?? 0) - bounds.height);
                const shift = Math.min(limit, Math.max(0, Math.floor(scroll ?? 0)));
                child?.place({ ...bounds, target: this.id, originY: shift ? top - shift : bounds.originY });
                return;
            }
            case ElementType.Vertical:
            case ElementType.Horizontal: {
                const vertical = element.type === ElementType.Vertical;
                const padding = insets(element.props.padding);
                const inner = inset(region, padding);
                const gap = element.props.gap ?? 0;
                let x = left + padding.left, y = top + padding.top;
                if (vertical) y += offset(region.height - this.size.height, element.props.align);
                else x += offset(region.width - this.size.width, element.props.align);
                for (const child of this.flow()) {
                    if (child.element.type === ElementType.Absolute) {
                        child.place(inner);
                        continue;
                    }
                    const { width, height } = child.size;
                    child.place(clip(inner, x, y, width, height));
                    if (vertical) y += height + gap;
                    else x += width + gap;
                }
                return;
            }
            case ElementType.Box: {
                const box = clip(region, left, top, this.size.width, this.size.height);
                const { border, background, padding } = element.props;
                this.command = { kind: "box", region: box, border: border?.type ?? "line",
                    foreground: border?.color, background: background?.color, height: this.size.height };
                const p = insets(padding, 1);
                this.children[0]?.place(clip(box, left + p.left, top + p.top,
                    this.size.width - p.width, this.size.height - p.height));
                return;
            }
            case ElementType.Text:
                const { children, ...style } = element.props;
                this.command = { kind: "text", region: clip(region, left, top, this.size.width, this.size.height),
                    lines: this.size.lines!, ...style };
        }
    }

    private collect(scene: Scene, disabled = false) {
        if (!this.allocation || this.allocation.width <= 0 || this.allocation.height <= 0) return;
        if (this.command) {
            scene.commands.push(this.command);
            if (this.element.type === ElementType.Clickable) {
                const props = this.element.props;
                disabled ||= !!props.disabled;
                // Keep hit cells opaque so a disabled button cannot click through to a lower layer.
                const handlers = disabled ? { disabled: true, modal: props.modal, onScrollLimit: props.onScrollLimit } : props;
                scene.targets.set(this.id, { id: this.id, region: this.command.region, handlers,
                    scrollRows: this.children[0]?.size.height });
            }
        }
        const type = this.container().type;
        const stack = type === ElementType.Vertical || type === ElementType.Horizontal;
        for (const child of stack ? this.flow() : this.children) child.collect(scene, disabled);
    }

    layout(width: number, height: number): Scene {
        this.remeasure();
        this.measure(width, height);
        this.place({ x: 0, y: 0, z: 0, width, height });
        const scene: Scene = { commands: [], targets: new Map() };
        this.collect(scene);
        return scene;
    }
}
