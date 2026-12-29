import { ElementType, type JSX, type Padding } from "clemtui/jsx-runtime";
import { observeSignals, pageSignals, type Signal, type UnwrapSignal } from "./signal";
import { Drawer } from "./drawer";
import { Terminal } from "./terminal";
import { Mouse, type Target } from "./mouse";
import { LayoutText } from "./text-layout";

type Page<T> = (props: T) => JSX.Element;

type Input<T> = T | Signal<T>;
type Fields<T> = {
    [K in keyof T]: Input<UnwrapSignal<T[K]>>;
};
type PageProps<T> = Fields<UnwrapSignal<T>> | Signal<UnwrapSignal<T>>;

export type TUI = {
    readonly mousePosition: Mouse["position"];
    run(onError?: (error: Error) => void): void;
    stop(): void;
};

export function CreateTUI<T extends object>(page: Page<T>, props: NoInfer<PageProps<T>>) : TUI {
    let active: { stop(): void; mouse: Mouse } | undefined;
    return {
        get mousePosition() { return active?.mouse.position; },
        run(onError) {
            if (active) return;
            let queued = false;
            const observer = observeSignals(invalidate);
            const terminal = new Terminal();
            const mouse = new Mouse();
            const session = {
                mouse,
                stop() {
                    if (active !== session) return;
                    active = undefined;
                    process.stdout.off("resize", invalidate);
                    observer.clear();
                    terminal.close();
                },
            };
            active = session;
            const inputs = pageSignals(props);

            function invalidate() {
                if (queued || active !== session) return;
                queued = true;
                queueMicrotask(() => {
                    queued = false;
                    if (active === session) render();
                });
            }

            function render() {
                try {
                    const screen = terminal.size();
                    const drawer = new Drawer(screen.width, screen.height);
                    observer.render(() => {
                        CleanMeasureCache();
                        // Page annotations are erased; always supply deep signal handles.
                        const root = page(inputs as T);
                        if (active !== session) return;
                        RenderRegion({ ...screen, x: 0, y: 0, z: 0 }, root, screen, drawer);
                    });
                    if (active !== session) return;
                    terminal.present(drawer.finish(terminal.depth), screen.width);
                    terminal.enableMouse(drawer.hits.size > 0);
                    mouse.present(drawer.hits, screen.width);
                } catch (cause) {
                    session.stop();
                    if (!onError) throw cause;
                    onError(cause instanceof Error ? cause : new Error(String(cause)));
                } finally {
                    if (active !== session) observer.clear();
                }
            }

            try {
                terminal.open(session.stop, chunk => {
                    try { mouse.feed(chunk); }
                    catch (cause) {
                        session.stop();
                        if (!onError) throw cause;
                        onError(cause instanceof Error ? cause : new Error(String(cause)));
                    }
                });
                process.stdout.on("resize", invalidate);
            } catch (cause) {
                session.stop();
                if (!onError) throw cause;
                onError(cause instanceof Error ? cause : new Error(String(cause)));
                return;
            }
            render();
        },
        stop() { active?.stop(); },
    };
}

export type Region = {
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
    originX?: number;
    originY?: number;
    path?: string;
    target?: Target;
}

function clipRegion(parent: Region, x: number, y: number, width: number, height: number): Region {
    const left = Math.max(parent.x, x);
    const top = Math.max(parent.y, y);
    return {
        x: left, y: top, z: parent.z,
        path: parent.path, target: parent.target,
        width: Math.max(0, Math.min(parent.x + parent.width, x + width) - left),
        height: Math.max(0, Math.min(parent.y + parent.height, y + height) - top),
        originX: x < left ? x : undefined,
        originY: y < top ? y : undefined,
    };
}

function insets(padding: Padding = 0, border = 0) {
    const p = typeof padding === "number" ? { horizontal: padding, vertical: padding } : padding;
    const cells = (n = 0) => border + (Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0);
    const left = cells(p.left ?? p.horizontal);
    const top = cells(p.top ?? p.vertical);
    return { left, top, width: left + cells(p.right ?? p.horizontal), height: top + cells(p.bottom ?? p.vertical) };
}

function insetRegion(region: Region, inset: ReturnType<typeof insets>) {
    const x = region.originX ?? region.x, y = region.originY ?? region.y;
    return clipRegion(region, x + inset.left, y + inset.top,
        region.x + region.width - x - inset.width, region.y + region.height - y - inset.height);
}

type Size = {
    width: number;
    height: number;
}

type Screen = {
    width: number;
    height: number;
}

type Measurement = Size & { lines?: readonly string[] };
let MeasureCache = new WeakMap<JSX.Element, { columns: number; size: Measurement }>();

function SaveMeasure(element: JSX.Element, columns: number, size: Measurement): Measurement {
    MeasureCache.set(element, { columns, size });
    return size;
}

function CleanMeasureCache(): void { //! To be called before rendering frame
    MeasureCache = new WeakMap();
}

function RenderRegion(region: Region, element: JSX.Element, screen: Screen, drawer: Drawer, index = 0): void {
    if (region.width <= 0 || region.height <= 0) return;
    // Keep press identity across rebuilds even when callbacks are recreated.
    region = { ...region, path: `${region.path ?? ""}/${element.type}:${JSON.stringify(element.key ?? index)}` };
    const left = region.originX ?? region.x;
    const top = region.originY ?? region.y;
    switch(element.type) {
        case ElementType.Fragment:
            RenderChildren(region, element, screen, drawer);
            break;
        case ElementType.Screen:
            const newRegion: Region = {
                ...region,
                z: element.props.z ?? region.z
            };
            RenderScreen(newRegion, element, screen, drawer);
            break;
        case ElementType.Absolute: {
            const { x = 0, y = 0, width, height } = element.props;
            RenderChildren(clipRegion(region, left + x, top + y,
                width ?? region.x + region.width - left - x,
                height ?? region.y + region.height - top - y), element, screen, drawer);
            break;
        }
        case ElementType.Clickable: {
            const size = MeasureRegion(region, element, screen);
            const bounds = clipRegion(region, left, top, size.width, size.height);
            const target = drawer.clickable(bounds, element.props);
            RenderChildren({ ...bounds, target }, element, screen, drawer);
            break;
        }
        case ElementType.Vertical: {
            const padding = insets(element.props.padding);
            const verticalSize = MeasureRegion(region, element, screen);
            let yStart = top + padding.top;
            switch(element.props.align) {
                case "top":
                    break;
                case "middle":
                    yStart += Math.floor((region.height - verticalSize.height) / 2);
                    break;
                case "bottom":
                    yStart += (region.height - verticalSize.height);
                    break;
            }
            RenderChildrenGap(insetRegion(region, padding), left + padding.left, yStart, element, screen, drawer);
            break;
        }
        case ElementType.Horizontal: {
            const padding = insets(element.props.padding);
            const horizontalSize = MeasureRegion(region, element, screen);
            let xStart = left + padding.left;
            switch(element.props.align) {
                case "left":
                    break;
                case "center":
                    xStart += Math.floor((region.width - horizontalSize.width) / 2);
                    break;
                case "right":
                    xStart += (region.width - horizontalSize.width);
                    break;
            }
            RenderChildrenGap(insetRegion(region, padding), xStart, top + padding.top, element, screen, drawer);
            break;
        }
        case ElementType.Box:
            const boxSize = MeasureRegion(region, element, screen);
            const box = clipRegion(region, left, top, boxSize.width, boxSize.height);
            drawer.drawBox(box, element.props.border?.type || "line", element.props.border?.color, element.props.background?.color);
            const inner = insetRegion(box, insets(element.props.padding, 1));
            RenderChildren(inner, element, screen, drawer);
            break;
        case ElementType.Text:
            const textSize = region.originX === undefined
                ? MeasureRegion(region, element, screen)
                : LayoutText(element.props.children, region.width + region.x - left);
            drawer.drawText(clipRegion(region, left, top, textSize.width, textSize.height), textSize.lines);
            break;
    }
}

function RenderScreen(region: Region, element: JSX.Node<ElementType.Screen>, screen: Screen, drawer: Drawer): void {
    const { align } = element.props;
    if (!align) return RenderChildren(region, element, screen, drawer);
    const children = element.children ?? [];
    for (const [index, child] of (Array.isArray(children) ? children : [children]).entries()) {
        if (child.type === ElementType.Fragment || child.type === ElementType.Absolute || child.type === ElementType.Screen) {
            RenderRegion(region, child, screen, drawer, index);
            continue;
        }
        const size = MeasureRegion(region, child, screen);
        const dx = region.width - size.width;
        const dy = region.height - size.height;
        const x = align.horizontal === "center" ? Math.floor(dx / 2) : align.horizontal === "right" ? dx : 0;
        const y = align.vertical === "middle" ? Math.floor(dy / 2) : align.vertical === "bottom" ? dy : 0;
        RenderRegion(clipRegion(region, region.x + x, region.y + y, size.width, size.height), child, screen, drawer, index);
    }
}

function RenderChildren(region: Region, element: JSX.Element, screen: Screen, drawer: Drawer): void {
    if (element.children) {
        if (Array.isArray(element.children)) {
            for (const [index, child] of element.children.entries()) {
                RenderRegion(region, child, screen, drawer, index);
            }
        } else {
            RenderRegion(region, element.children, screen, drawer);
        }
    }
    return;
}

function RenderChildrenGap(region: Region, x: number, y: number, element: JSX.Node<ElementType.Vertical | ElementType.Horizontal>, screen: Screen, drawer: Drawer): void {
    if (!element.children) return;
    const gap = element.props.gap ?? 0;
    for (const [index, child] of (Array.isArray(element.children) ? element.children : [element.children]).entries()) {
        if (child.type === ElementType.Absolute) {
            RenderRegion(region, child, screen, drawer, index);
            continue;
        }
        const { width, height } = MeasureRegion(region, child, screen);
        RenderRegion(clipRegion(region, x, y, width, height), child, screen, drawer, index);
        if (element.type === ElementType.Vertical) y += height + gap;
        else x += width + gap;
    }
}

function MeasureRegion(region: Region, element: JSX.Node<ElementType.Text>, screen: Screen): ReturnType<typeof LayoutText>;
function MeasureRegion(region: Region, element: JSX.Element, screen: Screen): Measurement;
function MeasureRegion(region: Region, element: JSX.Element, screen: Screen): Measurement {
    if (element.type === ElementType.Clickable) {
        const { width, height } = element.props;
        const available = { ...region, width: Math.min(region.width, width ?? region.width) };
        const content = element.children ? MeasureRegion(available, element.children, screen) : region;
        return { width: width ?? content.width, height: height ?? content.height };
    }
    const cached = MeasureCache.get(element);
    if (cached?.columns === region.width) {
        return cached.size;
    }
    switch(element.type) {
        case ElementType.Fragment: //! UNSUPPORTED
            throw new Error("Fragments cannot be inside an automatically sized region.")
        case ElementType.Absolute:
        case ElementType.Screen:
            return SaveMeasure(element, region.width, {
                width: 0,
                height: 0
            });
        case ElementType.Vertical:
        case ElementType.Horizontal: {
            const padding = insets(element.props.padding);
            const children = MeasureChildren(insetRegion(region, padding), element, screen);
            const gaps = (element.props.gap ?? 0) * Math.max(0, children.count - 1);
            const vertical = element.type === ElementType.Vertical;
            return SaveMeasure(element, region.width, {
                width: padding.width + (vertical ? children.maxWidth : children.sumWidth + gaps),
                height: padding.height + (vertical ? children.sumHeight + gaps : children.maxHeight)
            });
        }
        case ElementType.Box: {
            if (element.props.width !== undefined && element.props.height !== undefined) {
                return SaveMeasure(element, region.width, {
                    width: element.props.width,
                    height: element.props.height
                });
            }
            const padding = insets(element.props.padding, 1);
            const available = {
                ...region,
                width: Math.min(region.width, element.props.width ?? region.width),
                height: Math.min(region.height, element.props.height ?? region.height),
            };
            const measuredSize = element.children
                ? MeasureRegion(insetRegion(available, padding), element.children, screen)
                : { width: 0, height: 0 };
            return SaveMeasure(element, region.width, {
                width: element.props.width ?? measuredSize.width + padding.width,
                height: element.props.height ?? measuredSize.height + padding.height
            });
        }
        case ElementType.Text:
            return SaveMeasure(element, region.width, LayoutText(element.props.children, region.width));
    }
}

function MeasureChildren(region: Region, element: JSX.Element, screen: Screen) {
    let count = 0;
    let sumWidth = 0;
    let sumHeight = 0;
    let maxWidth = 0;
    let maxHeight = 0;
    const children = element.children ?? [];
    for (const child of Array.isArray(children) ? children : [children]) {
        if (child.type === ElementType.Absolute) continue;
        count++;
        const size = MeasureRegion(region, child, screen);
        sumWidth += size.width;
        sumHeight += size.height;
        maxWidth = Math.max(maxWidth, size.width);
        maxHeight = Math.max(maxHeight, size.height);
    }
    return { count, sumWidth, sumHeight, maxWidth, maxHeight };
}
