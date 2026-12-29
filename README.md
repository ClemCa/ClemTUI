# clemtui

To install dependencies:

```bash
bun install
```

Run the sample in a terminal (Ctrl+C to exit):

```bash
bun run sample
```

`bun run framerate` fills the terminal with rapidly changing ASCII noise.
The top-left counter shows frames rendered per second over half-second
intervals, independent of the display's refresh rate. Ctrl+C exits.
Redirected output prints just one frame.

To type check:

```bash
bun check
```

Run `bun test` for the test suite.

## Terminal rendering

`CreateTUI(page, props).run()` builds the first frame and listens for resize
and signal updates. Call `stop()` to release the terminal. Use Ctrl+C to stop
an interactive session. Avoid writing to stdout while the app owns the screen.

The renderer reads `process.stdout.columns` and `rows` each frame, falling
back to 80 × 24. It measures text in terminal cells, then queues box and text
commands with their clipping bounds. Once traversal finishes, the drawer
composes the frame in ascending `z` order. Later commands win ties.
Boxes without a background leave the interior transparent.

Interactive terminals use the alternate screen and redraw changed rows.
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
