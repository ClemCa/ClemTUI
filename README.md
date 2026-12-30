# clemtui

To install dependencies:

```bash
bun install
```

Explore the built-in controls with `bun run gallery`. Use Tab and Shift+Tab
to move focus, Left/Right to change tabs, Up/Down to move between rows, and Enter or Space
to activate an item. Try filtering **Tasks**, expanding **Form → Advanced**,
or opening **Menu → Commands**. Ctrl+C exits.

Run **Night Market**, an in-memory event planner (Ctrl+C to exit):

```bash
bun run sample
```

Search and sort the task table, or switch on **Open only**. Press Down from
a column header to enter the rows, or Up from the first row to return to the
header. Click a row or press Enter to edit it. With the rows focused, use arrows to move and Space
to toggle completion. **New** opens a blank task. **Crews** shows progress
and urgent work; **Log** records your changes. **Commands** opens a searchable
palette with navigation, filter reset and deletion. Changes last for the
session. Wider terminals also show a crew filter and task actions.

`bun run framerate` stress-tests nested components and derived signals with
full-screen ASCII noise. Each `Split` component divides its text into two
reactive halves, alternating horizontal and vertical layouts until each
terminal cell has a single-character signal and its own `<text>` element.
`bun run framerate --flat` renders the same workload in one `<text>` element
for comparison.

The top-left counter measures rendering throughput over half-second intervals,
independent of the display's refresh rate.

`bun run bounce` starts with eight overlapping widgets bouncing off the
terminal edges at different speeds. Each changes its content every second.
The count doubles every five seconds. The benchmark measures completed
frames over intervals of at least one second, including terminal output
backpressure. At 1 FPS or below it restores the terminal and prints the
final widget count, FPS and elapsed time. Ctrl+C stops either benchmark
early. Redirecting output prints one frame.

To type check:

```bash
bun check
```

Run `bun test` for the test suite.

## Writing components

Use `"jsx": "react-jsx"` and `"jsxImportSource": "clemtui"` in `tsconfig.json`.
Save this example as a `.tsx` file and run it with Bun:

```tsx
import { Button, Checkbox, CreateSignal, CreateToasts, CreateTUI, Panel, TextInput } from "clemtui";

function Settings() {
    const name = CreateSignal("demo");
    const tests = CreateSignal(true);
    const { notify, Toasts } = CreateToasts();
    return () => <>
        <screen>
            <Panel title="Project" width={36}>
                <TextInput value={name} onChange={s => { name.value = s; }} />
                <Checkbox checked={tests} onChange={v => { tests.value = v; }}>Run tests</Checkbox>
                <Button disabled={!name.value.trim()} onClick={() => notify(`Saved ${name}`, "success")}>
                    Save
                </Button>
            </Panel>
        </screen>
        <Toasts />
    </>;
}

CreateTUI(Settings, {}).run();
```

Function components take typed props, including `children`. Import `Children`
for arbitrary content or `Component<Props>` to type a component. Components
can return elements, fragments, arrays, strings, numbers, or `null`. Stacks
lay out fragment children individually. Sibling screens can overlap.

Return JSX directly for a simple component. To keep local state, return a
render function. The outer function runs once per mount. Its variables stay
alive through updates, keyed moves and resizes. Use ordinary variables for
bookkeeping and `CreateSignal` for values that should update the display.

The outer function receives initial props. The render function receives the
latest props, and only its reactive reads drive subsequent renders. For a
timer or listener, register cleanup with the second argument to setup:

```tsx
import { CreateSignal, type Component } from "clemtui";

const Clock: Component<{ label: string }> = (_, onDispose) => {
    const seconds = CreateSignal(0);
    const timer = setInterval(() => { seconds.value++; }, 1000);
    onDispose(() => clearInterval(timer));
    return ({ label }) => <text>{label}: {seconds}s</text>;
};
```

Removing the clock, changing its key or stopping the app runs its cleanup.
For a component returning JSX directly, cleanup also runs before the next
execution of that component.

## Built-in components

All components and public prop types are named exports from `clemtui`.
Controls manage their own state by default. Supply `defaultValue`,
`defaultChecked`, or `defaultOpen` for initial state. For controlled state,
pass `value`, `checked`, or `open` and update it in `onChange`. Passing a
signal as a controlled value keeps ownership of writes with the caller.

| Component | Usage |
| --- | --- |
| `Button` | Text or an element as children, `onClick` for keyboard and mouse activation. Use `<Button disabled>Save</Button>` or bind `disabled` to a boolean signal. |
| `Checkbox`, `Switch` | Boolean `checked`, `onChange`, and a label as children. |
| `TextInput` | Single-line Unicode editing with `placeholder`, `width`, `maxLength`, `mask`, `error`, `onSubmit` and `onCancel`. |
| `Slider` | Numeric `min`, `max`, `step`, `width` and `value`. Click the track or use arrows, Home and End. |
| `Tabs`, `NavigationMenu` | Horizontal or vertical navigation. Each option can provide a `content` panel. |
| `Select`, `RadioGroup` | Expandable selector or visible single-choice group. Escape cancels an open selector. |
| `List`, `MultiSelect` | `height` limits visible options. Arrows move the cursor; Enter or Space selects. `MultiSelect` uses an array of values. |
| `TreeView` | Nested `items` with `id`, `label` and optional `children`. Left and Right collapse and expand. |
| `Table` | `columns` specify `label`, cell `width` and optional `right` alignment. Rows have `id` and `cells`. Enable `sortable` to activate headers. |
| `Accordion` | A `title` toggles its children. `defaultOpen` starts expanded. |
| `ScrollBox` | `height` rows of content plus a range indicator. Wheel, arrows, Page Up/Down, Home and End scroll. Use `offset` and `onScroll` for controlled scrolling. |
| `Panel`, `Divider`, `StatusBar` | Bordered group with optional `title`, horizontal rule, and highlighted status text. |
| `Badge`, `Alert` | Short labels and messages. `tone` is `info`, `success`, `warning` or `error`. |
| `ProgressBar`, `Spinner` | Numeric `value` out of `max` (default 100), or an animated `label` with an `interval` in milliseconds. |
| `Dialog`, `CommandPalette` | Mount beside the main screen. Both contain focus and call `onClose` on Escape. Dialogs accept `onConfirm`; the palette filters `options` and calls `onSelect`. |
| `Toast`, `CreateToasts()` | Render one keyed message or create a queue and mount its `<Toasts />` beside the main screen. `notify(message, tone, duration)` returns an ID for `dismiss(id)`. Click to dismiss; duration 0 keeps it visible. |

Choice controls take `options` as strings or `{ value, label, disabled?, content? }`
objects with unique string values. Hover an enabled option to preview it,
then click to confirm. Hovering a tab or menu leaves its current panel open.
Keyboard focus follows the pointer between choice groups, including lists,
tables, trees and dropdowns. Arrow keys continue from the hovered option.
Tab and Shift+Tab move focus normally until the mouse moves again.

A focused text input gets first chance to handle typing, caret movement and
search shortcuts. An unhandled Up, Down, Page Up, Page Down or Enter can
transfer focus to the hovered group. The command palette keeps typing focus
in the search field, so Enter can run the highlighted command.

`onNavigate` reports pointer previews and keyboard navigation. Use `onChange`
for selection changes and `onSelect` for activation, including a click on the
already selected option. Hover alone calls neither `onChange` nor `onSelect`.
For example:

```tsx
<Tabs options={[
    { value: "build", label: "Build", content: <ProgressBar value={75} /> },
    { value: "logs", label: "Logs", content: <ScrollBox height={5}>{lines}</ScrollBox> },
]} />
```

Interactive controls accept `disabled`, `autoFocus`, `color`, `onFocus`,
`onBlur` and `onKey`. Disabled buttons show `×`, skip keyboard focus and
block clicks, including on nested content. Return `true` from `onKey` to consume the event.
Custom controls can use `<clickable focusable onKey={...}>`; unhandled keys
bubble to enclosing clickable regions. `onWheel` receives −1 or +1. Text
inputs support Home, End, Backspace, Delete, Ctrl+A/E, Ctrl+U/K and bracketed
paste. Masking only changes what appears on screen.

## Keyboard navigation

`<clickable focusable>` participates automatically. Tab and Shift+Tab cycle
through visible, enabled controls in layout order. Left/Right only move to
controls that share at least one row with the current control. Up/Down prefer
the same column but can move diagonally. Both axes wrap to the opposite edge
when no eligible control lies in that direction. A modal
keeps navigation inside it.

Controls handle local moves first. Tabs use Left/Right, vertical choices use
Up/Down, and a slider uses Left/Right. At an edge, an unhandled arrow moves
focus. Text inputs move the caret with Left/Right. At either end, release
and press again to leave the field. Holding an arrow stops at the boundary.
A group is one Tab stop.

Every `KeyEvent` includes `held: boolean`. Terminals supporting the Kitty
keyboard protocol can report auto-repeat explicitly. On legacy terminals,
ClemTUI treats identical navigation keys less than 85 ms apart as repeats.
Rapid taps can look like a hold, and a delayed first repeat can look like a
fresh press. Other legacy key events report `held: false`.
For a custom group, set `navigationOrigin` on the active child `<clickable>`
to align moves with that row or tab instead of the center of the whole group.

Use the optional `navigation` prop on a built-in control or a custom clickable.
Its keys are `left`, `right`, `up`, `down`, `tab`, and `shiftTab`. Omit a key
to keep its usual behavior. A supplied handler replaces that key's local
handling, including `onKey`. Returning `false` passes it to the parent and
then automatic navigation. Any other return, including no return, consumes it.

```tsx
import { CreateSignal, type Navigation } from "clemtui";

function PagePicker() {
    const page = CreateSignal(1);
    const navigation: Navigation = {
        left: () => { page.value = page.value === 1 ? 5 : page.value - 1; },
        right: () => {
            if (page.value === 5) return false; // Move focus to the next control.
            page.value++;
        },
    };
    return () => <clickable focusable navigation={navigation}>
        <text>Page {page} / 5</text>
    </clickable>;
}
```

## Signals and component updates

```tsx
import { CreateSignal, CreateTUI } from "clemtui";

const count = CreateSignal(0);

function Counter() {
    const doubled = count.derived(n => n * 2);
    return (
        <clickable onClick={() => { count.value++; }}>
            <text>Count: {count} · Double: {doubled}</text>
        </clickable>
    );
}

CreateTUI(Counter, {}).run();
```

The page and its components stay mounted between frames. The location of a
read determines what runs again:

- `<text>{count}</text>` and `<box width={count} />` bind the signal directly.
  Nested properties such as `border={{ type: "line", color }}` work too.
- `<text>{() => count.value * 2}</text>` tracks reads inside the callback.
  Other expressions in the same text element keep their cached values.
- `<text>{count.value * 2}</text>` evaluates in the component, so changing
  `count` reruns that component. Use `.value` for truthiness and strict equality:
  the signal handle itself is an object.

`count.derived(fn)` returns a read-only signal. The callback receives the
current plain value and tracks any other signals it reads. Readers share a
cached result. Synchronous writes batch together; reading between writes gives
the latest result immediately. An `Object.is`-equal result skips downstream
updates. Each call creates a new handle, so hoist it when a child needs stable
prop identity. Unused derivations release their subscriptions.

`build.id.derived(id => "#" + id)` follows just the `id` field across
`SetSignal(build, nextBuild)` replacements. `build.derived(fn)` observes the
whole record. If the record has a field named `derived`, that field wins;
import `DerivedSignal` and use `DerivedSignal(build, fn)` instead.

Children match by type and `key` within their parent, or by type and position
for unkeyed children. A matched component skips execution when its dependencies
are clean and each prop compares equal with `Object.is`. Removing it releases
its subscriptions. A terminal resize reruns components and bindings so direct
reads of `process.stdout.columns` and `rows` stay current.

## Terminal rendering

`CreateTUI(page, props).run()` builds the first frame and listens for resize
and signal updates. Call `stop()` to release the terminal. Use Ctrl+C to stop
an interactive session. Avoid writing to stdout while the app owns the screen.

The renderer uses terminal dimensions with an 80 × 24 fallback. Layout caches
measurements under the available width and height. When content changes,
remeasurement propagates up until the size stabilizes. Siblings can move
without running their components again.

The drawer receives the full list of clipped commands, including cached ones.
It compares spans of cells in ascending `z` order; later commands win ties.
It keeps covered content current so moving an overlay reveals the latest
values. Boxes without a background leave the interior transparent.

Interactive terminals use the alternate screen. The renderer compares the
byte cost of moving the cursor and rewriting gaps between changed cells.
Changes to click targets alone produce no text output.
`<text>` supports `color`, `background`, `bold`, `underline` and `inverse`.
Colors accept the eight basic ANSI names or `#RRGGBB`.
Set `NO_COLOR=1` to disable colors. Redirecting stdout or setting `TERM=dumb`
produces plain-text snapshots without cursor controls.

## Padding

`<vertical>`, `<horizontal>` and `<box>` accept `padding={1}` for all edges
or `padding={{ horizontal: 2, vertical: 1, bottom: 0 }}`. Individual edges
override their axis. Padding uses terminal cells and sits inside box borders.
Fixed dimensions include padding; automatic dimensions grow to accommodate it.

## Clickable regions

```tsx
<clickable onClick={({ duration }) => { lastClick.value = Math.round(duration); }}>
    <text>Pause</text>
</clickable>
```

`<clickable>` wraps one child and defaults to its measured size. Set `width`
and `height` to override it. Without a child, omitted dimensions fill the
allocated region, so `<absolute>` can position an invisible target.

`onPress` and `onRelease` fire on the visible target under the left mouse button
at each event. Releasing on the pressed target also fires `onClick`, with
`duration` in milliseconds. Events include zero-based `x`, `y` terminal cells
and `localX`, `localY` relative to the target. Use a stable `key` on clickable
items that can reorder between press and release.

`onHoverEnter` fires when the pointer enters a target, `onHover` fires on
entry and movement between cells inside it, and `onHoverLeave` fires when
it leaves. A redraw can change the hovered target under a stationary pointer.
Use `onPointerMove` for previews that should respond only to actual mouse
motion between cells. Redraws, clicks and wheel events don't trigger it.
Set `focusOnHover` on a clickable to focus it or its nearest focusable parent
on movement. Custom editors can set `textInput` to keep typing focus as above.
`app.mousePosition` holds the last reported zero-based `{ x, y }` while
tracking is active and is `undefined` before the first report.

Painted cells block earlier targets; transparent box interiors let clicks
through. Mouse reporting requires an interactive terminal with SGR mouse support.
