const enter = "\x1b[?1049h\x1b[?25l\x1b[0m";
const leave = "\x1b[0m\x1b[?25h\x1b[?1049l";
let owner: Terminal | undefined;

/** Repaint changed rows, clearing stale cells when content shrinks. */
export function frameDiff(rows: string[], previous?: string[]): string {
    let output = previous ? "" : "\x1b[2J";
    for (const [y, row] of rows.entries()) {
        if (previous ? previous[y] === row : !row) continue;
        output += `\x1b[${y + 1};1H\x1b[2K${row}`;
    }
    return output;
}

export class Terminal {
    private interactive = !!process.stdout.isTTY && process.env.TERM !== "dumb";
    private previous?: string[];
    private columns = 0;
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
            const onData = (chunk: Buffer | string) => {
                if (chunk.includes("\x03")) stop();
                else if (this.mouseEnabled) receive(chunk.toString());
            };
            this.restoreInput = () => {
                input.off("data", onData);
                input.setRawMode(raw);
                if (!flowing && !input.listenerCount("data")) input.pause();
            };
            input.setRawMode(true);
            input.on("data", onData);
            input.resume();
        }
        process.stdout.write(enter);
    }

    present(rows: string[], width: number) {
        const previous = this.columns === width && this.previous?.length === rows.length
            ? this.previous : undefined;
        this.columns = width;
        this.previous = rows;
        if (this.interactive) {
            const output = frameDiff(rows, previous);
            if (output) process.stdout.write(output);
        } else if (!previous || rows.some((row, y) => row !== previous[y])) {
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
        finally { process.stdout.write(leave); }
    }
}
