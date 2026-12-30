import type { Target } from "./mouse";

export type KeyEvent = {
    key: string;
    /** Auto-repeat, reported by the terminal or inferred for legacy navigation keys. */
    held: boolean;
    text?: string;
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
};

type Direction = "left" | "right" | "up" | "down";
type NavigationKey = Direction | "tab" | "shiftTab";
/** Omit a key for default behavior. Return false to hand it to the enclosing navigation system. */
export type Navigation = Partial<Record<NavigationKey, (event: KeyEvent) => boolean | void>>;

function navigationKey(event: Omit<KeyEvent, "held">): NavigationKey | undefined {
    if (event.ctrl || event.alt) return;
    if (event.key === "Tab") return event.shift ? "shiftTab" : "tab";
    if (event.shift) return;
    switch (event.key) {
        case "ArrowUp": return "up";
        case "ArrowDown": return "down";
        case "ArrowLeft": return "left";
        case "ArrowRight": return "right";
    }
}

const names: Record<string, string> = {
    A: "ArrowUp", B: "ArrowDown", C: "ArrowRight", D: "ArrowLeft", H: "Home", F: "End",
    "1~": "Home", "7~": "Home", "3~": "Delete", "4~": "End", "8~": "End",
    "2~": "Insert", "5~": "PageUp", "6~": "PageDown", Z: "Tab",
    P: "F1", Q: "F2", R: "F3", S: "F4",
    "11~": "F1", "12~": "F2", "13~": "F3", "14~": "F4", "15~": "F5", "17~": "F6",
    "18~": "F7", "19~": "F8", "20~": "F9", "21~": "F10", "23~": "F11", "24~": "F12",
};
const controls: Record<string, string> = {
    "\r": "Enter", "\n": "Enter", "\t": "Tab", "\x7f": "Backspace", "\b": "Backspace",
};

/** Decode a shared stream in order, even when a paste or mouse report spans reads. */
export class Input {
    private pending = "";
    private escape?: ReturnType<typeof setTimeout>;
    private pasting = false;
    private previous?: { key: NavigationKey; time: number };
    private reportsRepeats = false;

    constructor(private key: (event: KeyEvent) => void, private mouse: (report: string) => void,
        private stop: () => void, private captureCtrlC = () => false, private report?: (sequence: string) => boolean | void) {}

    dispose() { clearTimeout(this.escape); }

    feed(chunk: string, now = performance.now()) {
        this.dispose();
        const emit = (event: Omit<KeyEvent, "held">, held?: boolean) => {
            const key = navigationKey(event);
            // Legacy terminals send identical bytes for presses and repeats.
            held ??= !!key && !this.reportsRepeats && this.previous?.key === key && now - this.previous.time < 85;
            this.previous = key ? { key, time: now } : undefined;
            this.key({ ...event, held });
        };
        this.pending += chunk;
        while (this.pending) {
            if (this.pasting) {
                const end = this.pending.indexOf("\x1b[201~");
                if (end < 0) return;
                const text = this.pending.slice(0, end);
                this.pending = this.pending.slice(end + 6);
                this.pasting = false;
                emit({ key: "Paste", text });
                continue;
            }
            // A second ESC starts its own report. Leave it intact so its
            // mouse or keyboard payload never reaches a text field as input.
            if (this.pending.startsWith("\x1b\x1b")) {
                this.pending = this.pending.slice(1);
                emit({ key: "Escape" });
                continue;
            }
            if (this.pending === "\x1b") {
                this.escape = setTimeout(() => {
                    this.pending = "";
                    emit({ key: "Escape" });
                }, 35);
                return;
            }
            if (/^\x1b[[O]/.test(this.pending)) {
                const sequence = /^\x1b[[O]([0-?]*)([ -/]*)([@-~])/.exec(this.pending);
                if (!sequence && this.pending.length < 64 && !/[\x00-\x1f]/.test(this.pending.slice(2))) return;
                if (!sequence) { this.pending = this.pending.slice(2); continue; }
                const [report, args, , final] = sequence;
                this.pending = this.pending.slice(report.length);
                if (report === "\x1b[200~") this.pasting = true;
                else if (final === "c" || final === "t") this.report?.(report);
                // A cursor position reply shares its final byte with F3.
                else if (final === "R" && this.report?.(report)) continue;
                else if (args!.startsWith("<")) {
                    if (!(Number(args!.slice(1).split(";")[0]) & 32)) this.previous = undefined;
                    this.mouse(report);
                }
                else if (final === "u" && args!.startsWith("?")) {
                    this.reportsRepeats = !!(Number(args!.slice(1)) & 2);
                }
                else {
                    const [code, modifiers, associated] = args!.split(";");
                    const [modifier, type] = (modifiers ?? "").split(":");
                    if (type) this.reportsRepeats = true;
                    if (type === "3") continue; // release
                    const held = type ? type === "2" : undefined;
                    const bits = Number(modifier || 1) - 1;
                    const flags = { shift: final === "Z" || !!(bits & 1), alt: !!(bits & 2), ctrl: !!(bits & 4) };
                    if (final === "u") {
                        // The key code is unshifted. Kitty's associated text
                        // includes the actual punctuation, case or composed text.
                        if (associated && !flags.ctrl && !flags.alt) {
                            const points = associated.split(":").map(Number);
                            if (points.some(n => !Number.isInteger(n) || n < 32 || (n >= 127 && n < 160)
                                || (n >= 0xd800 && n <= 0xdfff) || n > 0x10ffff)) continue;
                            const text = points.map(n => String.fromCodePoint(n)).join("");
                            emit({ key: String.fromCodePoint(points[0]!), ...flags, text }, held);
                            continue;
                        }
                        const point = Number(code?.split(":")[0]);
                        if (!Number.isInteger(point) || point < 1 || point > 0x10ffff || (point >= 57344 && point <= 63743)) continue;
                        const char = String.fromCodePoint(point);
                        if (flags.ctrl && char === "c" && !this.captureCtrlC()) { this.stop(); return; }
                        const key = point === 27 ? "Escape" : controls[char] ?? char;
                        emit({ key, ...flags, text: key === char && !flags.ctrl && !flags.alt ? char : undefined }, held);
                    } else {
                        const key = names[final === "~" ? code + "~" : final!];
                        if (key) emit({ key, ...flags }, held);
                    }
                }
                continue;
            }
            const alt = this.pending[0] === "\x1b";
            const code = this.pending.codePointAt(alt ? 1 : 0)!;
            const char = String.fromCodePoint(code);
            this.pending = this.pending.slice(char.length + Number(alt));
            if (code === 3 && !this.captureCtrlC()) { this.stop(); return; }
            if (controls[char]) emit({ key: controls[char], alt });
            else if (code < 32) emit({ key: String.fromCharCode(code + 96), ctrl: true, alt });
            else emit({ key: char, text: alt ? undefined : char, alt });
        }
    }
}

export class Focus {
    private targets = new Map<number, Target>();
    private order: Target[] = [];
    private active?: Target;
    private pendingHover?: number;
    private anchor?: { vertical: boolean; cross: number };
    private modal?: Target;
    private restore?: number;

    get capturesCtrlC() { return !!this.active?.handlers.captureCtrlC; }

    present(cells: Map<number, number>, targets: Map<number, Target>) {
        const visible = new Set(cells.values());
        for (const id of visible) {
            const parent = targets.get(id)?.region.target;
            if (parent) visible.add(parent);
        }
        const previous = this.active ? this.order.indexOf(this.active) : 0;
        this.targets = targets;
        const modal = [...targets.values()].filter(item => item.handlers.modal && visible.has(item.id))
            .sort((a, b) => a.region.z - b.region.z).at(-1);
        if (modal && !this.modal) this.restore = this.active?.id;
        const restore = this.modal && !modal ? this.restore : undefined;
        this.modal = modal;
        this.order = [];
        for (const target of targets.values()) {
            const rows = target.scrollRows ?? 0;
            target.handlers.onScrollLimit?.(Math.max(0, rows - target.region.height), rows);
            if (!target.handlers.focusable || !visible.has(target.id)) continue;
            let ancestor: Target | undefined = target;
            while (modal && ancestor && ancestor !== modal) ancestor = targets.get(ancestor.region.target ?? 0);
            if (ancestor) this.order.push(target);
        }
        if (modal && !this.order.length) this.order.push(modal);
        if (this.pendingHover !== undefined && !this.order.some(item => item.id === this.pendingHover)) {
            this.pendingHover = undefined;
        }
        const retained = this.order.find(item => item.id === (restore ?? this.active?.id));
        this.select(retained ?? this.order.find(item => item.handlers.autoFocus)
            ?? this.order[modal ? 0 : Math.min(previous, this.order.length - 1)]);
    }

    private select(next?: Target, anchor?: { vertical: boolean; cross: number }) {
        const previous = this.active;
        this.active = next;
        if (previous?.id === next?.id) return;
        this.pendingHover = undefined;
        this.anchor = anchor;
        previous?.handlers.onBlur?.();
        next?.handlers.onFocus?.();
    }

    private owner(target: Target) {
        for (let item: Target | undefined = target; item; item = this.targets.get(item.region.target ?? 0)) {
            if (this.order.includes(item)) return item;
        }
    }

    hover(target: Target) {
        const owner = this.owner(target);
        if (!owner) return;
        // Let an editor handle typing, caret movement and search shortcuts first.
        if (this.active?.handlers.textInput) this.pendingHover = owner.id;
        else this.select(owner);
    }

    press(target: Target) {
        this.pendingHover = undefined;
        const owner = this.owner(target);
        if (owner) this.select(owner);
    }

    // Project both axes onto the same search. Retain the perpendicular
    // position so going back through a wide table returns to the same header.
    private spatial(direction: Direction) {
        if (!this.active) return;
        const vertical = direction === "up" || direction === "down";
        const forward = direction === "down" || direction === "right";
        const axis = vertical ? "y" : "x", size = vertical ? "height" : "width";
        const other = vertical ? "x" : "y", span = vertical ? "width" : "height";
        const from = this.active.region;
        // A composite control can nominate its current row or tab. Use its
        // center across the direction of travel, but leave from the group edge.
        const origin = this.targets.values().find(t =>
            t.region.target === this.active?.id && t.handlers.navigationOrigin)?.region ?? from;
        const cross = this.anchor?.vertical === vertical && origin[span] === from[span]
            ? this.anchor.cross : origin[other] + Math.floor(origin[span] / 2);
        let next: Target | undefined, rank = Infinity, edge = Infinity, distance = Infinity;
        for (const candidate of this.order) {
            const r = candidate.region;
            const after = r[axis] >= from[axis] + from[size];
            const before = r[axis] + r[size] <= from[axis];
            if (!after && !before) continue;
            // Left/Right stay on the same row. Up/Down can cross columns
            // when there is no aligned control in that direction.
            const wrap = forward ? !after : !before;
            const aligned = r[other] < origin[other] + origin[span] && r[other] + r[span] > origin[other];
            if (!vertical && !aligned) continue;
            const priority = (wrap ? 2 : 0) + (aligned ? 0 : 1);
            const near = forward ? r[axis] : -(r[axis] + r[size]);
            const offset = Math.max(0, r[other] - cross, cross - (r[other] + r[span] - 1));
            if (priority > rank || (priority === rank && (near > edge || (near === edge && offset >= distance)))) continue;
            next = candidate;
            rank = priority;
            edge = near;
            distance = offset;
        }
        if (next) this.select(next, { vertical, cross });
    }

    private dispatch(event: KeyEvent, key: NavigationKey | undefined) {
        for (let item = this.active; item; item = this.targets.get(item.region.target ?? 0)) {
            const handler = key && item.handlers.navigation?.[key];
            if (handler ? handler(event) !== false : item.handlers.onKey?.(event)) return true;
            if (item === this.modal) break;
        }
        return false;
    }

    key(event: KeyEvent) {
        const key = navigationKey(event);
        const hovered = this.pendingHover;
        this.pendingHover = undefined;
        if (this.dispatch(event, key)) return;
        if (hovered !== undefined && (key === "up" || key === "down" || event.key === "PageUp" || event.key === "PageDown" || event.key === "Enter")) {
            const next = this.order.find(item => item.id === hovered);
            if (next) {
                this.select(next);
                if (this.dispatch(event, key)) return;
            }
        }
        if (!key || !this.active) return;
        if (key === "tab" || key === "shiftTab") {
            const index = this.order.indexOf(this.active);
            this.select(this.order[(index + (key === "shiftTab" ? -1 : 1) + this.order.length) % this.order.length]);
        } else this.spatial(key);
    }
}
