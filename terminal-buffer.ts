import type { IBufferCell, ITerminalAddon, Terminal as Emulator } from "@xterm/headless";
import type { KeyEvent } from "./keyboard";
import type { PointerEvent } from "./mouse";
import { rgb } from "./spans";
import type { Put, Viewport } from "./surface";

const arrows: Record<string, string> = {
    ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F",
    F1: "P", F2: "Q", F3: "R", F4: "S",
};
const edits: Record<string, number> = {
    Insert: 2, Delete: 3, PageUp: 5, PageDown: 6,
    F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
};
const keys: Record<string, string> = { Enter: "\r", Escape: "\x1b", Tab: "\t", Backspace: "\x7f" };

function encode(event: KeyEvent, modes: Emulator["modes"]) {
    const { key, ctrl, alt, shift, text } = event;
    if (key === "Tab" && shift) return; // Leave the pane.
    if (key === "Paste") {
        const paste = (text ?? "").replace(/\r?\n/g, "\r");
        return modes.bracketedPasteMode ? `\x1b[200~${paste}\x1b[201~` : paste;
    }
    const mod = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
    if (arrows[key]) {
        const ss3 = modes.applicationCursorKeysMode || key.startsWith("F");
        return (mod > 1 ? `\x1b[1;${mod}` : ss3 ? "\x1bO" : "\x1b[") + arrows[key];
    }
    if (edits[key]) return `\x1b[${edits[key]}${mod > 1 ? `;${mod}` : ""}~`;
    const literal = keys[key] ?? text ?? (key.length === 1 ? key : "");
    if (!literal) return;
    return (alt ? "\x1b" : "") + (ctrl && key.length === 1 ? String.fromCharCode(key.charCodeAt(0) & 31) : literal);
}

function ink(cell: IBufferCell, bg: boolean, depth: number) {
    if (bg ? cell.isBgDefault() : cell.isFgDefault()) return "";
    const n = bg ? cell.getBgColor() : cell.getFgColor();
    if (bg ? cell.isBgRGB() : cell.isFgRGB()) return rgb(n, bg, depth);
    if (n < 16) return String((bg ? 40 : 30) + (n < 8 ? n : n - 8 + 60));
    if (depth >= 8) return `${bg ? 48 : 38};5;${n}`;
    // Reduce indexed colors to the same basic palette as other ClemTUI content.
    if (n >= 232) return rgb((8 + (n - 232) * 10) * 0x010101, bg, depth);
    const level = (i: number) => i ? 55 + i * 40 : 0;
    const cube = n - 16;
    return rgb(level(Math.floor(cube / 36)) << 16 | level(Math.floor(cube / 6) % 6) << 8 | level(cube % 6), bg, depth);
}

/** Interpret child escape sequences here. Only printable cells and local styles go to the host. */
export class TerminalBuffer {
    readonly vt: Emulator;
    private cursor = true;
    private sgrMouse = false;
    private pressed = false;

    constructor(cols: number, rows: number, private send: (bytes: string | Uint8Array) => void, redraw: () => void) {
        // Avoid loading an emulator for every JSX import.
        const { Terminal } = require("@xterm/headless") as typeof import("@xterm/headless");
        // The addon ships browser-only typings; use the headless addon interface.
        const { UnicodeGraphemesAddon }: { UnicodeGraphemesAddon: new () => ITerminalAddon } =
            require("@xterm/addon-unicode-graphemes");
        const vt = this.vt = new Terminal({ cols, rows, allowProposedApi: true });
        vt.loadAddon(new UnicodeGraphemesAddon());
        vt.onData(send); // Cursor position and other device replies belong to the child.
        vt.onWriteParsed(redraw);
        vt.onScroll(redraw);
        for (const final of ["h", "l"]) {
            vt.parser.registerCsiHandler({ prefix: "?", final }, params => {
                if (params.includes(25)) this.cursor = final === "h";
                if (params.includes(1006)) this.sgrMouse = final === "h";
                return false; // Also let xterm update its own modes.
            });
        }
    }

    key(event: KeyEvent) {
        const bytes = encode(event, this.vt.modes);
        if (bytes === undefined) return false;
        this.vt.scrollToBottom();
        this.send(bytes);
        return true;
    }

    focus(active: boolean) {
        if (this.vt.modes.sendFocusMode) this.send(active ? "\x1b[I" : "\x1b[O");
    }

    pointer({ localX, localY }: PointerEvent, action: "press" | "release" | "move" | "up" | "down") {
        const mode = this.vt.modes.mouseTrackingMode;
        const wheel = action === "up" || action === "down";
        if (mode === "none") {
            if (wheel) this.vt.scrollLines(action === "up" ? -3 : 3);
            return;
        }
        if (mode === "x10" && action !== "press") return;
        if (action === "move" && mode !== "any" && !(mode === "drag" && this.pressed)) return;
        if (action === "press" || action === "release") this.pressed = action === "press";
        const code = wheel ? action === "up" ? 64 : 65 : action === "move" ? this.pressed ? 32 : 35 : 0;
        const release = action === "release";
        if (this.sgrMouse) this.send(`\x1b[<${code};${localX + 1};${localY + 1}${release ? "m" : "M"}`);
        else if (localX < 223 && localY < 223) {
            this.send(Uint8Array.of(27, 91, 77, 32 + (release ? 3 : code), 33 + localX, 33 + localY));
        }
    }

    paint(view: Viewport, put: Put, focused: boolean) {
        const { depth } = view;
        const buffer = this.vt.buffer.active;
        const cursorY = focused && this.cursor ? buffer.baseY + buffer.cursorY : -1;
        const cursorX = Math.min(buffer.cursorX, this.vt.cols - 1);
        const cell = buffer.getNullCell();
        for (let y = view.top; y < view.bottom; y++) {
            const index = buffer.viewportY + y;
            const line = buffer.getLine(index);
            if (!line) continue;
            for (let x = view.left; x < view.right; x++) {
                if (!line.getCell(x, cell) || !cell.getWidth()) continue;
                const wide = cell.getWidth() === 2;
                const cursor = index === cursorY && (x === cursorX || (wide && x + 1 === cursorX));
                let glyph = cell.isInvisible() ? "" : cell.getChars();
                if (!glyph || /[\x00-\x1f\x7f-\x9f]/.test(glyph) || Bun.stringWidth(glyph) !== cell.getWidth()) {
                    glyph = wide ? "　" : " ";
                }
                let foreground = "", background = "";
                if (depth > 1 && (cursor || !cell.isAttributeDefault())) {
                    foreground = [cell.isBold() && 1, cell.isDim() && 2, cell.isItalic() && 3,
                        cell.isUnderline() && 4, (!!cell.isInverse() !== cursor) && 7, cell.isStrikethrough() && 9,
                        ink(cell, false, depth)].filter(Boolean).join(";");
                    background = ink(cell, true, depth);
                } else if (cursor && glyph === " " && process.stdout.isTTY) glyph = "│";
                put(x, y, glyph, foreground, background, wide);
            }
        }
    }
}
