// Loaded only for interactive local windows in Windows Terminal. ConPTY
// reports positions in the live buffer; only the host knows how far the user
// has scrolled. UI Automation exposes that distance and the grid's bounds.
import { CFunction, dlopen, ptr, read, type Pointer } from "bun:ffi";

const { GetConsoleWindow } = dlopen("kernel32.dll", {
    GetConsoleWindow: { args: [], returns: "ptr" },
}).symbols;
const win = dlopen("user32.dll", {
    GetAncestor: { args: ["ptr", "u32"], returns: "ptr" },
    GetClassNameW: { args: ["ptr", "ptr", "i32"], returns: "i32" },
    GetForegroundWindow: { args: [], returns: "ptr" },
    GetWindowThreadProcessId: { args: ["ptr", "ptr"], returns: "u32" },
    GetCursorPos: { args: ["ptr"], returns: "i32" },
    GetAsyncKeyState: { args: ["i32"], returns: "i16" },
}).symbols;
const ole = dlopen("ole32.dll", {
    CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
    CoUninitialize: { args: [], returns: "void" },
    CoCreateInstance: { args: ["ptr", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
}).symbols;
const array = dlopen("oleaut32.dll", {
    SafeArrayGetUBound: { args: ["ptr", "u32", "ptr"], returns: "i32" },
    SafeArrayGetElement: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    SafeArrayDestroy: { args: ["ptr"], returns: "i32" },
}).symbols;

const clsid = Buffer.from("a4db48ffef600142aa8754103eef594e", "hex"); // CUIAutomation
const iid = Buffer.from("7de5cb30d0d92a45ab137ac5ac4825ee", "hex"); // IUIAutomation

function check(hr: number) {
    if (hr < 0) throw new Error("Windows Terminal viewport unavailable");
}

export function openViewport() {
    const window = win.GetAncestor(GetConsoleWindow(), 3); // GA_ROOTOWNER
    if (!window || win.GetForegroundWindow() !== window) return;
    const name = Buffer.alloc(128);
    const chars = win.GetClassNameW(window, name, name.length / 2);
    if (name.toString("utf16le", 0, chars * 2) !== "CASCADIA_HOSTING_WINDOW_CLASS") return;
    const pid = new Uint32Array(1);
    if (!win.GetWindowThreadProcessId(window, pid)) return;

    // UIAutomationClient.h: calls here are either Release, a getter, or a
    // getter with one input. Hold interface references only for this session.
    const objects: Pointer[] = [];
    const functions = new Map<number, ReturnType<typeof CFunction>>();
    const result = new BigUint64Array(1);
    function call(self: Pointer, slot: number, out?: NodeJS.TypedArray, arg?: number, type: "i32" | "ptr" = "i32") {
        const address = read.ptr(read.ptr(self), slot * 8) as Pointer;
        let fn = functions.get(address);
        if (!fn) {
            fn = CFunction({ ptr: address, returns: "i32", args: !out ? ["ptr"] :
                arg === undefined ? ["ptr", "ptr"] : ["ptr", type, "ptr"] });
            functions.set(address, fn);
        }
        if (!out) return void fn(self);
        // An unavailable pattern must never reuse the preceding interface.
        if (out === result) result[0] = 0n;
        check(arg === undefined ? fn(self, out) : fn(self, arg, out));
    }
    function take() {
        const object = read.ptr(ptr(result)) as Pointer;
        if (!object) throw new Error("Missing UI Automation object");
        objects.push(object);
        return object;
    }
    function release(keep = 0) {
        while (objects.length > keep) call(objects.pop()!, 2);
    }
    function close() {
        release();
        for (const fn of functions.values()) fn.close();
        ole.CoUninitialize();
    }

    check(ole.CoInitializeEx(null, 0));
    try {
        check(ole.CoCreateInstance(clsid, null, 1, iid, result));
        const automation = take();
        call(automation, 8, result); // GetFocusedElement
        const pane = take(), focus = new Uint32Array(1);
        call(pane, 20, focus); // CurrentProcessId
        if (focus[0] !== pid[0] || win.GetForegroundWindow() !== window) throw new Error("Unfocused terminal");
        call(pane, 16, result, 10014); // TextPattern
        const text = take();
        call(automation, 14, result); // ControlViewWalker
        call(take(), 4, result, pane, "ptr"); // GetFirstChildElement: ScrollBar
        call(take(), 16, result, 10003); // RangeValuePattern
        const bar = take();
        const value = new Float64Array(1), index = new Int32Array(1);
        const bounds = new Int32Array(4), cursor = new Int32Array(2);
        let grid: ReturnType<typeof measure> | undefined;

        // GetBoundingRectangles is a SAFEARRAY of (x, y, width, height)
        // per visible line. Use both ends to allow fractional DPI scaling.
        // Never request the text of the terminal or its history.
        function measure(rows: number, columns: number) {
            const keep = objects.length;
            try {
                call(text, 6, result); // GetVisibleRanges
                call(take(), 4, result, 0); // GetElement
                call(take(), 10, result); // GetBoundingRectangles
                const rects = read.ptr(ptr(result)) as Pointer;
                if (!rects) return;
                function at(i: number) {
                    index[0] = i;
                    check(array.SafeArrayGetElement(rects, index, value));
                    return value[0]!;
                }
                try {
                    check(array.SafeArrayGetUBound(rects, 1, index));
                    const last = index[0]!;
                    if (last < 3 || last + 1 !== 4 * rows) return;
                    const left = at(0), top = at(1), width = at(2), height = at(last - 2) + at(last) - top;
                    if (width > 0 && height > 0) return { left, top, width, height, rows, columns, bounds: bounds.slice() };
                } finally { array.SafeArrayDestroy(rects); }
            } finally { release(keep); }
        }

        function sample(mouse: boolean) {
            call(bar, 6, value); // CurrentMaximum
            const maximum = value[0]!;
            call(bar, 4, value); // CurrentValue
            const scroll = Math.max(0, Math.round(maximum - value[0]!));
            if (!Number.isFinite(scroll)) throw new Error("Invalid terminal scroll offset");
            if (!mouse || win.GetForegroundWindow() !== window) return { scroll };
            call(pane, 26, focus); // CurrentHasKeyboardFocus
            if (!focus[0] || !win.GetCursorPos(cursor)) return { scroll };
            const { rows, columns } = process.stdout;
            call(pane, 43, bounds); // CurrentBoundingRectangle
            if (!grid || grid.rows !== rows || grid.columns !== columns || bounds.some((n, i) => n !== grid!.bounds[i])) {
                grid = measure(rows, columns);
            }
            if (!grid) return { scroll };
            const x = Math.floor((cursor[0]! - grid.left) * columns / grid.width);
            const y = Math.floor((cursor[1]! - grid.top) * rows / grid.height);
            // A native selection started above the app must stay native when
            // it crosses the menu. The same applies to a drag out of the app.
            const down = win.GetAsyncKeyState(1) < 0;
            return { scroll, pointer: { x, y, down } };
        }
        return { sample, close };
    } catch (error) {
        close();
        throw error;
    }
}
