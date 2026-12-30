# ClemTUI feature checklist

ClemTUI is a TypeScript framework for building interactive terminal applications.
The first milestone is a searchable task list that works with just a keyboard.
Later milestones cover richer applications and optional terminal capabilities.

## 1. First usable release

### TypeScript application API

- [ ] Start an app with a root view, initial state, and configurable input and output streams.
- [x] Give components typed props, events, and local state.
- [x] Compose built-in and custom components through the same public API.
- [x] Preserve state across renders and list reordering with stable component keys.
- [x] Run setup on mount and clean up timers, listeners, and pending work on unmount.
- [ ] Expose an exit method and return the app result to the calling program.

### Terminal lifecycle

- [ ] Detect interactive input and output; offer plain text output for pipes and CI.
- [ ] Read terminal dimensions at startup and recompute layout on resize.
- [ ] Enable raw input and manage cursor visibility and the alternate screen.
- [ ] Restore prior terminal settings after exit, interruption, or an uncaught error.
- [ ] Support Node.js on Windows, macOS, and Linux; document tested terminals.

### Rendering and text

- [ ] Represent a frame as a grid of cells with text, foreground, background, and attributes.
- [ ] Measure grapheme clusters in terminal columns, including combining marks, CJK, and emoji.
- [ ] Wrap, clip, and truncate text without splitting graphemes or leaving half a wide character.
- [ ] Treat untrusted text as content so embedded terminal control sequences cannot run.
- [ ] Batch state updates into frames and write only changed regions.
- [ ] Clear stale cells when content shrinks and support a full redraw after resize.

### Layout and styling

- [x] Arrange children in rows and columns with gaps, padding, borders, and alignment.
- [x] Support fixed sizes, content sizing, percentages of the parent, and expansion into remaining space.
- [ ] Support minimum and maximum dimensions.
- [ ] Define how overflow is clipped or scrolled when the terminal gets too small.
- [x] Support foreground and background colors, bold, underline, and inverse text.
- [ ] Adapt colors to terminal capabilities and respect `NO_COLOR`.
- [x] Provide visible focus, selection, disabled, and error states that work without color.

### Keyboard input and focus

- [x] Decode UTF-8 input, named keys, modifiers, and escape sequences across stream chunks.
- [x] Distinguish a standalone Escape press from the start of a key sequence.
- [ ] Route input to the focused component, then let parent and app shortcuts handle unused keys.
- [x] Move focus with Tab and Shift+Tab; recover focus when a component disappears.
- [x] Handle bracketed paste as text so pasted shortcuts cannot trigger actions.
- [ ] Define interrupt behavior for Ctrl+C and allow apps to handle cancellation.

### Starter components

- [ ] **Text and box:** styled spans, wrapping, borders, and nested layouts.
- [x] **Text input:** cursor movement, insertion, deletion, paste, submit, and cancel.
- [x] **List:** active row, selection, scrolling, page navigation, and an empty state.
- [x] **Button and checkbox:** keyboard activation, disabled state, and change events.
- [ ] **Status line:** current state, errors, and shortcuts relevant to the focused component.

### Testing and developer experience

- [ ] Run views against an in-memory terminal with configurable dimensions and color support.
- [ ] Simulate key presses, paste, resize, and exit; assert rendered cells and focus.
- [ ] Test raw mode, terminal restoration, and input decoding in a real pseudoterminal.
- [ ] Ship TypeScript declarations, a quickstart, and a runnable example.

### First milestone: searchable task list

Use this example as the acceptance test for the first release:

- [x] Type to filter tasks, Tab into the results, move with arrow keys, and press Space to toggle a task.
- [x] Keep the active task visible while scrolling and preserve its identity when filtering.
- [x] Show a useful empty state when no tasks match; Escape clears the filter.
- [ ] Keep the view usable at 40 × 10 columns and after resizing back to 120 × 30.
- [ ] Show focus and completion with color disabled, and print a readable list when piped.
- [ ] Exit with Ctrl+C and verify that the shell cursor and input echo are restored.

## 2. Richer applications

### Interaction and navigation

- [ ] Bind named commands to configurable shortcuts and generate help from active bindings.
- [ ] Add mouse clicks, wheel scrolling, dragging, and hit testing within scrolled regions.
- [ ] Support overlays, modal focus containment, dismissal, and focus restoration.
- [ ] Add a command palette with search, keyboard navigation, and disabled commands.

### Components and forms

- [ ] **Forms:** labels, validation, inline errors, submission, and focus on the first invalid field.
- [ ] **Inputs:** multiline editor, masked input, radio group, select, and autocomplete.
- [ ] **Data views:** sortable table, expandable tree, tabs, and split panes.
- [ ] **Feedback:** progress bar, spinner, notifications, and confirmation dialog.
- [ ] **Log viewer:** bounded history, search, scrollback, and follow mode.

### Async work and performance

- [ ] Show loading, empty, success, and error states for asynchronous operations.
- [ ] Cancel obsolete requests and prevent late results from replacing newer state.
- [ ] Render only visible rows in large lists and tables.
- [ ] Handle slow output streams without accumulating obsolete frames.
- [ ] Benchmark input latency, frame time, memory, and bytes written for representative apps.

### Themes, accessibility, and tooling

- [ ] Define typed theme values for text, surfaces, borders, focus, selection, and errors.
- [ ] Provide high-contrast and reduced-motion options.
- [ ] Offer a linear output mode for screen readers and terminals with limited cursor control.
- [ ] Route debug logs away from the active display and inspect component bounds and focus.
- [ ] Document custom components, keyboard conventions, and terminal compatibility.

## 3. Optional extensions

- [ ] **Inline mode:** render prompts and live progress within normal shell scrollback.
- [ ] **Shell integration:** suspend and resume the UI around an external editor or subprocess.
- [ ] **Enhanced input:** negotiate extended keyboard protocols and terminal focus events.
- [x] **Images:** render as colored blocks, ASCII or high-resolution pixels (Kitty, inline PNG and SIXEL). Support fill, cover and stretch, with fractional blocks on all four `fill` edges.
- [x] **Embedded terminals:** run interactive programs in resizable panes with their own terminal state.
- [ ] **Rich output:** support hyperlinks with plain text fallbacks.
- [ ] **Clipboard:** allow explicit copy actions with user-controlled terminal integration.
- [ ] **Additional runtimes:** verify Bun and Deno compatibility with the same example and tests.
