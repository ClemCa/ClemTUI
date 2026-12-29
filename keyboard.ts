import type { Target } from "./mouse";

export type KeyEvent = {
    key: string;
    text?: string;
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
};

const names: Record<string, string> = {
    A: "ArrowUp", B: "ArrowDown", C: "ArrowRight", D: "ArrowLeft", H: "Home", F: "End",
    "1~": "Home", "7~": "Home", "3~": "Delete", "4~": "End", "8~": "End",
    "5~": "PageUp", "6~": "PageDown", Z: "Tab",
};
const controls: Record<string, string> = {
    "\r": "Enter", "\n": "Enter", "\t": "Tab", "\x7f": "Backspace", "\b": "Backspace",
};

/** Decode a shared stream in order, even when a paste or mouse report spans reads. */
export class Input {
    private pending = "";
    private escape?: ReturnType<typeof setTimeout>;
    private pasting = false;

    constructor(private key: (event: KeyEvent) => void, private mouse: (report: string) => void,
        private stop: () => void) {}

    dispose() { clearTimeout(this.escape); }

    feed(chunk: string) {
        this.dispose();
        this.pending += chunk;
        while (this.pending) {
            if (this.pasting) {
                const end = this.pending.indexOf("\x1b[201~");
                if (end < 0) return;
                const text = this.pending.slice(0, end);
                this.pending = this.pending.slice(end + 6);
                this.pasting = false;
                this.key({ key: "Paste", text });
                continue;
            }
            if (this.pending === "\x1b") {
                this.escape = setTimeout(() => {
                    this.pending = "";
                    this.key({ key: "Escape" });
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
                else if (args!.startsWith("<")) this.mouse(report);
                else {
                    const [code, modifier] = args!.split(";");
                    const key = names[final === "~" ? code + "~" : final!];
                    const bits = Number(modifier || 1) - 1;
                    if (key) this.key({ key, shift: final === "Z" || !!(bits & 1), alt: !!(bits & 2), ctrl: !!(bits & 4) });
                }
                continue;
            }
            const alt = this.pending[0] === "\x1b";
            const code = this.pending.codePointAt(alt ? 1 : 0)!;
            const char = String.fromCodePoint(code);
            this.pending = this.pending.slice(char.length + Number(alt));
            if (code === 3) { this.stop(); return; }
            if (controls[char]) this.key({ key: controls[char], alt });
            else if (code < 32) this.key({ key: String.fromCharCode(code + 96), ctrl: true, alt });
            else this.key({ key: char, text: alt ? undefined : char, alt });
        }
    }
}

export class Focus {
    private targets = new Map<number, Target>();
    private order: Target[] = [];
    private active?: Target;
    private modal?: Target;
    private restore?: number;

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
        const retained = this.order.find(item => item.id === (restore ?? this.active?.id));
        this.select(retained ?? this.order.find(item => item.handlers.autoFocus)
            ?? this.order[modal ? 0 : Math.min(previous, this.order.length - 1)]);
    }

    private select(next?: Target) {
        const previous = this.active;
        this.active = next;
        if (previous?.id === next?.id) return;
        previous?.handlers.onBlur?.();
        next?.handlers.onFocus?.();
    }

    press(target: Target) {
        for (let item: Target | undefined = target; item; item = this.targets.get(item.region.target ?? 0)) {
            if (this.order.includes(item)) { this.select(item); return; }
        }
    }

    key(event: KeyEvent) {
        if (event.key === "Tab" && this.order.length) {
            const index = this.active ? this.order.indexOf(this.active) : -1;
            this.select(this.order[(index + (event.shift ? -1 : 1) + this.order.length) % this.order.length]);
            return;
        }
        for (let item = this.active; item; item = this.targets.get(item.region.target ?? 0)) {
            if (item.handlers.onKey?.(event)) return;
        }
    }
}
