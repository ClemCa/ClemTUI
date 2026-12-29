import { expect, test } from "bun:test";
import { CreateSignal, SetSignal } from "./index";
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
