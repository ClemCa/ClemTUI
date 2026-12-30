import type { Component } from "./jsx-runtime";
import { Input as TerminalInput } from "./keyboard";
import { pageSignals, type Signal, type UnwrapSignal } from "./signal";
import { flushSignals } from "./tracking";
import { Tree } from "./tree";
import { Drawer } from "./drawer";
import { Terminal } from "./terminal";
import { Mouse } from "./mouse";

type Page<T> = Component<T>;
type Input<T> = T | Signal<T>;
type Fields<T> = { [K in keyof T]: Input<UnwrapSignal<T[K]>> };
type PageProps<T> = Fields<UnwrapSignal<T>> | Signal<UnwrapSignal<T>>;

export type TUI = {
    readonly mousePosition: Mouse["position"];
    run(onError?: (error: Error) => void): void;
    stop(): void;
};

export function CreateTUI<T extends object>(page: Page<T>, props: NoInfer<PageProps<T>>): TUI {
    let active: { stop(): void; mouse: Mouse } | undefined;
    return {
        get mousePosition() { return active?.mouse.position; },
        run(onError) {
            if (active) return;
            let queued = false, resized = false, deferred = false;
            const terminal = new Terminal();
            const mouse = new Mouse();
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
                    if (queued) render();
                    if (active === session) send();
                }
                catch (cause) { fail(cause); }
            }
            const input = new TerminalInput(event => dispatch(() => mouse.focus.key(event)),
                report => dispatch(() => mouse.feed(report)), session.stop, () => mouse.focus.capturesCtrlC,
                report => { if (terminal.graphics.report(report)) invalidate(); });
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
                if (queued || active !== session) return;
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
                    const frame = drawer.compose(commands, width, height, terminal.depth, terminal.graphics.grid);
                    terminal.enableMouse(drawer.hits.size > 0);
                    mouse.present(drawer.hits, width, targets);
                    if (active !== session) return;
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
                });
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
