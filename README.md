# clemtui

To install dependencies:

```bash
bun install
```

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
Border and background colors accept the eight basic ANSI names or `#RRGGBB`.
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
