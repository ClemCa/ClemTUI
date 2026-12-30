import type { Region } from "./layout";
import { Focus, type KeyEvent, type Navigation } from "./keyboard";

export type PointerEvent = { x: number; y: number; localX: number; localY: number };
export type ClickEvent = PointerEvent & {
    duration: number; // ms
};
export type ClickHandlers = {
    disabled?: boolean;
    focusable?: boolean;
    focusOnHover?: boolean;
    navigationOrigin?: boolean;
    textInput?: boolean;
    captureCtrlC?: boolean;
    modal?: boolean;
    autoFocus?: boolean;
    navigation?: Navigation;
    onFocus?: () => void;
    onBlur?: () => void;
    onKey?: (event: KeyEvent) => boolean | void;
    onWheel?: (delta: number, event: PointerEvent) => void;
    onScrollLimit?: (limit: number, rows: number) => void;
    onHoverEnter?: (event: PointerEvent) => void;
    onHover?: (event: PointerEvent) => void;
    onHoverLeave?: (event: PointerEvent) => void;
    onPointerMove?: (event: PointerEvent) => void;
    onPress?: (event: PointerEvent) => void;
    onRelease?: (event: PointerEvent) => void;
    onClick?: (event: ClickEvent) => void;
};
export type Target = { id: number; region: Region; handlers: ClickHandlers; scrollRows?: number };

function coordinates({ region }: Target, x: number, y: number): PointerEvent {
    return { x, y, localX: x - (region.originX ?? region.x), localY: y - (region.originY ?? region.y) };
}

export class Mouse {
    readonly focus = new Focus();
    private pending = "";
    private pressed?: { id: number; start: number };
    private cells = new Map<number, number>();
    private targets = new Map<number, Target>();
    private width = 0;
    private hovered?: Target;
    private pointer?: { x: number; y: number };

    get position(): Readonly<{ x: number; y: number }> | undefined {
        return this.pointer;
    }

    private move(x: number, y: number, motion = false) {
        const id = x >= 0 && x < this.width && y >= 0 ? this.cells.get(y * this.width + x) : undefined;
        const hit = id === undefined ? undefined : this.targets.get(id);
        const target = hit?.handlers.disabled ? undefined : hit;
        const previous = this.hovered;
        const changed = previous?.id !== target?.id;
        const moved = this.pointer?.x !== x || this.pointer.y !== y;
        this.pointer = { x, y };
        this.hovered = target;
        if (changed && previous) previous.handlers.onHoverLeave?.(coordinates(previous, x, y));
        if (target && (changed || moved)) {
            const event = coordinates(target, x, y);
            if (changed) target.handlers.onHoverEnter?.(event);
            target.handlers.onHover?.(event);
            if (motion && moved) {
                if (target.handlers.focusOnHover) this.focus.hover(target);
                target.handlers.onPointerMove?.(event);
            }
        }
        // A disabled row can still be inside a scrollable viewport.
        return hit;
    }

    present(cells: Map<number, number>, width: number, targets: Map<number, Target>) {
        this.cells = cells;
        this.targets = targets;
        this.width = width;
        this.focus.present(cells, targets);
        if (this.pressed && (targets.get(this.pressed.id)?.handlers.disabled ||
            !cells.values().some(id => id === this.pressed?.id))) {
            this.pressed = undefined;
        }
        if (this.pointer) this.move(this.pointer.x, this.pointer.y);
        if (!cells.size) {
            this.pending = "";
            this.pointer = undefined;
        }
    }

    feed(chunk: string, now = performance.now()) {
        const input = this.pending + chunk;
        this.pending = "";
        for (const match of input.matchAll(/\x1b\[<(\d{1,3});(\d{1,6});(\d{1,6})([Mm])/g)) {
            const x = Number(match[2]) - 1, y = Number(match[3]) - 1;
            const button = Number(match[1]) & ~28;
            const target = this.move(x, y, (button & 32) !== 0);
            if (button === 64 || button === 65) {
                for (let item = target; item; item = this.targets.get(item.region.target ?? 0)) {
                    if (item.handlers.onWheel) {
                        item.handlers.onWheel(button === 64 ? -1 : 1, coordinates(item, x, y));
                        break;
                    }
                }
            }
            if (button !== 0) continue;
            const press = match[4] === "M";
            const previous = this.pressed;
            this.pressed = press && target && !target.handlers.disabled ? { id: target.id, start: now } : undefined;
            if (!target || target.handlers.disabled) continue;
            const { handlers } = target;
            const event = coordinates(target, x, y);
            if (press) {
                this.focus.press(target);
                handlers.onPress?.(event);
            }
            else {
                handlers.onRelease?.(event);
                if (previous?.id === target.id) handlers.onClick?.({ ...event, duration: now - previous.start });
            }
        }
        const tail = input.slice(-20).match(/\x1b(?:\[(?:<[\d;]*)?)?$/);
        this.pending = tail?.[0] ?? "";
    }
}
