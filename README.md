# clemtui

To install dependencies:

```bash
bun install
```

Explore the built-in controls with `bun run gallery`. Use Tab and Shift+Tab
to move focus, arrows to change tabs or navigate a group, and Enter or Space
to activate an item. Try filtering **Tasks**, expanding **Form → Advanced**,
or opening **Menu → Commands**. Ctrl+C exits.

Run the simulated build monitor in a terminal (Ctrl+C to exit):

```bash
bun run sample
```

Click a stage to inspect its command and live progress. The build continues
behind the dialog. Click **Close** or anywhere outside it to return. Use
**Pause**/**Resume** to control the timer or **Restart** to start a new build.

`bun run framerate` stress-tests nested components and derived signals with
full-screen ASCII noise. Each `Split` component divides its text into two
reactive halves, alternating horizontal and vertical layouts until each
terminal cell has a single-character signal and its own `<text>` element.
`bun run framerate --flat` renders the same workload in one `<text>` element
for comparison.

The top-left counter measures rendering throughput over half-second intervals,
independent of the display's refresh rate. Ctrl+C exits. Redirected output
prints just one frame.

To type check:

```bash
bun check
```

Run `bun test` for the test suite.

## Writing components

Use `"jsx": "react-jsx"` and `"jsxImportSource": "clemtui"` in `tsconfig.json`.
Save this example as a `.tsx` file and run it with Bun:

```tsx
import { Button, Checkbox, CreateTUI, Panel, TextInput, useSignal, useToasts } from "clemtui";

function Settings() {
    const name = useSignal("demo");
    const tests = useSignal(true);
    const { notify, toasts } = useToasts();
    return <>
        <screen>
            <Panel title="Project" width={36}>
                <TextInput value={name} onChange={s => { name.value = s; }} />
                <Checkbox checked={tests} onChange={v => { tests.value = v; }}>Run tests</Checkbox>
                <Button disabled={!name.value.trim()} onClick={() => notify(`Saved ${name}`, "success")}>
                    Save
                </Button>
            </Panel>
        </screen>
        {toasts}
    </>;
}

CreateTUI(Settings, {}).run();
```

Function components take typed props, including `children`. Import `Children`
for arbitrary content or `Component<Props>` to type a component. Components
can return elements, fragments, arrays, strings, numbers, or `null`. Stacks
lay out fragment children individually. Sibling screens can overlap.

Call hooks at the top level, in the same order on every render:

- `useSignal(initial)` retains a writable signal for this instance.
- `useState(initial)` returns a plain value and a stable setter. The setter
  accepts a replacement or a function of the previous value.
- `useRef(initial)` retains a mutable `.current` without scheduling updates.
- `useMemo(fn, deps)` caches a result; `useCallback(fn, deps)` retains a
  function. Dependencies compare with `Object.is`. Use `signal.value` to
  depend on the primitive value, or `.derived()` for reactive calculations.
- `useEffect(setup, deps)` runs after tree reconciliation. Return a cleanup
  function to run before the next setup and on removal or app shutdown.
  `[]` runs once per mount; omitting dependencies runs after each execution.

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
| `Toast`, `useToasts()` | Render one keyed message or mount the hook's `toasts` beside the main screen. `notify(message, tone, duration)` returns an ID for `dismiss(id)`. Click to dismiss; duration 0 keeps it visible. |

Choice controls take `options` as strings or `{ value, label, disabled?, content? }`
objects with unique string values. `onNavigate` reports cursor movement,
`onChange` reports selection changes and `onSelect` reports activation even
when the selection stays the same. For example:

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
`app.mousePosition` holds the last reported zero-based `{ x, y }` while
tracking is active and is `undefined` before the first report.

Painted cells block earlier targets; transparent box interiors let clicks
through. Mouse reporting requires an interactive terminal with SGR mouse support.
