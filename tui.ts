import type { Component } from "./jsx-runtime";
import { Input as TerminalInput } from "./keyboard";
import { pageSignals, type Signal, type UnwrapSignal } from "./signal";
import { flushSignals } from "./tracking";
import { Tree } from "./tree";
import { Drawer } from "./drawer";
import { Terminal, printFrame } from "./terminal";
import { Mouse } from "./mouse";
import { Selection } from "./selection";

type Page<T> = Component<T>;
type Input<T> = T | Signal<T>;
type Fields<T> = { [K in keyof T]: Input<UnwrapSignal<T[K]>> };
type PageProps<T> = Fields<UnwrapSignal<T>> | Signal<UnwrapSignal<T>>;

export type TUIOptions = {
    /** Use this many rows from the current line on the normal screen, capped at the terminal height. */
    localHeight?: number;
    /** Print a text frame in normal scrollback without opening an input session. */
    printOnce?: boolean;
};

export type TUI = {
    readonly mousePosition: Mouse["position"];
    run(onError?: (error: Error) => void): void;
    stop(): void;
};

export function CreateTUI<T extends object>(page: Page<T>, props: NoInfer<PageProps<T>>,
    { localHeight, printOnce }: TUIOptions = {}): TUI {
    if (localHeight !== undefined && (!Number.isSafeInteger(localHeight) || localHeight < 1)) {
        throw new RangeError("localHeight must be a positive integer");
    }
    let active: { stop(): void; mouse: Mouse } | undefined;
    return {
        get mousePosition() { return active?.mouse.position; },
        run(onError) {
            if (active) return;
            let queued = false, resized = false, deferred = false;
            const terminal = new Terminal(localHeight);
            if (printOnce) {
                const tree = new Tree(page, pageSignals(props), () => {});
                try {
                    const { width, height } = terminal.size();
                    const { commands } = tree.refresh(false).layout(width, height);
                    printFrame(new Drawer().compose(commands, width, height, terminal.depth, terminal.graphics.grid, true));
                } catch (error) {
                    if (!onError) throw error;
                    onError(error instanceof Error ? error : new Error(String(error)));
                } finally { tree.dispose(); }
                return;
            }
            const selection = new Selection(invalidate);
            const mouse = new Mouse(selection);
            const drawer = new Drawer();
            const tree = new Tree(page, pageSignals(props), invalidate);
            const session = {
                mouse,
                stop() {
                    if (active !== session) return;
                    active = undefined;
                    process.stdout.off("resize", resize);
                    input.dispose();
                    try { tree.dispose(); }
                    finally { terminal.close(); }
                },
            };
            function dispatch(send: () => void) {
                if (active !== session) return;
                try {
                    // Hidden windows defer drawing, but input still needs current handlers.
                    if (queued || terminal.offscreen(resized)) render();
                    if (active === session) send();
                }
                catch (cause) { fail(cause); }
            }
            const input = new TerminalInput(event => dispatch(() => {
                if (!selection.key(event, text => terminal.copy(text))) mouse.focus.key(event);
            }), report => dispatch(() => mouse.feed(report)), session.stop,
                () => selection.active || mouse.focus.capturesCtrlC,
                report => {
                    if (!terminal.report(report)) return false;
                    invalidate();
                    return true;
                });
            active = session;

            function fail(cause: unknown) {
                session.stop();
                if (!onError) throw cause;
                onError(cause instanceof Error ? cause : new Error(String(cause)));
            }

            function resize() {
                resized = true;
                invalidate();
            }

            function invalidate() {
                // A viewport change will wake a hidden window with the latest signals.
                if (queued || active !== session || terminal.offscreen(resized)) return;
                queued = true;
                queueMicrotask(() => { if (queued) render(); });
            }

            function render() {
                if (active !== session) return;
                try {
                    flushSignals();
                    queued = false;
                    const { width, height } = terminal.size();
                    const force = resized;
                    resized = false;
                    const root = tree.refresh(force);
                    if (active !== session) return;
                    const { commands, targets } = root.layout(width, height);
                    const frame = selection.present(drawer.compose(commands, width, height, terminal.depth, terminal.graphics.grid, force));
                    const { top, pointer } = terminal.enableMouse(drawer.hits.size > 0 || selection.enabled, frame.reset);
                    mouse.present(drawer.hits, width, targets, top, pointer);
                    if (active !== session) return;
                    // An input dispatch can refresh the layout while scrolled
                    // away. Reserve the resized rows only once they're visible.
                    if (frame.reset && terminal.offscreen(true)) {
                        resized = true;
                        return;
                    }
                    if (!terminal.interactive && queued) deferred ||= frame.reset || !!frame.changes.length;
                    else {
                        terminal.present(deferred ? { ...frame, reset: true } : frame);
                        deferred = false;
                    }
                } catch (cause) {
                    fail(cause);
                } finally {
                    if (active !== session) tree.dispose();
                }
            }

            try {
                terminal.open(session.stop, chunk => {
                    try { input.feed(chunk); }
                    catch (cause) { fail(cause); }
                }, invalidate);
                process.stdout.on("resize", resize);
            } catch (cause) {
                fail(cause);
                return;
            }
            render();
        },
        stop() { active?.stop(); },
    };
}
