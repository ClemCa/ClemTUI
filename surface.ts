import { ElementType, type JSX, type SizeProps } from "./jsx-runtime";

type Size = { width: number; height: number };

/** Coordinates are local to the unclipped surface. Right and bottom are exclusive. */
export type Viewport = Size & { left: number; top: number; right: number; bottom: number; depth: number };
export type Put = (x: number, y: number, glyph: string, foreground?: string, background?: string, wide?: boolean) => void;
export type Paint = (view: Viewport, put: Put, grid?: PixelGrid) => void;
/** A clipped RGBA bitmap and a flag for each cell containing visible pixels. */
export type Bitmap = Size & { data: Uint8Array; visible: Uint8Array };
export type PixelGrid = {
    cellWidth: number;
    cellHeight: number;
    /** A size report alone doesn't imply support for native graphics. */
    blocksOnly?: boolean;
    reserveLastRow?: boolean;
};
export type PaintPixels = (view: Viewport, grid: PixelGrid) => Bitmap | undefined;
export type SurfaceProps = SizeProps & {
    measure?: (available: Size, width?: number, height?: number) => Size;
    /** Called only for a visible, placed leaf, never during measurement probes. */
    onSize?: (width: number, height: number) => void;
    /** A cell painter that preserves proportions can use the measured cell shape. */
    needsCellSize?: boolean;
    pixels?: PaintPixels;
    paint: Paint;
};

/** Private leaf for media components. Keep buffers and live resources inside closures. */
export function surface(props: SurfaceProps): JSX.Node<ElementType.Surface> {
    return { type: ElementType.Surface, key: undefined, props };
}
