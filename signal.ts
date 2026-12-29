const current = Symbol("ClemTUI.current");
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

/** Each accessed field or array index gets a stable handle to its path. */
export function CreateSignal<T>({ value, source }: SignalSource<T>): Signal<T> {
    let disposed = false;
    const update = (next: T) => {
        if (!disposed) value = next;
    };

    const signal = path(() => value, () => {
        if (disposed) return;
        disposed = true;
        source.unsubscribe(update);
    });
    source.subscribe(update);
    return signal as Signal<T>;
}

function path(read: () => unknown, release: () => void): object {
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
        set: () => false,
        deleteProperty: () => false,
        defineProperty: () => false,
        preventExtensions: () => false,
    });
}
