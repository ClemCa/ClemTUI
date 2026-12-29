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

export type Signal<T> = Handle<T> & (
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

type Observers = Set<() => void>;
let track: ((observers: Observers) => void) | undefined;

/** Recollect dependencies on every rebuild, including reads inside nested components. */
export function observeSignals(invalidate: () => void) {
    const dependencies = new Set<Observers>();
    function clear() {
        for (const observers of dependencies) observers.delete(invalidate);
        dependencies.clear();
    }
    return {
        clear,
        render(build: () => void) {
            clear();
            const previous = track;
            track = observers => {
                dependencies.add(observers);
                observers.add(invalidate);
            };
            try { build(); }
            finally { track = previous; }
        },
    };
}

/** Plain page props get stable handles; caller-owned signals retain their identity. */
export function pageSignals(props: object): object {
    return isSignal(props) ? props : path(() => props, () => {});
}

type Primitive = string | number | boolean | bigint | symbol | null | undefined;
export type WritableSignal<T> = Signal<T> & { readonly [write]: Listener<T> }
    & ([T] extends [Primitive] ? { value: T } : unknown);

export function CreateSignal<T>(initial: T): WritableSignal<T> {
    return createRoot(initial) as WritableSignal<T>;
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
    const observers: Observers = new Set();
    const update = (next: T) => {
        if (disposed) return;
        value = next;
        for (const notify of observers) notify();
    };

    const signal = path(() => {
        track?.(observers);
        return value;
    }, () => {
        if (disposed) return;
        disposed = true;
        observers.clear();
        source?.unsubscribe(update);
    }, source ? undefined : update);
    source?.subscribe(update);
    return signal as Signal<T>;
}

function path<T>(read: () => unknown, release: () => void, update?: Listener<T>): object {
    const children = new Map<PropertyKey, object>();
    let active = true;
    const dispose = () => {
        if (!active) return;
        const last = read();
        read = () => last;
        active = false;
        release();
    };

    // Proxy callability and Array.isArray are fixed at creation time.
    // A bound function has no non-configurable own prototype property.
    const initial = read();
    const target = typeof initial === "function" ? (function () {}).bind(null)
        : Array.isArray(initial) ? [] : {};
    return new Proxy<object>(target, {
        get(_, key, receiver) {
            if (key === write) return update;
            const value = read();
            if (key === current) return value;
            if (key === Symbol.dispose) return dispose;
            const boxed = Object(value);
            if (boxed !== value) {
                if (key === "value") return value;
                if (key === Symbol.toPrimitive) return read;
            }
            if (key === "toJSON" && !(key in boxed)) return read;
            const cached = children.get(key);
            if (cached) return cached;
            if (Array.isArray(value) && key !== "length" && key in Array.prototype) {
                return Reflect.get(Array.prototype, key, receiver);
            }
            const atomic = value instanceof Date || value instanceof RegExp
                || value instanceof Error || value instanceof Map || value instanceof Set
                || value instanceof Promise || value instanceof ArrayBuffer || ArrayBuffer.isView(value);
            if (boxed === value && typeof value === "object" && !atomic
                && (Object.hasOwn(boxed, key) || (typeof key === "string" && !(key in boxed)
                    && key !== "then" && !Array.isArray(value)))) {
                const existing = Reflect.get(boxed, key);
                if (isSignal(existing)) return existing;
                const child = path(() => {
                    const parent = read();
                    return parent == null ? undefined : Reflect.get(Object(parent), key);
                }, () => children.delete(key));
                children.set(key, child);
                return child;
            }
            // Use the original receiver for private fields and built-in methods.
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
            return key === current || key === Symbol.dispose || key in Object(read());
        },
        getPrototypeOf: () => Object.getPrototypeOf(Object(read())),
        ownKeys() {
            const keys = Reflect.ownKeys(Object(read()));
            if (Array.isArray(target) && !keys.includes("length")) keys.push("length");
            return keys;
        },
        getOwnPropertyDescriptor(_, key) {
            const descriptor = Object.getOwnPropertyDescriptor(Object(read()), key);
            if (Array.isArray(target) && key === "length") {
                return { value: descriptor?.value ?? 0, writable: true, configurable: false, enumerable: false };
            }
            return descriptor && { ...descriptor, configurable: true };
        },
        set(_, key, next) {
            if (key !== "value" || !update) return false;
            const value = read();
            if (Object(value) === value) return false;
            update(next);
            return true;
        },
        deleteProperty: () => false,
        defineProperty: () => false,
        preventExtensions: () => false,
    });
}
