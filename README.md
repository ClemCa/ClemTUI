# clemtui

To install dependencies:

```bash
bun install
```

Run the sample in a terminal (Ctrl+C to exit):

```bash
bun run sample.tsx
```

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
