/** @jsxImportSource clemtui */
import { read, type ControlProps } from "./controls";
import type { OnDispose, SizeProps } from "./jsx-runtime";
import { CreateSignal } from "./signal";
import { surface } from "./surface";
import { TerminalBuffer } from "./terminal-buffer";

export type TerminalProps = SizeProps & Omit<ControlProps, "color"> & {
    /** An executable or [executable, ...arguments]. No implicit shell. */
    command: string | readonly string[];
    cwd?: string;
    env?: Record<string, string | undefined>;
    captureCtrlC?: boolean;
    onExit?: (code: number) => void;
    onError?: (error: Error) => void;
};

class Session {
    private child?: Bun.Subprocess;
    private disposed = false;
    private done = false;
    buffer?: TerminalBuffer;
    error?: Error;
    exitCode?: number;
    reported = false;

    constructor(readonly identity: string, private command: string[], private cwd: string | undefined,
        private env: TerminalProps["env"], private redraw: () => void) {}

    private send = (bytes: string | Uint8Array) => {
        const pty = this.child?.terminal;
        if (pty && !pty.closed && !this.done && !this.disposed) pty.write(bytes);
    };

    size = (width: number, rows: number) => {
        if (this.done || this.disposed || !width || !rows) return;
        const cols = Math.max(2, width); // xterm's minimum grid is 2 × 1.
        try {
            if (cols > 32767 || rows > 32767 || cols * rows > 1_000_000) throw new RangeError("Terminal grid too large");
            if (this.buffer) {
                const { vt } = this.buffer;
                if (cols !== vt.cols || rows !== vt.rows) {
                    vt.resize(cols, rows);
                    this.child!.terminal!.resize(cols, rows);
                }
                return;
            }
            if (!this.command[0]) throw new Error("Terminal requires an executable");
            const { vt } = this.buffer = new TerminalBuffer(cols, rows, this.send, this.redraw);
            const eof = Promise.withResolvers<void>();
            const child = this.child = Bun.spawn(this.command, {
                cwd: this.cwd,
                // The embedded emulator displays cells, even when the host can display pixels.
                env: { ...process.env, TERM: "xterm-256color", TERM_PROGRAM: "ClemTUI", ...this.env },
                terminal: {
                    cols, rows,
                    data: (_, bytes) => { if (!this.disposed) vt.write(bytes); },
                    exit: () => eof.resolve(),
                },
            });
            // PTY EOF and process exit can arrive in either order. Drain xterm's
            // parser too, so onExit sees the final output even for short commands.
            Promise.all([child.exited, eof.promise]).then(([code]) => {
                if (this.disposed) return;
                this.done = true;
                if (!child.terminal!.closed) child.terminal!.close();
                vt.write("", () => {
                    if (this.disposed) return;
                    this.exitCode = code;
                    this.redraw();
                });
            });
        } catch (error) {
            this.error = error instanceof Error ? error : new Error(String(error));
            this.dispose();
            this.redraw();
        }
    };

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        const child = this.child;
        try {
            if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        } finally {
            if (child?.terminal && !child.terminal.closed) child.terminal.close();
            this.buffer?.vt.dispose();
            this.buffer = undefined;
        }
    }
}

export function Terminal(_: TerminalProps, onDispose: OnDispose) {
    const revision = CreateSignal(0);
    const redraw = () => { revision.value++; };
    let session: Session | undefined;
    let focused = false;
    onDispose(() => { revision[Symbol.dispose](); session?.dispose(); });

    return ({ command, cwd, env, captureCtrlC, disabled, autoFocus, navigation,
        onFocus, onBlur, onKey, onExit, onError, ...size }: TerminalProps) => {
        const args = read(command);
        const argv = typeof args === "string" ? [args] : args.map(read);
        const directory = read(cwd);
        const variables = read(env) ?? {};
        // Keep the process when a parent recreates its props in a different order.
        // An explicit undefined removes an inherited variable, unlike an absent key.
        const entries = Object.keys(variables).sort().map(k => [k, read(variables[k])] as const);
        const identity = JSON.stringify([argv, directory, entries]);
        if (session?.identity !== identity) {
            session?.dispose();
            session = new Session(identity, argv, directory, Object.fromEntries(entries), redraw);
        }
        const current = session;
        // Parsed output only repaints this leaf. Keyed moves, focus, and size
        // changes all keep the same child and scrollback.
        void revision.value;
        if (current.error) {
            if (!current.reported) { current.reported = true; onError?.(current.error); }
            return <vertical {...size}><text>{current.error.message}</text></vertical>;
        }
        const running = current.exitCode === undefined;
        if (!running && !current.reported) { current.reported = true; onExit?.(current.exitCode!); }
        return <clickable {...size} textInput disabled={disabled} focusable={running}
            autoFocus={autoFocus} navigation={navigation} captureCtrlC={running && captureCtrlC}
            onFocus={() => { focused = true; current.buffer?.focus(true); redraw(); onFocus?.(); }}
            onBlur={() => { focused = false; current.buffer?.focus(false); redraw(); onBlur?.(); }}
            onKey={event => onKey?.(event) || current.buffer?.key(event)}
            onPress={event => current.buffer?.pointer(event, "press")}
            onRelease={event => current.buffer?.pointer(event, "release")}
            onPointerMove={event => current.buffer?.pointer(event, "move")}
            onWheel={(delta, event) => current.buffer?.pointer(event, delta < 0 ? "up" : "down")}>
            {surface({
                expand: { width: true, height: true }, onSize: current.size,
                paint(view, put) { current.buffer?.paint(view, put, focused && running); },
            })}
        </clickable>;
    };
}
