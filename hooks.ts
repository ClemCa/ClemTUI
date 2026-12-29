import { CreateSignal, SetSignal, unwrap, type WritableSignal } from "./signal";

type Effect = () => void | (() => void);
type Slot = { kind: string; value: unknown; deps?: readonly unknown[]; cleanup?: () => void };
type Scope = { slots?: Slot[]; effects: Effect[] };
let current: Scope | undefined;
let cursor = 0;

/** The current scope exists only during a synchronous function component call. */
export function withHooks<T>(scope: Scope, first: boolean, render: () => T) {
    const previous = current, index = cursor;
    const expected = scope.slots?.length ?? 0;
    current = scope;
    cursor = 0;
    try {
        const result = render();
        if (!first && cursor !== expected) throw new Error("Component changed its number of hooks");
        return result;
    } finally {
        current = previous;
        cursor = index;
    }
}

function slot(kind: string, create: () => unknown) {
    if (!current) throw new Error(`${kind} must be called inside a component`);
    const slots = current.slots ??= [];
    const i = cursor++;
    const entry = slots[i] ??= { kind, value: create() };
    if (entry.kind !== kind) throw new Error(`Hook order changed: expected ${entry.kind}, got ${kind}`);
    return entry;
}

export function useSignal<T>(initial: T): WritableSignal<T> {
    return slot("useSignal", () => CreateSignal(initial)).value as WritableSignal<T>;
}

export function useRef<T>(initial: T): { current: T } {
    return slot("useRef", () => ({ current: initial })).value as { current: T };
}

type Setter<T> = (next: T | ((previous: T) => T)) => void;
export function useState<T>(initial: T | (() => T)): [T, Setter<T>] {
    const { state, set } = slot("useState", () => {
        const state = CreateSignal<T>(typeof initial === "function" ? (initial as () => T)() : initial);
        const set: Setter<T> = next => SetSignal(state, typeof next === "function"
            ? (next as (value: T) => T)(unwrap(state)) : next);
        return { state, set };
    }).value as { state: WritableSignal<T>; set: Setter<T> };
    return [unwrap(state), set];
}

function unchanged(entry: Slot, deps?: readonly unknown[]) {
    return deps && entry.deps?.length === deps.length && deps.every((v, i) => Object.is(v, entry.deps![i]));
}

export function useMemo<T>(calculate: () => T, deps: readonly unknown[]): T {
    const entry = slot("useMemo", () => undefined);
    if (!unchanged(entry, deps)) {
        entry.value = calculate();
        entry.deps = deps;
    }
    return entry.value as T;
}

export function useCallback<T extends (...args: any[]) => unknown>(callback: T, deps: readonly unknown[]): T {
    return useMemo(() => callback, deps);
}

export function useEffect(setup: Effect, deps?: readonly unknown[]) {
    const entry = slot("useEffect", () => undefined);
    if (unchanged(entry, deps)) return;
    entry.deps = deps;
    current!.effects.push(() => {
        const cleanup = entry.cleanup;
        entry.cleanup = undefined;
        cleanup?.();
        const dispose = setup();
        if (typeof dispose === "function") entry.cleanup = dispose;
    });
}

export function disposeHooks(scope: Scope) {
    const slots = scope.slots;
    scope.slots = undefined;
    if (slots) for (const entry of slots) entry.cleanup?.();
}
