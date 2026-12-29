import { expect, test } from "bun:test";
import { CreateSignal, DerivedSignal, SetSignal, type Signal } from "./index";
import { fromSource, observeSignals, unwrap, type SignalSource } from "./signal";

function fixture<T>(value: T) {
    const listeners = new Set<(value: T) => void>();
    const input: SignalSource<T> = {
        value,
        source: {
            subscribe: callback => listeners.add(callback),
            unsubscribe: callback => listeners.delete(callback),
        },
    };
    return {
        data: fromSource(input),
        emit: (next: T) => listeners.forEach(callback => callback(next)),
        listeners,
    };
}

test("direct signals update readers and stop after disposal", () => {
    const count = CreateSignal(125);
    let updates = 0;
    const observer = observeSignals(() => updates++);
    observer.render(() => expect(count + 1).toBe(126));
    expect(count.value++).toBe(125);
    expect(count.value).toBe(126);
    expect(updates).toBe(1);
    count[Symbol.dispose]();
    SetSignal(count, 127);
    expect(count.value).toBe(126);
    observer.clear();
    // @ts-expect-error The value must match the signal's underlying type.
    if (false) SetSignal(count, "127");
});

test("primitive writes preserve handles and respect read-only fields", () => {
    const count = CreateSignal(1);
    const alias = count;
    expect(++count.value).toBe(2);
    count.value += 3;
    expect(alias + 1).toBe(6);
    const label = CreateSignal("hello");
    label.value += "!";
    expect(label.value).toBe("hello!");
    const record = CreateSignal({ value: 1 });
    expect(Reflect.set(record, "value", 2)).toBe(false);
    expect(Reflect.set(record.value, "value", 2)).toBe(false);
    expect(Reflect.set(fixture(1).data, "value", 2)).toBe(false);
    if (false) {
        // @ts-expect-error Numeric signals require numbers.
        count.value = "2";
        // @ts-expect-error Nested signals remain read-only.
        record.value.value++;
    }
});

test("source-shaped records are data, and nested handles follow replacement", () => {
    const record = CreateSignal({ value: 1, source: { name: "first" } });
    const { name } = record.source;
    SetSignal(record, { value: 2, source: { name: "second" } });
    expect(unwrap(name)).toBe("second");
    expect(record.value + 1).toBe(3);
});

test("arithmetic reads the latest value until disposal", () => {
    const { data, emit, listeners } = fixture<number>(125);
    const sum: number = data + 10;
    expect(sum).toBe(135);
    emit(3);
    expect(data * 2).toBe(6);
    expect(data.toFixed(1)).toBe("3.0");
    expect(`${data}`).toBe("3");
    expect(JSON.stringify({ data })).toBe('{"data":3}');
    data[Symbol.dispose]();
    expect(listeners.size).toBe(0);
    emit(4);
    expect(data.value).toBe(3);
});

test("string operations follow updates", () => {
    const { data, emit } = fixture<string>("hello");
    const greeting: string = data + "!";
    expect(greeting).toBe("hello!");
    emit("bye");
    expect(data.length).toBe(3);
    expect(data.toUpperCase()).toBe("BYE");
    expect(`${data}!`).toBe("bye!");
    data[Symbol.dispose]();
});

test("records keep their own value field and follow source replacements", () => {
    const { data, emit } = fixture({ value: 1, unit: { name: "m" } });
    const { unit, value } = data;
    const { name } = unit;
    const snapshot = unwrap(name);
    emit({ value: 2, unit: { name: "cm" } });
    expect(value + 1).toBe(3);
    expect(snapshot).toBe("m");
    expect(unwrap(name)).toBe("cm");
    expect(data.unit.name === name).toBe(true);
    expect(JSON.stringify(data)).toBe(JSON.stringify(unwrap(data)));
    name[Symbol.dispose]();
    emit({ value: 3, unit: { name: "mm" } });
    expect(unwrap(name)).toBe("cm");
    expect(unwrap(data.unit.name)).toBe("mm");
});

test("arrays and tuples preserve indexing, iteration and methods", () => {
    const { data, emit } = fixture([1, 2]);
    const first = data[0]!;
    const { length } = data;
    emit([3, 4, 5]);
    expect(Array.isArray(data)).toBe(true);
    expect(Object.keys(data)).toEqual(["0", "1", "2"]);
    expect(data.map(x => x * 2)).toEqual([6, 8, 10]);
    expect([...data].map(item => unwrap(item))).toEqual([3, 4, 5]);
    expect(unwrap(first)).toBe(3);
    expect(unwrap(length)).toBe(3);
    emit([]);
    expect(unwrap(first)).toBeUndefined();
    expect(unwrap(length)).toBe(0);
    const pair = fixture<readonly [number, string]>([3, "hi"]).data;
    expect(pair[1].toUpperCase()).toBe("HI");
});

test("nested paths survive missing parents and share one subscription", () => {
    const { data, emit, listeners } = fixture<{ profile: { city: string }; note?: string }>({
        profile: { city: "London" },
    });
    const { city } = data.profile;
    const note = data.note;
    expect(unwrap(note)).toBeUndefined();
    expect(listeners.size).toBe(1);
    emit({ profile: { city: "Paris" }, note: "updated" });
    expect(`${city}`).toBe("Paris");
    expect(unwrap(note)).toBe("updated");
    data[Symbol.dispose]();
    emit({ profile: { city: "Rome" } });
    expect(`${city}`).toBe("Paris");
    expect(listeners.size).toBe(0);
});

test("nullable unions narrow after unwrapping", () => {
    type Result = { ok: true; text: string } | { ok: false; error: Error } | null;
    const { data, emit } = fixture<Result>(null);
    expect(unwrap(data)).toBeNull();
    emit({ ok: true, text: "ready" });
    const result = unwrap(data);
    expect(result?.ok && result.text).toBe("ready");
    expect(unwrap(fixture(undefined).data)).toBeUndefined();
    expect(unwrap(fixture(false).data)).toBe(false);
    expect(fixture(2n).data + 1n).toBe(3n);
});

test("functions and built-in receivers read the latest value", () => {
    const { data, emit } = fixture((x: number) => x + 1);
    expect(data(2)).toBe(3);
    emit(x => x * 2);
    expect(data(2)).toBe(4);
    const map = fixture(new Map([["a", 1]])).data;
    expect(map.size).toBe(1);
    expect(map.get("a")).toBe(1);
});

test("derived signals use plain inputs, are deep and read-only, and yield to data", () => {
    const row = CreateSignal({ derived: 8, label: "a" });
    const twice: Signal<number> = row.derived.derived(n => n * 2);
    const result = DerivedSignal(row, r => ({ upper: r.label.toUpperCase(), even: r.derived % 2 === 0 }));
    const upper = result.upper;
    expect(twice.value).toBe(16);
    expect(upper.value).toBe("A");
    SetSignal(row, { derived: 3, label: "b" });
    expect(twice + 1).toBe(7);
    expect(result.upper === upper).toBe(true);
    expect(upper.value).toBe("B");
    expect(result.even.value).toBe(false);
    expect(Reflect.set(twice, "value", 3)).toBe(false);
    if (false) {
        // @ts-expect-error Derived values are read-only.
        SetSignal(twice, 2);
        // @ts-expect-error Primitive writes are only available on a writable root.
        twice.value++;
        // @ts-expect-error A field called derived takes precedence over the method.
        row.derived(() => 3);
    }
});

test("passing a handle and constructing an inline derivation don't subscribe the creator", async () => {
    const state = CreateSignal({ build: { id: 11, branch: "main" } });
    let reruns = 0, calculations = 0, bindings = 0;
    const page = observeSignals(() => reruns++);
    const tens = page.render(() => state.build.id.derived(id => {
        calculations++;
        return Math.floor(id / 10);
    }));
    const readers = Array.from({ length: 3 }, () => observeSignals(() => bindings++));
    for (const reader of readers) reader.render(() => tens.value);
    expect(calculations).toBe(1);
    SetSignal(state, { build: { id: 11, branch: "next" } });
    await Promise.resolve();
    expect(calculations).toBe(1);
    SetSignal(state, { build: { id: 12, branch: "next" } });
    SetSignal(state, { build: { id: 19, branch: "next" } });
    await Promise.resolve();
    expect(calculations).toBe(2);
    expect(bindings).toBe(0);
    SetSignal(state, { build: { id: 20, branch: "next" } });
    await Promise.resolve();
    expect(calculations).toBe(3);
    expect(bindings).toBe(3);
    expect(reruns).toBe(0);
    for (const reader of readers) reader.clear();
    SetSignal(state, { build: { id: 30, branch: "next" } });
    await Promise.resolve();
    expect(calculations).toBe(3);
    expect(tens.value).toBe(3);
});

test("conditional derived dependencies, immediate reads, chains and disposal", async () => {
    const left = CreateSignal(2), right = CreateSignal(3), useLeft = CreateSignal(true);
    let selections = 0, changes = 0;
    const selected = useLeft.derived(flag => {
        selections++;
        return flag ? left.value : right.value;
    });
    const total = selected.derived(v => v + right.value).derived(sum => sum * 2);
    const observer = observeSignals(() => changes++);
    observer.render(() => expect(total.value).toBe(10));
    useLeft.value = false;
    expect(total.value).toBe(12);
    right.value = 7;
    expect(total.value).toBe(28);
    await Promise.resolve();
    expect(changes).toBe(1);
    observer.render(() => total.value);
    left.value = 100;
    await Promise.resolve();
    expect(selections).toBe(3);
    expect(changes).toBe(1);
    total[Symbol.dispose]();
    right.value = 9;
    expect(total.value).toBe(28);
    expect(selected.value).toBe(9);
    observer.clear();
});

test("array and object reads subscribe to their own paths, key sets and membership", () => {
    const state = CreateSignal<{ a: number[]; b?: number }>({ a: [1, 2] });
    const updates: string[] = [];
    for (const [label, read] of Object.entries({
        first: () => state.a[0]!.value,
        missing: () => state.a[2],
        length: () => state.a.length.value,
        keys: () => Object.keys(state),
        membership: () => "b" in state,
        whole: () => unwrap(state),
    })) {
        observeSignals(() => updates.push(label)).render(() => read());
    }
    SetSignal(state, { a: [1, 3] });
    expect(updates.splice(0)).toEqual(["whole"]);
    SetSignal(state, { a: [1, 3, 4], b: 2 });
    expect(updates).toEqual(["missing", "length", "keys", "membership", "whole"]);
});
