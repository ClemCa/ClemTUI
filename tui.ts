import { ElementType, type JSX } from "clemtui/jsx-runtime";
import type { Signal, UnwrapSignal } from "./signal";
import { LayoutText } from "./text-layout";

type Page<T> = (props: T) => JSX.Element;

type Input<T> = T | Signal<T>;
type Fields<T> = {
    [K in keyof T]: Input<UnwrapSignal<T[K]>>;
};
type PageProps<T> = Fields<UnwrapSignal<T>> | Signal<UnwrapSignal<T>>;

type TUI = {
    run(callback: (error?: Error) => void): void;
};

export function CreateTUI<T extends object>(page: Page<T>, props: NoInfer<PageProps<T>>) : TUI {
    return {
        run: (callback) => {
            // TODO
        }
    };
}

type Region = {
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
}

type Size = {
    width: number;
    height: number;
}

type Screen = {
    width: number;
    height: number;
}

type Drawer = {
    drawBox(region: Region, borderType: "line" | "double" | "round" | "bold", borderColor?: string, backgroundColor?: string): void;
    drawText(region: Region, lines: readonly string[]): void;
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

function RenderRegion(region: Region, element: JSX.Element, screen: Screen, drawer: Drawer): void {
    switch(element.type) {
        case ElementType.Fragment:
            RenderChildren(region, element, screen, drawer);
            break;
        case ElementType.Screen:
            const newRegion: Region = {
                x: 0,
                y: 0,
                width: screen.width,
                height: screen.height,
                z: element.props.z ?? region.z
            };
            RenderChildren(newRegion, element, screen, drawer);
            break;
        case ElementType.Absolute: {
            const { x = 0, y = 0, width, height } = element.props;
            RenderChildren({
                x: region.x + x, y: region.y + y, z: region.z,
                width: Math.max(0, width ?? region.width - x),
                height: Math.max(0, height ?? region.height - y),
            }, element, screen, drawer);
            break;
        }
        case ElementType.Vertical:
            const verticalSize = MeasureRegion(region, element, screen);
            let yStart = region.y;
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
            RenderChildrenGap(region, region.x, yStart, element, screen, drawer);
            break;
        case ElementType.Horizontal:
            const horizontalSize = MeasureRegion(region, element, screen);
            let xStart = region.x;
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
            RenderChildrenGap(region, xStart, region.y, element, screen, drawer);
            break;
        case ElementType.Box:
            const boxSize = MeasureRegion(region, element, screen);
            drawer.drawBox({ x: region.x, y: region.y, width: Math.min(region.width, boxSize.width), height: Math.min(region.height, boxSize.height), z: region.z }, element.props.border?.type || "line", element.props.border?.color, element.props.background?.color);
            RenderChildren({ x: region.x + 1, y: region.y + 1, width: Math.max(0, Math.min(region.width, boxSize.width) - 2), height: Math.max(0, Math.min(region.height, boxSize.height) - 2), z: region.z }, element, screen, drawer);
            break;
        case ElementType.Text:
            const textSize = MeasureRegion(region, element, screen);
            drawer.drawText({ x: region.x, y: region.y, width: Math.min(region.width, textSize.width), height: Math.min(region.height, textSize.height), z: region.z }, textSize.lines);
            break;
    }
}

function RenderChildren(region: Region, element: JSX.Element, screen: Screen, drawer: Drawer): void {
    if (element.children) {
        if (Array.isArray(element.children)) {
            for (const child of element.children) {
                RenderRegion(region, child, screen, drawer);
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
    for (const child of Array.isArray(element.children) ? element.children : [element.children]) {
        if (child.type === ElementType.Absolute) {
            RenderRegion(region, child, screen, drawer);
            continue;
        }
        const { width, height } = MeasureRegion(region, child, screen);
        RenderRegion({ x, y, width, height, z: region.z }, child, screen, drawer);
        if (element.type === ElementType.Vertical) y += height + gap;
        else x += width + gap;
    }
}

function MeasureRegion(region: Region, element: JSX.Node<ElementType.Text>, screen: Screen): ReturnType<typeof LayoutText>;
function MeasureRegion(region: Region, element: JSX.Element, screen: Screen): Measurement;
function MeasureRegion(region: Region, element: JSX.Element, screen: Screen): Measurement {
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
            const vertical = MeasureChildren(region, element, screen);
            const gapV = (element.props.gap ?? 0) * Math.max(0, vertical.count - 1);
            return SaveMeasure(element, region.width, {
                width: vertical.maxWidth,
                height: vertical.sumHeight + gapV
            });
        case ElementType.Horizontal:
            const horizontal = MeasureChildren(region, element, screen);
            const gapH = (element.props.gap ?? 0) * Math.max(0, horizontal.count - 1);
            return SaveMeasure(element, region.width, {
                width: horizontal.sumWidth + gapH,
                height: horizontal.maxHeight
            });
        case ElementType.Box: {
            if (element.props.width !== undefined && element.props.height !== undefined) {
                return SaveMeasure(element, region.width, {
                    width: element.props.width,
                    height: element.props.height
                });
            }
            const innerWidth = Math.max(0, Math.min(region.width, element.props.width ?? region.width) - 2);
            const measuredSize = element.children
                ? MeasureRegion({ ...region, width: innerWidth }, element.children, screen)
                : { width: 0, height: 0 };
            if (element.props.width !== undefined) {
                return SaveMeasure(element, region.width, {
                    width: element.props.width,
                    height: measuredSize.height + 2
                });
            }
            if (element.props.height !== undefined) {
                return SaveMeasure(element, region.width, {
                    width: measuredSize.width + 2,
                    height: element.props.height
                });
            }
            return SaveMeasure(element, region.width, {
                width: measuredSize.width + 2,
                height: measuredSize.height + 2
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
