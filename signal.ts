import { computed, Source, track, type Dependency } from "./tracking";
export { observeSignals } from "./tracking";

const current = Symbol("ClemTUI.current");
const write = Symbol("ClemTUI.write");
type Listener<T> = (value: T) => void;

export type SignalSource<T> = {
    value: T;
    source: {
        subscribe(callback: Listener<T>): void;
        unsubscribe(callback: Listener<T>): void;
    };
};

// TypeScript does not consult Symbol.toPrimitive when checking operators.
// Nullable values must be unwrapped before narrowing: a handle is always truthy.
type Handle<T> = Disposable & { readonly [current]: T };
type PrimitiveView<T> = T & {
    readonly value: T;
    [Symbol.toPrimitive](): T;
};

type Atomic = Function | Date | RegExp | Error | PromiseLike<unknown>
    | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> | ArrayBufferView | ArrayBuffer;

type Children<T> = { readonly [K in keyof T]-?: Signal<T[K]> };
type DataKeys<T> = T extends object ? keyof T : never;
type Derivable<T> = "derived" extends DataKeys<T> ? unknown : {
    derived<U>(calculate: (value: T) => U): Signal<U>;
};

export type Signal<T> = Handle<T> & Derivable<T> & (
    null extends T ? unknown :
    undefined extends T ? unknown :
    T extends Atomic ? T :
    T extends readonly unknown[] ? Children<T> & { readonly length: Signal<T["length"]> } :
    T extends object ? Children<T> : PrimitiveView<T>
);

export type UnwrapSignal<T> = T extends Handle<infer U> ? U : T;

export function unwrap<T>(signal: Handle<T>): T {
    return signal[current];
}

export function isSignal(value: unknown): value is Handle<unknown> {
    return value != null && (typeof value === "object" || typeof value === "function") && current in value;
}

/** Plain page props get stable handles; caller-owned signals retain their identity. */
export function pageSignals(props: object): object {
    return isSignal(props) ? props : path(new Source(), () => props, () => {});
}

type Primitive = string | number | boolean | bigint | symbol | null | undefined;
export type WritableSignal<T> = Signal<T> & { readonly [write]: Listener<T> }
    & ([T] extends [Primitive] ? { value: T } : unknown);

export function CreateSignal<T>(initial: T): WritableSignal<T> {
    return createRoot(initial) as WritableSignal<T>;
}

/** Also works for records that have their own `derived` property. */
export function DerivedSignal<T, U>(signal: Handle<T>, calculate: (value: T) => U): Signal<U> {
    const { source, peek } = computed(() => calculate(unwrap(signal)));
    return path(source, peek, () => source.dispose()) as Signal<U>;
}

export function SetSignal<T>(signal: Handle<T> & { readonly [write]: Listener<T> }, next: NoInfer<T>): void {
    signal[write](next);
}

export function fromSource<T>({ value, source }: SignalSource<T>): Signal<T> {
    return createRoot(value, source);
}

/** Each accessed field or array index gets a stable handle to its path. */
function createRoot<T>(value: T, source?: SignalSource<T>["source"]): Signal<T> {
    let disposed = false;
    const changes = new Source();
    const update = (next: T) => {
        if (disposed) return;
        value = next;
        changes.update();
    };

    const signal = path(changes, () => value, () => {
        if (disposed) return;
        disposed = true;
        changes.dispose();
        source?.unsubscribe(update);
    }, source ? undefined : update);
    source?.subscribe(update);
    return signal as Signal<T>;
}

function sameKeys(a: unknown, b: unknown) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((k, i) => k === b[i]);
}

function path<T>(source: Source, peek: () => unknown, release: () => void, update?: Listener<T>): object {
    const children = new Map<PropertyKey, object>();
    const dependency: Dependency = { source, peek: () => peek() };
    const read = () => track(dependency, peek());
    let active = true;
    const dispose = () => {
        if (!active) return;
        const last = peek();
        peek = () => last;
        active = false;
        release();
    };

    // Proxy callability and Array.isArray are fixed at creation time.
    // A bound function has no non-configurable own prototype property.
    const initial = peek();
    const target = typeof initial === "function" ? (function () {}).bind(null)
        : Array.isArray(initial) ? [] : {};
    return new Proxy<object>(target, {
        get(_, key, receiver) {
            if (key === write) return update;
            if (key === current) return read();
            if (key === Symbol.dispose) return dispose;
            const value = peek();
            const boxed = Object(value);
            if (key === "derived" && !(key in boxed)) {
                return (calculate: (value: unknown) => unknown) => DerivedSignal(receiver, calculate);
            }
            if (boxed !== value) {
                if (key === "value") return track(dependency, value);
                if (key === Symbol.toPrimitive) return read;
            }
            if (key === "toJSON" && !(key in boxed)) return read;
            const cached = children.get(key);
            if (cached) return cached;
            if (Array.isArray(value) && key !== "length") {
                if (key in Array.prototype) return Reflect.get(Array.prototype, key, receiver);
                if (!Object.hasOwn(value, key)) {
                    // A hole has no handle yet. Only filling that slot can
                    // change this read, even when the array is replaced.
                    track({ source, peek: () => Object.hasOwn(Object(peek()), key) }, false);
                    return undefined;
                }
            }
            const atomic = value instanceof Date || value instanceof RegExp
                || value instanceof Error || value instanceof Map || value instanceof Set
                || value instanceof Promise || value instanceof ArrayBuffer || ArrayBuffer.isView(value);
            if (boxed === value && typeof value === "object" && !atomic
                && (Object.hasOwn(boxed, key) || (typeof key === "string" && !(key in boxed)
                    && key !== "then" && !Array.isArray(value)))) {
                const existing = Reflect.get(boxed, key);
                if (isSignal(existing)) return existing;
                const child = path(source, () => {
                    const parent = peek();
                    return parent == null ? undefined : Reflect.get(Object(parent), key);
                }, () => children.delete(key));
                children.set(key, child);
                return child;
            }
            // Use the original receiver for private fields and built-in methods.
            track(dependency, value);
            const member = Reflect.get(boxed, key, value);
            return typeof member === "function" && key !== "constructor"
                ? member.bind(value) : member;
        },
        apply(_, receiver, args) {
            const value = read();
            if (typeof value !== "function") throw new TypeError("Signal is not callable");
            return Reflect.apply(value, receiver, args);
        },
        construct(_, args) {
            const value = read();
            if (typeof value !== "function") throw new TypeError("Signal is not a constructor");
            return Reflect.construct(value, args);
        },
        has(_, key) {
            if (key === current || key === Symbol.dispose) return true;
            const has = () => key in Object(peek());
            return track({ source, peek: has }, has());
        },
        getPrototypeOf: () => Object.getPrototypeOf(Object(read())),
        ownKeys() {
            const keys = () => {
                const result = Reflect.ownKeys(Object(peek()));
                if (Array.isArray(target) && !result.includes("length")) result.push("length");
                return result;
            };
            return track({ source, peek: keys, equal: sameKeys }, keys());
        },
        getOwnPropertyDescriptor(_, key) {
            const descriptor = Object.getOwnPropertyDescriptor(Object(peek()), key);
            const enumerable = () => Object.getOwnPropertyDescriptor(Object(peek()), key)?.enumerable;
            track({ source, peek: enumerable }, descriptor?.enumerable);
            if (Array.isArray(target) && key === "length") {
                return { value: descriptor?.value ?? 0, writable: true, configurable: false, enumerable: false };
            }
            return descriptor && { ...descriptor, configurable: true };
        },
        set(_, key, next) {
            if (key !== "value" || !update) return false;
            const value = peek();
            if (Object(value) === value) return false;
            update(next);
            return true;
        },
        deleteProperty: () => false,
        defineProperty: () => false,
        preventExtensions: () => false,
    });
}
