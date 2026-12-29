// A dependency is a particular read (a value, field, array length, key set,
// etc.). Following a proxy to get a child handle isn't itself a read.
export type Dependency = {
    source: Source;
    peek(): unknown;
    equal?(a: unknown, b: unknown): boolean;
};

let collecting: Observer | undefined;
let revision = 0;
const pending = new Set<Source>();

export function track<T>(dependency: Dependency, value: T): T {
    collecting?.record(dependency, value);
    return value;
}

class Observer {
    private readonly reads = new Map<Dependency, unknown>();

    constructor(readonly invalidate: () => void, private active = true) {}

    record(dependency: Dependency, value: unknown) {
        this.reads.set(dependency, value);
        if (this.active) dependency.source.subscribe(this);
    }

    listen(active: boolean) {
        if (active === this.active) return;
        this.active = active;
        for (const { source } of this.reads.keys()) {
            if (active) source.subscribe(this);
            else source.unsubscribe(this);
        }
    }

    clear() {
        if (this.active) {
            for (const { source } of this.reads.keys()) source.unsubscribe(this);
        }
        this.reads.clear();
    }

    changed(source?: Source) {
        for (const [dependency, value] of this.reads) {
            if (source && source !== dependency.source) continue;
            const equal = dependency.equal ?? Object.is;
            if (!equal(value, dependency.peek())) return true;
        }
        return false;
    }

    render<T>(build: () => T): T {
        this.clear();
        const previous = collecting;
        collecting = this;
        try { return build(); }
        finally { collecting = previous; }
    }
}

export function observeSignals(invalidate: () => void) {
    return new Observer(invalidate);
}

export class Source {
    private readonly readers = new Set<Observer>();
    private disposed = false;

    constructor(private readonly inputs?: Observer) {}

    subscribe(reader: Observer) {
        if (this.disposed) return;
        if (!this.readers.size) this.inputs?.listen(true);
        this.readers.add(reader);
    }

    unsubscribe(reader: Observer) {
        if (!this.readers.delete(reader) || this.readers.size) return;
        this.inputs?.listen(false);
        pending.delete(this);
    }

    dispose() {
        this.disposed = true;
        this.readers.clear();
        this.inputs?.clear();
        pending.delete(this);
    }

    update() {
        revision++;
        this.publish();
    }

    schedule() {
        if (!this.readers.size || pending.has(this)) return;
        if (!pending.size) queueMicrotask(flushSignals);
        pending.add(this);
    }

    publish() {
        for (const reader of [...this.readers]) {
            let changed: boolean;
            try { changed = reader.changed(this); }
            catch {
                // Rethrow a failed calculation at its consumer, where the
                // app can handle it and restore the terminal.
                changed = true;
            }
            if (changed) reader.invalidate();
        }
    }
}

/** Drain before rendering, even if a direct dependency queued the frame first. */
export function flushSignals() {
    for (const source of pending) {
        try { source.publish(); }
        finally { pending.delete(source); }
    }
}

export function computed<T>(calculate: () => T) {
    const inputs = new Observer(() => source.schedule(), false);
    const source = new Source(inputs);
    let checked = -1;
    let evaluating = false;
    let result: { value: T } | { error: unknown };

    // Keep snapshots even without subscribers. An unused inline derivation
    // can be collected, and a later imperative read still sees current data.
    function peek(): T {
        if (evaluating) throw new Error("Circular derived signal");
        if (checked !== revision) {
            evaluating = true;
            try {
                if (checked < 0 || "error" in result || inputs.changed()) {
                    // An imperative read can pull a whole chain up to date
                    // before its upstream notifications reach these readers.
                    source.schedule();
                    result = { value: inputs.render(calculate) };
                }
            } catch (error) {
                source.schedule();
                result = { error };
            } finally {
                evaluating = false;
                checked = revision;
            }
        }
        if ("error" in result) throw result.error;
        return result.value;
    }

    return { source, peek };
}
