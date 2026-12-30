# clemtui

ClemTUI builds terminal interfaces with TypeScript, JSX and signals. Use Bun
1.5 or later for the image decoder and embedded pseudoterminals.

To install dependencies:

```bash
bun install
```

Explore the built-in controls with `bun run gallery`. Use Tab and Shift+Tab
to move focus, Left/Right to change tabs, Up/Down to move between rows, and Enter or Space
to activate an item. Try filtering **Tasks**, expanding **Form → Advanced**,
or opening **Menu → Commands**. Ctrl+C exits.

Run `bun run media` to compare a color image with its ASCII rendering. Try
`bun run media --high-res` for [native pixels](#high-resolution-images), or
`bun run media --high-res ./photo.jpg` for a local file. Press `h` to toggle
high resolution, Left/Right to try the three fits, Tab to enter the embedded
gallery, and Shift+Tab to return.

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
| `Image`, `ASCII` | [Render an image](#images) with half blocks, native pixels (`Image highRes`) or a character ramp. Both accept `src`, `fit`, `alt` and `onError`. |
| `Terminal` | [Run a program in a pane](#embedded-terminals) with its own screen, cursor, scrollback and input. |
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
bubble to enclosing clickable regions. `onWheel` receives −1 or +1 and
the pointer coordinates. Text inputs support Home, End, Backspace, Delete,
Ctrl+A/E, Ctrl+U/K and bracketed
paste. Masking only changes what appears on screen.

## Sizing

`<horizontal>`, `<vertical>`, `<box>`, `<clickable>`, `<absolute>`, `Panel`,
`Dialog`, `ScrollBox`, `Image`, `ASCII` and `Terminal` accept `SizeProps`.
Choose independently for each axis:

- **Hug:** omit the size to measure the content.
- **Cells:** `width={24}` or `height={6}` includes the element's own border and padding.
- **Percent:** `flexWidth={25}` or `flexHeight={50}` uses the space offered
  by the parent, inside its border and padding. Percentages are clamped to
  0–100 and rounded down to whole cells. TypeScript rejects `width` with
  `flexWidth` and `height` with `flexHeight`.

Add `expand={{ width: true, height: true }}` on either or both axes with
any of those bases. A row shares leftover width, and a column shares
leftover height. The stack first measures all bases and gaps, then divides
positive space equally among expanding children, giving any extra cells to
earlier ones. The other axis can expand to the full available size. Overflow
is clipped. Use a zero base for an equal split regardless of content.

```tsx
<horizontal gap={1} height={8}>
    <box flexWidth={25} flexHeight={100}><text>Files</text></box>
    <box width={0} expand={{ width: true, height: true }}><text>Preview</text></box>
</horizontal>
```

In an 80-column parent this gives 20 columns to Files, one to the gap and
59 to Preview. Percentages use the available size before gaps. A hugging
parent offers its own available space before measuring its children.

Some containers have their own defaults:

- Absolute children take no space in a stack. Omitted or expanded dimensions
  reach the parent's edge from `x`, `y`.
- Empty clickables and terminals fill the available space on unspecified axes.
- `Dialog` defaults to 42 columns, capped at the terminal width.
- `ScrollBox height={5}` shows five content rows plus one indicator row.
  `flexHeight` and expansion size the entire pane, including the indicator.
  Page Up/Down use the visible content height.

## Images

Use `<image>` and `<ascii>` directly or import `Image` and `ASCII`. Both
accept a local path, encoded `Uint8Array`, `ArrayBuffer` or `Blob`, or
`{ width, height, data }` with four bytes per pixel in RGBA order.

```tsx
<horizontal height={10}>
    <image src="photo.jpg" flexWidth={50} flexHeight={100} fit="cover" />
    <ascii src="photo.jpg" flexWidth={50} flexHeight={100} fit="cover"
        ramp=" .:-=+*#%@" color="cyan" />
</horizontal>
```

| `fit` | Result |
| --- | --- |
| `fill` (default) | Center the entire image, preserving proportions and leaving any unused space transparent. |
| `cover` | Preserve proportions and crop the center to fill the rectangle. |
| `stretch` | Scale each axis independently to fill the rectangle. |

With one dimension set, the other follows the image proportions. With
neither set, images fit within the available space up to their natural
size. Layout treats a cell as twice as tall as it is wide. By default,
`Image` draws two color samples per cell with `▀` and `▄`. With `fill`,
it uses fractional blocks along the edges to approximate the margins in
eighths of a column or row. Each partial cell uses one averaged image
color and lets the surrounding background show through. If the image
is half a cell thick or less and both edges fall in the same cell,
`Image` uses a centered line.

`Image` falls back to ASCII on plain output and with `NO_COLOR`. `ASCII`
maps brightness to a printable ASCII `ramp` ordered from dark to light.

Encoded images load asynchronously via `Bun.Image` (including PNG, JPEG
and WebP). Strings are file paths; pass bytes for data you fetched yourself.
Changing `src` discards stale results. A failed load shows `alt` and calls
`onError(error)` once. Encoded inputs are limited to 64 million pixels and
downsampled to at most 2048 pixels per side before rendering.

### High-resolution images

Set `highRes` on `<image>` or `<Image>` to draw actual pixels. Width and
height still count terminal cells. All three `fit` modes work with clipping,
scrolling and overlays.

```tsx
<image src="photo.jpg" highRes width={48} height={14} fit="cover" />
```

| Terminal | Output |
| --- | --- |
| Kitty, Ghostty | Kitty graphics protocol (RGBA) |
| iTerm2, WezTerm | Inline PNG (OSC 1337) |
| Terminals reporting SIXEL support and cell pixel dimensions, including recent Windows Terminal | SIXEL with a 256-color palette. The bottom screen row uses half blocks to prevent scrolling. |

Block rendering and native pixels use the same image center and the terminal's
reported cell size when available. The exact edges of block glyphs depend on
the terminal and font.

The default renderer handles images while waiting for SIXEL support, on
unsupported terminals, in tmux, GNU Screen and embedded `<terminal>` panes.
Plain output and `NO_COLOR` always use ASCII. Native output can send much
more data; visible image areas over 4,194,304 pixels also use the default
renderer.

## Embedded terminals

`<terminal>` and the `Terminal` export start a program in a real Bun
pseudoterminal. Give `command` an executable name or an array of arguments.
For example, this opens a shell appropriate to the host:

```tsx
import { CreateSignal, CreateTUI } from "clemtui";

function Shell() {
    const status = CreateSignal("Ctrl+C: quit");
    const command = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    return () => <vertical>
        <box flexWidth={100} height={0} expand={{ height: true }}>
            <terminal command={command} autoFocus
                onExit={code => { status.value = `Exited: ${code}`; }} />
        </box>
        <text>{status}</text>
    </vertical>;
}

CreateTUI(Shell, {}).run();
```

Commands run with the app's permissions. Use trusted executables; a string
is a single executable path. `cwd` and `env` override the working directory
and inherited environment. The child starts once it has space, resizes in
place, and restarts if `command`, `cwd`, `env` or its component key changes.
Unmounting the pane or stopping the app closes the PTY and stops the child.
The last screen stays visible after `onExit(code)`. Startup errors appear in
the pane and are reported to `onError(error)`.

Click or Tab into the pane. Typing, arrows, Tab, function keys and paste
go to the child. Shift+Tab moves focus back into the parent UI. Ctrl+C
stops the app by default; `captureCtrlC` sends it to the focused child.
Use `onKey` or `navigation` to intercept keys. The wheel scrolls history
unless the child requests mouse events. Child escape sequences are handled
by a local terminal emulator; only the resulting cells are drawn.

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
