import type { Frame, Row } from "./drawer";
import { StringDecoder } from "node:string_decoder";

const enter = "\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[0m";
const leave = "\x1b[?2004l\x1b[0m\x1b[?25h\x1b[?1049l";
let owner: Terminal | undefined;

function move(y: number, x: number) {
    return `\x1b[${y ? y + 1 : ""}${x ? `;${x + 1}` : ""}H`;
}

function style(from: string, to: string) {
    if (from === to) return "";
    if (!to) return "\x1b[m";
    return `\x1b[${from ? "0;" : ""}${to}m`;
}

function write(row: Row, start: number, end: number, current: string) {
    let output = "";
    for (let x = start; x < end; x++) {
        const cell = row[x]!;
        if (cell.style !== current) {
            output += style(current, cell.style);
            current = cell.style;
        }
        output += cell.glyph;
    }
    return output;
}

function shorter(a: string, b: string) {
    return Buffer.byteLength(a) <= Buffer.byteLength(b) ? a : b;
}

/** Both choices end at the same column and style, so each gap can be optimized independently. */
function bridge(row: Row, y: number, cursor: number, x: number, from: string, to: string) {
    const first = cursor < 0;
    const start = first ? 0 : cursor;
    const gap = x - start;
    if (!first && gap === 1 && row[start]!.style === from && row[start]!.glyph.length === 1) {
        // A single BMP character costs at most the three bytes of CSI C.
        return row[start]!.glyph + style(from, to);
    }
    const jump = first ? move(y, x) : gap ? `\x1b[${gap === 1 ? "" : gap}C` : "";
    const skip = jump + style(from, to);
    if (!gap || gap >= skip.length) return skip;
    // Including the prefix here also considers a full row rewrite.
    const join = (first ? move(y, 0) : "") + write(row, start, x, from) + style(row[x - 1]!.style, to);
    return shorter(skip, join);
}

function encode(row: Row, y: number, runs: number[], eraseAt?: number) {
    let output = "", current = "", cursor = -1;
    for (let i = 0; i < runs.length; i += 2) {
        const start = runs[i]!, end = Math.min(runs[i + 1]!, eraseAt ?? row.length);
        if (start >= end) break;
        const next = row[start]!.style;
        output += bridge(row, y, cursor, start, current, next) + write(row, start, end, next);
        current = row[end - 1]!.style;
        cursor = end;
    }
    return output + (eraseAt === undefined ? style(current, "")
        : bridge(row, y, cursor, eraseAt, current, "") + "\x1b[K");
}

export function frameDiff(frame: Frame): string {
    let output = frame.reset ? "\x1b[2J" : "";
    for (const { y, runs } of frame.changes) {
        const row = frame.rows[y]!;
        const normal = encode(row, y, runs);
        const last = runs[runs.length - 1]!;
        if (row[last - 1]!.glyph === " " && !row[last - 1]!.style) {
            let tail = row.length;
            while (tail && row[tail - 1]!.glyph === " " && !row[tail - 1]!.style) tail--;
            output += tail < last ? shorter(normal, encode(row, y, runs, tail)) : normal;
        } else output += normal;
    }
    return output;
}

export class Terminal {
    readonly interactive = !!process.stdout.isTTY && process.env.TERM !== "dumb";
    private restoreInput?: () => void;
    private mouseEnabled = false;
    private stop?: () => void;
    readonly depth = !this.interactive || process.env.NO_COLOR ? 1
        : process.stdout.getColorDepth?.() ?? 4;

    size() {
        return { width: process.stdout.columns || 80, height: process.stdout.rows || 24 };
    }

    enableMouse(enabled: boolean) {
        if (!this.restoreInput || this.mouseEnabled === enabled) return;
        this.mouseEnabled = enabled;
        process.stdout.write(enabled ? "\x1b[?1003h\x1b[?1006h" : "\x1b[?1006l\x1b[?1003l");
    }

    open(stop: () => void, receive: (chunk: string) => void) {
        if (!this.interactive) return;
        if (owner) throw new Error("Another ClemTUI app is using this terminal");
        owner = this;
        this.stop = stop;
        process.once("exit", stop);
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        const input = process.stdin;
        if (input.isTTY && input.setRawMode) {
            const raw = !!input.isRaw;
            const flowing = input.readableFlowing;
            const decoder = new StringDecoder("utf8");
            const onData = (chunk: Buffer | string) => receive(typeof chunk === "string" ? chunk : decoder.write(chunk));
            this.restoreInput = () => {
                input.off("data", onData);
                input.setRawMode(raw);
                if (!flowing && !input.listenerCount("data")) input.pause();
            };
            input.setRawMode(true);
            input.on("data", onData);
            input.resume();
        }
        // Request repeat/release reports on terminals supporting the Kitty keyboard protocol.
        process.stdout.write(enter + (this.restoreInput ? "\x1b[>2u\x1b[?u" : ""));
    }

    present(frame: Frame) {
        if (this.interactive) {
            const output = frameDiff(frame);
            if (output) process.stdout.write(output);
        } else if (frame.reset || frame.changes.length) {
            const rows = frame.rows.map(row => row.map(cell => cell.glyph).join("").trimEnd());
            process.stdout.write(rows.join("\n").trimEnd() + "\n");
        }
    }

    close() {
        if (owner !== this || !this.stop) return;
        owner = undefined;
        process.off("exit", this.stop);
        process.off("SIGINT", this.stop);
        process.off("SIGTERM", this.stop);
        this.enableMouse(false);
        try { this.restoreInput?.(); }
        finally { process.stdout.write((this.restoreInput ? "\x1b[<u" : "") + leave); }
    }
}
