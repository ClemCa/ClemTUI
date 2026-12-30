import { ElementType, jsx, toText, type Children, type Component, type JSX, type Render } from "./jsx-runtime";
import { describeError } from "./jsx-dev-runtime";
import { isSignal, observeSignals, unwrap } from "./signal";
import { LayoutNode, type LayoutElement } from "./layout";
import type { SelectionScope } from "./selection";

type Intrinsic = Exclude<JSX.Element, JSX.Node<ElementType.Component | ElementType.Selectable>>;

function elements(raw: Children): JSX.Element[] {
    if (raw == null || typeof raw === "boolean") return [];
    if (typeof raw === "string" || typeof raw === "number" || isSignal(raw)) return [jsx("text", { children: raw as string | number })];
    if ("type" in raw) return [raw];
    // Keep an empty slot for a conditional sibling so later unkeyed state stays put.
    return raw.flatMap(child => child == null || typeof child === "boolean" ? [output(null)] : elements(child));
}

function output(raw: Children): JSX.Element {
    if (typeof raw === "string" || typeof raw === "number" || isSignal(raw)) return jsx("text", { children: raw as string | number });
    return raw && typeof raw === "object" && "type" in raw ? raw
        : { type: ElementType.Fragment, key: undefined, props: {}, children: raw };
}

function sameProps(a: Record<string, unknown>, b: Record<string, unknown>) {
    if (a === b) return true;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
        keys.every(key => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}

function matches(a: JSX.Element, b: JSX.Element) {
    return a.key === b.key && a.type === b.type && (a.type !== ElementType.Component ||
        (b.type === ElementType.Component && a.component === b.component));
}

/** Separate subscriptions for adjacent expressions, including text callbacks. */
class Binding {
    readonly observer;
    private dirty = true;
    private value: unknown;

    constructor(readonly input: unknown, invalidate: () => void) {
        this.observer = observeSignals(() => {
            this.dirty = true;
            invalidate();
        });
    }

    read(force: boolean, resolve: () => unknown) {
        if (force || this.dirty) {
            this.dirty = false;
            this.value = this.observer.render(resolve);
        }
        return this.value;
    }
}

/** Components and selection scopes forward their child's layout node. */
class Mounted {
    private input?: JSX.Element;
    private children: Mounted[] = [];
    private componentObserver?: ReturnType<typeof observeSignals>;
    private bindings: Binding[] = [];
    private dirty = false;
    private pending?: Set<Mounted>;
    output!: LayoutNode;

    private render?: Render<Record<string, unknown>>;
    private cleanups?: Array<() => void>;

    constructor(private invalidate: () => void, private parent?: Mounted, private scope?: SelectionScope) {}

    private wake = () => {
        if (this.dirty) return;
        this.dirty = true;
        // Walk these branches parent first. A parent can remove or replace a
        // dirty child before the child gets a chance to evaluate stale props.
        let child: Mounted = this;
        while (child.parent) {
            const pending = child.parent.pending ??= new Set();
            if (pending.has(child)) return;
            pending.add(child);
            child = child.parent;
        }
        this.invalidate();
    };

    private resolve(input: Intrinsic, force: boolean): LayoutElement {
        let index = 0;
        const live = (value: unknown, calculate: () => unknown) => {
            let binding = this.bindings[index];
            if (!binding || binding.input !== value) {
                binding?.observer.clear();
                this.bindings[index] = binding = new Binding(value, this.wake);
            }
            index++;
            return binding.read(force, calculate);
        };
        const text = (value: unknown): string => {
            if (isSignal(value) || typeof value === "function") return live(value, () => toText(value)) as string;
            if (Array.isArray(value)) return value.map(text).join("");
            return toText(value);
        };
        const prop = (value: unknown): unknown => {
            if (isSignal(value)) return live(value, () => unwrap(value));
            if (value && typeof value === "object") {
                return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, prop(v)]));
            }
            return value; // Event callbacks are invoked by the mouse, never while binding.
        };
        let props;
        if (input.type === ElementType.Text) {
            const { children, ...style } = input.props;
            props = { children: text(children), ...prop(style) as object, scope: this.scope };
        } else props = prop(input.props);
        while (this.bindings.length > index) this.bindings.pop()!.observer.clear();
        return { type: input.type, props } as LayoutElement;
    }

    private reconcile(elements: JSX.Element[], force: boolean) {
        const previous = this.children;
        const keyed = new Map<string, Mounted>();
        for (const child of previous) {
            const key = child.input!.key;
            if (key !== undefined) keyed.set(key, child);
        }
        const retired = new Set(previous);
        this.children = [];
        try {
            for (const [index, element] of elements.entries()) {
                const match = element.key === undefined ? previous[index] : keyed.get(element.key);
                // Identity belongs to the mounted scope, even when two wrappers share props.
                const child = match && matches(match.input!, element) && retired.delete(match)
                    ? match : new Mounted(this.invalidate, this, element.type === ElementType.Selectable ? {} : this.scope);
                this.children.push(child);
                child.refresh(element, force);
            }
        } finally {
            if (retired.size) Mounted.disposeAll(retired);
        }
    }

    private evaluate(input: JSX.Node<ElementType.Component>) {
        const observer = this.componentObserver ??= observeSignals(this.wake);
        const { component, props } = input;
        if (!this.render) {
            // A direct JSX component executes again on every invalidation.
            // Release resources from that execution before replacing them.
            if (this.cleanups) reportErrors(this.cleanup());
            const value = observer.render(() => component(props, cleanup => {
                (this.cleanups ??= []).push(cleanup);
            }));
            if (typeof value !== "function") return output(value);
            this.render = value;
        }
        // Clear setup-only reads before tracking the retained render function.
        const render = this.render;
        return observer.render(() => output(render(props)));
    }

    refresh(input = this.input!, force = false) {
        const previous = this.input;
        const pending = this.pending;
        const evaluate = this.dirty || force || !previous || !sameProps(previous.props, input.props);
        this.input = input;
        this.pending = undefined;
        this.dirty = false;
        if (input.type === ElementType.Component || input.type === ElementType.Selectable) {
            if (evaluate || previous?.children !== input.children) {
                let result: JSX.Element;
                if (input.type === ElementType.Selectable) {
                    this.scope!.onSelect = input.props.onSelect;
                    result = output(input.children);
                } else {
                    try { result = this.evaluate(input); }
                    catch (error) { throw describeError(input, error); }
                }
                this.reconcile([result], force);
            } else if (pending) {
                this.children[0]!.refresh();
            }
            this.output = this.children[0]!.output;
            return;
        }

        if (evaluate) {
            let element: LayoutElement;
            try { element = this.resolve(input, force); }
            catch (error) { throw describeError(input, error); }
            if (!previous) this.output = new LayoutNode(element);
            else this.output.update(element);
        }
        if (force || previous?.children !== input.children) {
            const raw = input.children;
            this.reconcile(elements(raw), force);
            this.output.setChildren(this.children.map(child => child.output));
        } else if (pending) {
            let replaced = false;
            for (const child of pending) {
                const old = child.output;
                child.refresh();
                if (old !== child.output) replaced = true;
            }
            if (replaced) this.output.setChildren(this.children.map(child => child.output));
        }
    }

    private cleanup(errors: unknown[] = []) {
        const cleanups = this.cleanups;
        this.cleanups = undefined;
        if (cleanups) for (const cleanup of cleanups) {
            try { cleanup(); }
            catch (error) { errors.push(error); }
        }
        return errors;
    }

    private dispose(errors: unknown[]) {
        this.componentObserver?.clear();
        for (const binding of this.bindings) binding.observer.clear();
        for (const child of this.children) child.dispose(errors);
        this.cleanup(errors);
        this.pending = undefined;
    }

    static disposeAll(nodes: Iterable<Mounted>) {
        const errors: unknown[] = [];
        for (const node of nodes) node.dispose(errors);
        reportErrors(errors);
    }
}

function reportErrors(errors: unknown[]) {
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, "Component cleanup failed");
}

export class Tree {
    private readonly root: Mounted;
    private readonly page: JSX.Node<ElementType.Component>;

    constructor(component: Component, props: object, invalidate: () => void) {
        this.root = new Mounted(invalidate);
        this.page = { type: ElementType.Component, component, props: props as Record<string, unknown>, key: undefined };
    }

    refresh(resize = false) {
        this.root.refresh(this.page, resize);
        return this.root.output;
    }

    dispose() { Mounted.disposeAll([this.root]); }
}
