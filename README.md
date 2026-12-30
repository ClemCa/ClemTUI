# ClemTUI

ClemTUI is a TypeScript library for building interactive terminal apps with
[Bun](https://bun.com/). Write the layout in JSX, bind signals to the parts
that change, and use the same controls with the keyboard or mouse. ClemTUI
has its own JSX runtime, so you don't need React or a build step.

![Night Market, a task planner with a sortable table, crew filter and progress bar](https://raw.githubusercontent.com/ClemCa/ClemTUI/main/docs/night-market.png)

*Night Market, the [sample app](https://github.com/ClemCa/ClemTUI/blob/main/sample.tsx). Run it with `bun run sample` from a clone.*

[Quick start](#quick-start) · [Demos](#demos) · [Signals](#components-and-signals) · [Layout](#layout) · [Controls](#built-in-controls) · [Input](#keyboard-and-mouse) · [Images](#images) · [Terminals](#embedded-terminals)

## Quick start

Use **Bun 1.5 or later**. In an empty directory, run:

```sh
bun init --minimal -y
bun add clemtui
```

In an existing Bun project, just run `bun add clemtui`. Save this as `app.tsx`:

```tsx
/** @jsxImportSource clemtui */
import { Button, CreateSignal, CreateTUI, Panel } from "clemtui";

function Counter() {
    const count = CreateSignal(0);
    return () => <Panel title="Counter">
        <text>Count: {count}</text>
        <horizontal gap={1}>
            <Button onClick={() => { count.value++; }}>Add one</Button>
            <Button onClick={() => { count.value = 0; }}>Reset</Button>
        </horizontal>
    </Panel>;
}

CreateTUI(Counter, {}).run();
```

```sh
bun run app.tsx
```

Press **Enter** to add one. Press **Tab**, then **Enter** to reset. You can
also click either button. **Ctrl+C** exits and restores the terminal.

### Run in a local window

To keep earlier terminal output visible, replace the last line of the counter
example with:

```tsx
CreateTUI(Counter, {}, { localHeight: 6 }).run();
```

Start on a fresh line. The window uses the full terminal width and up to six
rows starting on that line. If there's too little space below the cursor, the
terminal scrolls just enough to make room. Updates and scrolling inside the
app reuse those rows. Stopping clears them and puts the cursor back at the
start of the window.

In Windows Terminal, move the pointer above or below the window to scroll
history or select shell output. Move back over the visible rows to use the
app's controls. A drag stays with the shell or app that received the press.
While you scroll, ClemTUI keeps the last frame sent to the terminal and
updates only visible rows. Hidden rows catch up when they reappear.

ClemTUI uses Windows UI Automation to measure the focused pane and its
scroll offset. It never requests the text of your shell history. If those
measurements are unavailable, including in other terminals and over SSH,
use the keyboard for the app. The terminal keeps its normal mouse selection
and scrolling, and updates go to the live buffer.

For a command that prints a result and returns to the shell, use `printOnce`:

```tsx
CreateTUI(() => <text bold>Build complete</text>, {}, { localHeight: 1, printOnce: true }).run();
```

This prints one text frame to normal scrollback and disposes the page immediately.
It preserves terminal text styles and never reads input, hides the cursor or
starts a resize listener. Use the terminal's own selection to copy the output.
The frame is clipped to the available width and height.

`localHeight` must be a positive integer. The window shrinks to fit a shorter
terminal and grows back toward the requested height on resize. Use
`flexHeight={100}` to fill the window; `process.stdout.rows` still reports the
physical terminal height.

When a terminal rewraps lines on resize, it can move old output into
scrollback. For example, narrowing a tmux pane can push the top of a local
window into history. ClemTUI leaves that history intact.

### Project-wide JSX

The first line of `app.tsx` selects ClemTUI for that file. To use it in
every `.tsx` file, merge these options into `tsconfig.json` and omit the
`@jsxImportSource` comment:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "clemtui",
    "types": ["bun"]
  }
}
```

The package ships TypeScript and TSX source. `bun init --minimal` sets up
Bun's types. If your project doesn't have them, run `bun add -d @types/bun`.
Keep any other entries you need in `types`. Run `bun check` to type-check.

## Demos

The demos live in the repository. To try them without creating an app:

```sh
git clone https://github.com/ClemCa/ClemTUI.git
cd ClemTUI
bun install --frozen-lockfile
bun run gallery
```

| Command | Try this |
| --- | --- |
| [`bun run gallery`](https://github.com/ClemCa/ClemTUI/blob/main/gallery.tsx) | Switch tabs with Left/Right. Expand **Form → Advanced**, filter **Tasks**, open **Menu → Commands** or drag to select text in **Log**. |
| [`bun run sample`](https://github.com/ClemCa/ClemTUI/blob/main/sample.tsx) | Search and sort the Night Market task list. With a row focused, press Enter to edit or Space to toggle completion. **Crews** shows progress and **Log** records changes for the session. |
| [`bun run media`](https://github.com/ClemCa/ClemTUI/blob/main/media.tsx) | Compare a generated sunset with ASCII art above a live, embedded gallery. Use Left/Right to change the fit, `h` to toggle native pixels, Tab to enter the gallery and Shift+Tab to leave it. |

`bun run media --high-res ./photo.jpg` starts with a local image and requests
native pixels. Omit the path to use the built-in sunset.

## Components and signals

A component can return JSX directly. To keep state between updates, return a
**render function**, as `Counter` does. The outer function runs once per mount
with the initial props. The render function receives the latest props. It can
return an element, a fragment, an array, text, a number or `null`.

Use the second argument to register cleanup for timers, listeners and other
resources:

```tsx
/** @jsxImportSource clemtui */
import { CreateSignal, CreateTUI, type Component } from "clemtui";

const Clock: Component<{ label: string }> = (_, onDispose) => {
    const seconds = CreateSignal(0);
    const timer = setInterval(() => { seconds.value++; }, 1000);
    onDispose(() => clearInterval(timer));
    return ({ label }) => <text>{label}: {seconds}s</text>;
};

CreateTUI(Clock, { label: "Elapsed" }).run();
```

Removing a component, changing its key or stopping the app runs its cleanup.
For a component that returns JSX directly, cleanup also runs before the next
execution. Use a stable `key` on siblings that can reorder. Without a key,
ClemTUI matches siblings by type and position.

### What updates?

Where you read a signal determines how much work a change triggers:

| Expression | When `count` changes |
| --- | --- |
| `<text>{count}</text>` | Updates the text binding. Direct bindings also work in props, including nested values such as a border color. |
| `<text>{() => count.value * 2}</text>` | Re-evaluates the callback for that part of the text. |
| `<text>{count.value * 2}</text>` | Re-runs the component's render function because it read `.value` while rendering. |

Write a primitive with `count.value++` or `SetSignal(count, 5)`. Use `.value`
for boolean tests and strict comparisons: the signal handle itself is an object.
For records, arrays, maps and sets, pass a replacement to `SetSignal`.

```ts
import { CreateSignal, SetSignal } from "clemtui";

const build = CreateSignal({ id: 12, status: "running" });
const label = build.id.derived(id => `Build #${id}`);
SetSignal(build, { id: 12, status: "done" });
```

`label` follows just the `id` field, so changing `status` leaves it alone.
`build.derived(fn)` observes the whole record. If your data has a field named
`derived`, use `DerivedSignal(build, fn)` instead.

Derived signals are read-only. They cache their result, track other signals
read in the calculation and skip downstream updates when the result is
`Object.is`-equal. Synchronous writes batch together; a read between writes
sees the latest value. Create a derivation once in setup to share it across
renders.

## Layout

Use `<vertical>` for a column and `<horizontal>` for a row. Both accept
`gap`, `padding` and `align`. A stack lays out fragment children individually.

```tsx
/** @jsxImportSource clemtui */
import { CreateTUI, Panel } from "clemtui";

function Workspace() {
    return <horizontal gap={1} height={8}>
        <Panel title="Files" flexWidth={25} flexHeight={100}>
            <text>app.tsx</text>
        </Panel>
        <Panel title="Preview" width={0} expand={{ width: true, height: true }}>
            <text color="green">Ready</text>
        </Panel>
    </horizontal>;
}

CreateTUI(Workspace, {}).run();
```

At 80 columns, **Files** gets 20, the gap takes one and **Preview** gets 59.

### Sizing

Choose a base size independently on each axis:

- **Hug:** omit the dimension to measure the content.
- **Cells:** `width={24}` or `height={6}` includes borders and padding.
- **Percent:** `flexWidth={25}` or `flexHeight={50}` uses the space offered by
  the parent, inside its border and padding, before gaps. Percentages are
  clamped to 0–100 and rounded down to whole cells. TypeScript rejects `width`
  with `flexWidth`, or `height` with `flexHeight`.

Add `expand={{ width: true }}`, `expand={{ height: true }}` or both to any
base. A row shares leftover width and a column shares leftover height. After
measuring the bases and gaps, the stack divides spare cells equally among
expanding children, giving any remainder to earlier children. Use a zero
base for an equal split regardless of content. On the other axis, expansion
fills the available space. Overflow is clipped.

`SizeProps` applies to the stacks, `<box>`, `<clickable>`, `<absolute>`,
`Panel`, `Dialog`, `ScrollBox`, `Image`, `ASCII` and `Terminal`. A few
components have special defaults:

- Empty clickables and terminals fill unspecified dimensions.
- `Dialog` defaults to 42 columns, capped at the terminal width.
- `ScrollBox height={5}` shows five content rows plus one indicator row.
  `flexHeight` and expansion size the whole pane, including the indicator.
- Images infer missing dimensions from the source proportions.

### Layers, borders and text

| Element | Behavior |
| --- | --- |
| `<screen>` | Overlays children. Set `align={{ horizontal: "center", vertical: "middle" }}` to center them. Higher `z` draws on top; later siblings win ties. |
| `<absolute>` | Positions children at `x`, `y` relative to the parent's content origin. Takes no space or gap in a stack. Omitted dimensions reach the parent's edge. |
| `<horizontal>`, `<vertical>` | Align along the stack with `left`, `center`, `right` or `top`, `middle`, `bottom`, respectively. |
| `<box>` | Wraps one element. Use `border={{ type: "round", color: "cyan" }}` and `background={{ color: "black" }}`. Borders can be `line` (default), `round`, `double` or `bold`. The interior is transparent by default. |
| `<text>` | Wraps by terminal cell width, respects line breaks and keeps grapheme clusters intact. Supports `color`, `background`, `bold`, `underline` and `inverse`. |
| `<selectable>` | Enables [text selection](#text-selection) across its descendants without changing their layout. |

Stacks and boxes accept `padding={1}` or an object such as
`padding={{ horizontal: 2, vertical: 1, bottom: 0 }}`. Individual edges
override their axis. Colors accept `#RRGGBB` or `black`, `red`, `green`,
`yellow`, `blue`, `magenta`, `cyan` and `white`. Use style props for color;
`<text>` strips ANSI escapes.

## Built-in controls

Import components by name from `clemtui`. For initial state, use
`defaultValue`, `defaultChecked` or `defaultOpen`. For controlled state, pass
`value`, `checked` or `open` and update it in `onChange`. The caller owns
writes even when the value is a signal.

```tsx
/** @jsxImportSource clemtui */
import { Button, Checkbox, CreateSignal, CreateToasts, CreateTUI, Panel, TextInput } from "clemtui";

function Settings() {
    const name = CreateSignal("demo");
    const tests = CreateSignal(true);
    const { notify, Toasts } = CreateToasts();
    return () => <>
        <screen>
            <Panel title="Project" width={36}>
                <TextInput width="auto" minWidth={8} maxWidth={32} value={name} onChange={s => { name.value = s; }} />
                <Checkbox checked={tests} onChange={v => { tests.value = v; }}>Run tests</Checkbox>
                <Button disabled={!name.value.trim()} onClick={() =>
                    notify(`${name.value}: tests ${tests.value ? "on" : "off"}`, "success")
                }>Apply</Button>
            </Panel>
        </screen>
        <Toasts />
    </>;
}

CreateTUI(Settings, {}).run();
```

| Component | Use |
| --- | --- |
| `Button` | A label or element with `onClick` for keyboard and mouse activation. |
| `Checkbox`, `Switch` | Boolean `checked` state and a text label. |
| `TextInput` | Single-line Unicode editing with `label`, `placeholder`, `width`, `minWidth`, `maxWidth`, `maxLength`, `mask`, `error`, `onSubmit` and `onCancel`. Masking only changes the display. |
| `Slider` | Choose a number with `min`, `max`, `step` and track `width`. Click the track or use Left/Right, Home and End. |
| `Tabs`, `NavigationMenu` | Horizontal or vertical choices. The selected option can provide a `content` panel. |
| `Select`, `RadioGroup` | Dropdown or visible single-choice group. Escape closes an open dropdown. |
| `List`, `MultiSelect` | Arrows browse, Enter or Space selects. `height` limits visible options. `MultiSelect` uses an array of values. |
| `TreeView` | Nested `items` with `id`, `label` and optional `children`. Left/Right collapse and expand branches. `onSelect` receives a leaf ID. |
| `Table` | Give each column a `label`, `width` and optional `right` alignment. Rows have `id` and `cells`. Set `sortable` to activate the headers. |
| `Accordion` | A `title` toggles its children. `defaultOpen` starts expanded. |
| `ScrollBox` | Scroll with the wheel, arrows, Page Up/Down, Home and End. Use `offset` and `onScroll` for controlled scrolling. |
| `Panel`, `Divider`, `StatusBar` | Bordered group with an optional title, horizontal rule and highlighted status text. |
| `Badge`, `Alert` | Labels and messages with a `tone` of `info`, `success`, `warning` or `error`. |
| `ProgressBar`, `Spinner` | Show `value` out of `max` (default 100), or animate a `label` at an `interval` in milliseconds. |
| `Dialog`, `CommandPalette` | Mount beside the main screen. Both contain focus and call `onClose` on Escape. `Dialog` takes `onConfirm`; the palette filters `options` and calls `onSelect`. |
| `Toast`, `CreateToasts()` | Mount a keyed message or a shared `<Toasts />` queue. `notify(message, tone, duration)` returns an ID for `dismiss(id)`. Click to dismiss. The default is 3,000 ms; zero keeps it visible. |
| `Image`, `ASCII`, `Terminal` | [Show an image](#images) or [run a program in a pane](#embedded-terminals). |

`TextInput` defaults to 22 cells. Set `width="auto"` to fit the displayed text
or empty field's placeholder, plus one cell for the caret. `minWidth` and
`maxWidth` bound the inner width. At the maximum, the text scrolls horizontally.
For a resizable panel, pass its available width minus three cells for the focus
marker and brackets as a reactive `maxWidth`.

Choice controls accept `options` as strings or `{ value, label, disabled?, content? }`
objects with unique string values. Each group is one Tab stop. `onNavigate`
reports previews, `onChange` reports selection changes and `onSelect` reports
activation, including a click on the current selection. Hovering alone previews
an option and leaves the current tab or menu panel open.

## Keyboard and mouse

**Tab** and **Shift+Tab** cycle through visible, enabled controls. `autoFocus`
sets a preference when there's no retained focus. A modal keeps focus inside
it and restores the previous control when possible.

Controls handle arrows locally first. An unhandled Left/Right moves to a
control sharing a row. Up/Down prefer the same column and can move diagonally.
Both axes wrap. In a `TextInput`, holding an arrow stops at the end of the
field. Release and press again to leave. Home/End, Backspace/Delete, Ctrl+A/E,
Ctrl+U/K and bracketed paste are supported.

### Text selection

Wrap the text you want users to select in `<selectable>`. For example, this
lets a drag span several log entries while leaving the heading and scroll
indicator out:

```tsx
<vertical>
    <text bold>Build log</text>
    <ScrollBox height={5}>
        <selectable>
            {entries.map(line => <text key={line}>{line}</text>)}
        </selectable>
    </ScrollBox>
</vertical>
```

Drag with the left mouse button, starting on visible text. The nearest
`<selectable>` around that text owns the drag. The highlight skips sibling
and nested selections, covered text, borders, padding, images and embedded
terminal cells. A click still activates a control; a drag suppresses `onClick`.

**Ctrl+C** copies the selection using the terminal's OSC 52 clipboard support
and clears the highlight. **Escape** or a new click clears it without copying.
For terminals that block clipboard writes, or to use the text in your app,
pass an `onSelect` callback, for example `onSelect={text => { selected.value = text; }}`.
It fires once on release with plain text in screen order, joining selected
rows with `\n`.

### Custom controls

- Use `<clickable focusable>` to join keyboard navigation. Return `true` from
  `onKey` to consume an event. Unhandled keys bubble to enclosing clickables.
- `KeyEvent` has `key`, `held` and optional `text`, `ctrl`, `alt`, `shift`.
  On terminals without explicit repeat reports, identical navigation keys
  less than 85 ms apart count as held.
- Override individual moves with `navigation={{ right: handler }}`. The keys
  are `left`, `right`, `up`, `down`, `tab` and `shiftTab`. A handler replaces
  local handling for that key, including `onKey`. Return `false` to pass it
  up; any other return consumes it. Set `navigationOrigin` on an active child
  to align moves with that row or tab.
- `onPress` and `onRelease` fire on the visible target under the left mouse
  button. Clicking the same target fires `onClick` with `duration` in
  milliseconds. Coordinates are zero-based: `x`, `y` in the app window and
  `localX`, `localY` within the target. `onWheel` receives −1 or +1 and the
  pointer event.
- `onHoverEnter`, `onHover` and `onHoverLeave` follow the visible target,
  even when a redraw moves it under a stationary mouse. `onPointerMove` fires
  only on actual motion between cells. `focusOnHover` moves focus on motion.
  Text editors get first chance to handle typing and navigation.

Mouse input needs a terminal with SGR mouse support. A [local window](#run-in-a-local-window)
also needs cursor position reports and access to the pane's viewport to
limit mouse input to its own rows. Keyboard input works without them.
Painted cells block earlier targets; transparent box interiors let clicks
through.

## Images

Use `<image>` and `<ascii>` directly or import `Image` and `ASCII`.
The media demo shows both above another ClemTUI app running in a terminal pane:

<img src="https://raw.githubusercontent.com/ClemCa/ClemTUI/main/docs/media.png" alt="A sunset rendered with native graphics and ASCII, with an interactive component gallery below" width="600">

```tsx
/** @jsxImportSource clemtui */
import { CreateTUI } from "clemtui";

function Pictures() {
    return <horizontal height={12}>
        <image src="photo.jpg" highRes fit="cover" flexWidth={50} flexHeight={100} />
        <ascii src="photo.jpg" fit="cover" flexWidth={50} flexHeight={100}
            ramp=" .:-=+*#%@" color="cyan" />
    </horizontal>;
}

CreateTUI(Pictures, {}).run();
```

`src` accepts a local file path, encoded `Uint8Array`, `ArrayBuffer` or `Blob`,
or `{ width, height, data }` with four bytes per pixel in RGBA order. Pass
bytes for images you fetch yourself. A failed load shows `alt` and calls
`onError(error)` once. Changing `src` discards stale results.

| `fit` | Result |
| --- | --- |
| `fill` (default) | Center the entire image, preserve proportions and leave unused space transparent. |
| `cover` | Fill the rectangle, preserve proportions and crop equally from opposite edges. |
| `stretch` | Scale each axis independently to fill the rectangle. |

Layout estimates a 1:2 cell aspect ratio. Color rendering uses the terminal's
reported cell size when available. `Image` draws two colors per cell with
`▀` and `▄`. With `fill`, fractional blocks approximate the four edges in
eighths of a cell. Each partial cell uses one averaged image color so the
background can show through. Very thin images use a centered line. Exact
glyph widths depend on the terminal and font.

`ASCII` maps brightness to a printable `ramp` ordered from dark to light.
`Image` uses ASCII for plain output and with `NO_COLOR=1`.

### High-resolution images

Set `highRes` on `<image>` or `<Image>` to request native pixels. Dimensions
still count terminal cells. Clipping, scrolling, overlays and all three fit
modes work in either mode.

| Terminal | Native output |
| --- | --- |
| Kitty, Ghostty | Kitty graphics protocol (RGBA) |
| iTerm2, WezTerm | Inline PNG (OSC 1337) |
| Terminals reporting SIXEL support and cell dimensions, including recent Windows Terminal | 256-color SIXEL. The bottom screen row uses blocks to prevent scrolling. |

Unsupported terminals, tmux, GNU Screen and embedded panes fall back to
blocks. The same applies while waiting for SIXEL support or when a visible
image exceeds 4,194,304 pixels. Encoded images such as PNG, JPEG and WebP
load asynchronously through `Bun.Image`, with a 64-million-pixel input limit
and a maximum decoded size of 2048 pixels per side.

## Embedded terminals

`<terminal>` (also exported as `Terminal`) runs a program in a real
pseudoterminal. This example opens a shell and keeps its last screen visible
after it exits:

```tsx
/** @jsxImportSource clemtui */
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

Use trusted commands: the child runs with your app's permissions. A string is
one executable path. Pass arguments as an array, for example
`command={["git", "status", "--short"]}`. There is no implicit shell.
`cwd` and `env` override the working directory and inherited environment.

The child starts when the pane has space. Resizing keeps it running. Changing
`command`, `cwd`, `env` or the component key starts a new session. Unmounting
the pane or stopping the app closes the PTY and stops the child. Startup errors
appear in the pane and go to `onError(error)`.

Click or Tab into a pane. Typing, arrows, Tab, function keys and paste go to
the child. **Shift+Tab** returns to the parent UI. **Ctrl+C** stops the app
by default; `captureCtrlC` sends it to the focused child. The wheel scrolls
history unless the child requests mouse events. A local terminal emulator
interprets child escape sequences and draws the resulting cells.

## App lifecycle and rendering

`CreateTUI(Page, props, options?)` returns an app. Page props can be plain
values, signals or one signal holding the whole record. By default the app
uses the full alternate screen. Pass `{ localHeight: rows }` for a
[local window](#run-in-a-local-window) on the normal screen.

- `app.run(onError?)` renders the first frame and listens for input, resize
  and signal changes. A rendering or input error stops the app before calling
  `onError`. Without a handler, the error is thrown.
- `app.stop()` releases the terminal and disposes mounted components.
- `app.mousePosition` holds the last reported `{ x, y }` while tracking is
  active and is `undefined` before the first report.

One interactive app owns the terminal at a time. Avoid writing to
stdout while it's running. The renderer caches layout measurements and
compares frames to limit terminal writes. Resize refreshes components and
bindings, including reads of `process.stdout.columns` and `process.stdout.rows`.
Dimensions default to 80 × 24 when unavailable.

`NO_COLOR=1` disables color. Redirecting stdout or setting `TERM=dumb` produces
plain-text snapshots without cursor controls.

## Development

From a clone, run `bun check` and `bun test`. The tests include real child
processes and pseudoterminals. The [public exports](https://github.com/ClemCa/ClemTUI/blob/main/index.ts)
and [JSX definitions](https://github.com/ClemCa/ClemTUI/blob/main/jsx-runtime.ts)
list the available types and props.

Two stress tests are included:

- `bun run framerate` splits full-screen ASCII noise into nested components
  down to one signal and text element per cell. `bun run framerate --flat`
  draws the same workload in one text element. The counter measures rendering
  throughput over half-second intervals.
- `bun run bounce` starts with eight overlapping widgets and doubles the
  count every five seconds. At 1 FPS or below it restores the terminal and
  reports the final count, frame rate and elapsed time.

Ctrl+C stops either benchmark. Redirecting output prints one frame.

## License

[GLWTS](LICENSE) (Good Luck With That Shit Public License).
