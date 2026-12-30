import { ElementType, type JSX, type Padding, type SizeProps, type TextStyle } from "./jsx-runtime";
import { LayoutText } from "./text-layout";
import type { Command } from "./drawer";
import type { Target } from "./mouse";
import type { SelectionScope } from "./selection";

export type Region = Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
    originX?: number;
    originY?: number;
    /** The unclipped allocation, used for alignment and percentages before painting. */
    fullWidth?: number;
    fullHeight?: number;
    target?: number;
}>;

type Kind = Exclude<ElementType, ElementType.Component | ElementType.Selectable>;
export type LayoutElement = {
    [K in Kind]: { type: K; props: K extends ElementType.Text
        ? TextStyle & { children: string; scope?: SelectionScope } : JSX.Node<K>["props"] }
}[Kind];
type Size = { width: number; height: number };
type Axis = keyof Size;
type Slot = { axis: Axis; cells: number; hug: boolean };
type Probe = Axis | "both";
type Dimensions = Pick<SizeProps, keyof SizeProps>;
type Measurement = Size & { lines?: readonly string[]; along?: number };
type Scene = { commands: Command[]; targets: Map<number, Target> };

function sameSize(a: Dimensions, b: Dimensions) {
    return a.width === b.width && a.height === b.height &&
        a.flexWidth === b.flexWidth && a.flexHeight === b.flexHeight &&
        a.expand?.width === b.expand?.width && a.expand?.height === b.expand?.height;
}

function probing(axis: Axis, intrinsic?: Probe) {
    return intrinsic === axis || intrinsic === "both";
}

function base(props: Dimensions, axis: Axis, available: number, intrinsic?: Probe) {
    const fixed = props[axis];
    if (fixed !== undefined) return Number.isFinite(fixed) ? Math.max(0, Math.floor(fixed)) : 0;
    const percent = axis === "width" ? props.flexWidth : props.flexHeight;
    if (percent === undefined || probing(axis, intrinsic)) return;
    return Number.isFinite(percent) ? Math.floor(available * Math.min(100, Math.max(0, percent)) / 100) : 0;
}

function extent(props: Dimensions, axis: Axis, available: number, slot?: Slot, intrinsic?: Probe) {
    if (slot?.axis === axis) return slot.cells;
    const size = base(props, axis, available, intrinsic);
    return !probing(axis, intrinsic) && props.expand?.[axis] ? Math.max(available, size ?? 0) : size;
}

function clip(parent: Region, x: number, y: number, width: number, height: number): Region {
    const left = Math.max(parent.x, x), top = Math.max(parent.y, y);
    return {
        x: left, y: top, z: parent.z, target: parent.target,
        width: Math.max(0, Math.min(parent.x + parent.width, x + width) - left),
        height: Math.max(0, Math.min(parent.y + parent.height, y + height) - top),
        originX: x < left ? x : undefined,
        originY: y < top ? y : undefined,
        fullWidth: width,
        fullHeight: height,
    };
}

function equalRegion(a: Region | undefined, b: Region) {
    return a === b || (a && a.x === b.x && a.y === b.y && a.z === b.z &&
        a.width === b.width && a.height === b.height && a.target === b.target &&
        a.fullWidth === b.fullWidth && a.fullHeight === b.fullHeight &&
        a.originX === b.originX && a.originY === b.originY);
}

function insets(padding: Padding = 0, border = 0) {
    const p = typeof padding === "number" ? { horizontal: padding, vertical: padding } : padding;
    const cells = (n = 0) => border + (Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0);
    const left = cells(p.left ?? p.horizontal);
    const top = cells(p.top ?? p.vertical);
    return { left, top, width: left + cells(p.right ?? p.horizontal), height: top + cells(p.bottom ?? p.vertical) };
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
    private constraints?: Size & { slot?: Slot };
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
                a.underline !== b.underline || a.inverse !== b.inverse || a.scope !== b.scope) this.invalidate(false);
            return;
        }
        // Joining or leaving an expansion group can change siblings even when
        // this node's own measured size happens to be unchanged.
        if ("expand" in element.props || "expand" in old.props) {
            const a = (old.props as Dimensions).expand, b = (element.props as Dimensions).expand;
            if (a?.width !== b?.width || a?.height !== b?.height) this.parent?.invalidate(true);
        }
        if (element.type === ElementType.Clickable && old.type === ElementType.Clickable &&
            sameSize(element.props, old.props) &&
            element.props.scrollY === old.props.scrollY) return;
        if (element.type === ElementType.Surface && old.type === ElementType.Surface) {
            const a = old.props, b = element.props;
            const measure = !sameSize(a, b) || a.measure !== b.measure;
            if (measure || a.paint !== b.paint || a.pixels !== b.pixels ||
                a.needsCellSize !== b.needsCellSize || a.onSize !== b.onSize) this.invalidate(measure);
            return;
        }
        if (element.type === ElementType.Box && old.type === ElementType.Box) {
            const a = old.props, b = element.props;
            const measure = !sameSize(a, b) || !samePadding(a.padding, b.padding);
            if (measure || a.border?.type !== b.border?.type || a.border?.color !== b.border?.color ||
                a.background?.color !== b.background?.color) this.invalidate(measure);
            return;
        }
        if ((element.type === ElementType.Vertical || element.type === ElementType.Horizontal) &&
            (old.type === ElementType.Vertical || old.type === ElementType.Horizontal)) {
            const a = old.props, b = element.props;
            const measure = !sameSize(a, b) || a.gap !== b.gap || !samePadding(a.padding, b.padding);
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

    private measure(width: number, height: number, slot?: Slot, intrinsic?: Probe): Measurement {
        // Probe a growing child's hug size without replacing its cached layout.
        // The other axis still expands, since it affects wrapping and aspect ratio.
        if (intrinsic) return this.compute(width, height, slot, intrinsic);
        if (!this.measureDirty && this.constraints?.width === width &&
            this.constraints.slot?.axis === slot?.axis && this.constraints.slot?.cells === slot?.cells &&
            (this.element.type === ElementType.Text || this.constraints.height === height)) return this.size;
        this.constraints = { width, height, slot };
        this.measureDirty = false;
        this.placementDirty = true;
        return this.size = this.compute(width, height, slot);
    }

    private compute(width: number, height: number, slot?: Slot, intrinsic?: Probe): Measurement {
        const element = this.container();
        switch (element.type) {
            case ElementType.Screen:
            case ElementType.Absolute:
            case ElementType.Fragment:
                // Overlays measure their children at placement, once the clip is known.
                return { width: 0, height: 0 };
            case ElementType.Text:
                return LayoutText(element.props.children, width);
        }
        const outerWidth = extent(element.props, "width", width, slot, intrinsic);
        const outerHeight = extent(element.props, "height", height, slot, intrinsic);
        if (element.type === ElementType.Surface) {
            return element.props.measure?.({ width, height }, outerWidth, outerHeight)
                ?? { width: outerWidth ?? 0, height: outerHeight ?? 0 };
        }
        const padding = element.type === ElementType.Clickable ? insets()
            : insets(element.props.padding, element.type === ElementType.Box ? 1 : 0);
        // A clipped pane still lays out its contents at its requested size.
        const w = Math.max(0, (outerWidth ?? width) - padding.width);
        const h = Math.max(0, (outerHeight ?? height) - padding.height);
        if (element.type === ElementType.Clickable || element.type === ElementType.Box) {
            const content = this.children[0]?.measure(w, h, undefined, intrinsic);
            const emptyTarget = element.type === ElementType.Clickable;
            return {
                width: outerWidth ?? (content?.width ?? (emptyTarget && !probing("width", intrinsic) ? w : 0)) + padding.width,
                height: outerHeight ?? (content?.height ?? (emptyTarget && !probing("height", intrinsic) ? h : 0)) + padding.height,
            };
        }

        const vertical = element.type === ElementType.Vertical;
        const axis = vertical ? "height" : "width", cross = vertical ? "width" : "height";
        const available = vertical ? h : w;
        let count = 0, along = 0, across = 0;
        let growing: { child: LayoutNode; basis: number; hug: boolean }[] | undefined;
        for (const child of this.flow()) {
            if (child.element.type === ElementType.Absolute) continue;
            if (count++) along += element.props.gap ?? 0;
            const props = child.element.props;
            if (!probing(axis, intrinsic) && "expand" in props && props.expand?.[axis]) {
                const requested = base(props, axis, available);
                const basis = requested ?? child.measure(w, h, undefined, intrinsic ? "both" : axis)[axis];
                (growing ??= []).push({ child, basis, hug: requested === undefined });
                along += basis;
            } else {
                const size = child.measure(w, h, undefined, intrinsic);
                along += size[axis];
                across = Math.max(across, size[cross]);
            }
        }
        if (growing) {
            const spare = Math.max(0, available - along);
            const share = Math.floor(spare / growing.length);
            let remainder = spare % growing.length;
            along += spare;
            for (const { child, basis, hug } of growing) {
                const cells = basis + share + (remainder-- > 0 ? 1 : 0);
                const size = child.measure(w, h, { axis, cells, hug }, intrinsic);
                across = Math.max(across, size[cross]);
            }
        }
        return {
            width: outerWidth ?? padding.width + (vertical ? across : along),
            height: outerHeight ?? padding.height + (vertical ? along : across),
            along,
        };
    }

    /** Recheck a dirty branch bottom-up and stop size propagation as soon as possible. */
    private remeasure(inHugSlot = false): boolean {
        if (this.pending) {
            // Inside a growing hug child, a fixed final allocation can mask a
            // change to the natural size used to share space among siblings.
            const checkBasis = inHugSlot || !!this.constraints?.slot?.hug;
            for (const child of this.pending) {
                if (!child.remeasure(checkBasis)) continue;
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
        // A stack must redistribute space using the new basis, even if the
        // child's final allocation will still be the same.
        if (this.constraints.slot) return true;
        const previous = this.size;
        this.measure(this.constraints.width, this.constraints.height);
        return inHugSlot || previous.width !== this.size.width || previous.height !== this.size.height;
    }

    private overlay(region: Region, align?: JSX.IntrinsicElements["screen"]["align"]) {
        const width = region.fullWidth ?? region.width, height = region.fullHeight ?? region.height;
        for (const child of this.children) {
            const size = child.measure(width, height);
            const type = child.element.type;
            if (!align || type === ElementType.Absolute || type === ElementType.Fragment || type === ElementType.Screen) {
                child.place(region);
            } else {
                const x = (region.originX ?? region.x) + offset(width - size.width, align.horizontal);
                const y = (region.originY ?? region.y) + offset(height - size.height, align.vertical);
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
                const { x = 0, y = 0, expand } = element.props;
                const w = region.fullWidth ?? region.width, h = region.fullHeight ?? region.height;
                const width = base(element.props, "width", w) ?? w - x;
                const height = base(element.props, "height", h) ?? h - y;
                return this.overlay(clip(region, left + x, top + y,
                    expand?.width ? Math.max(width, w - x) : width,
                    expand?.height ? Math.max(height, h - y) : height));
            }
            case ElementType.Clickable: {
                const bounds = clip(region, left, top, this.size.width, this.size.height);
                this.command = { kind: "clickable", region: bounds, target: this.id };
                const child = this.children[0];
                const scroll = element.props.scrollY;
                const limit = Math.max(0, (child?.size.height ?? 0) - bounds.height);
                const shift = Math.min(limit, Math.max(0, Math.floor(scroll ?? 0)));
                child?.place({ ...bounds, target: this.id, originY: shift ? top - shift : bounds.originY,
                    fullHeight: scroll === undefined ? this.size.height : Math.max(child.size.height, this.size.height) });
                return;
            }
            case ElementType.Vertical:
            case ElementType.Horizontal: {
                const vertical = element.type === ElementType.Vertical;
                const padding = insets(element.props.padding);
                const { width, height, flexWidth, flexHeight, expand } = element.props;
                const w = (width !== undefined || flexWidth !== undefined || expand?.width
                    ? this.size.width : region.fullWidth ?? region.width) - padding.width;
                const h = (height !== undefined || flexHeight !== undefined || expand?.height
                    ? this.size.height : region.fullHeight ?? region.height) - padding.height;
                const gap = element.props.gap ?? 0;
                let x = left + padding.left, y = top + padding.top;
                const inner = clip(region, x, y, w, h);
                if (vertical) y += offset(h - this.size.along!, element.props.align);
                else x += offset(w - this.size.along!, element.props.align);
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
                    foreground: border?.color, background: background?.color };
                const p = insets(padding, 1);
                this.children[0]?.place(clip(box, left + p.left, top + p.top,
                    this.size.width - p.width, this.size.height - p.height));
                return;
            }
            case ElementType.Text:
                const { children, ...style } = element.props;
                this.command = { kind: "text", region: clip(region, left, top, this.size.width, this.size.height),
                    lines: this.size.lines!, ...style };
                return;
            case ElementType.Surface:
                element.props.onSize?.(this.size.width, this.size.height);
                this.command = { kind: "surface", region: clip(region, left, top, this.size.width, this.size.height),
                    paint: element.props.paint, pixels: element.props.pixels, needsCellSize: element.props.needsCellSize };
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
