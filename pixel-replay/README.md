# PixelReplay

A 16×16 pixel art editor with a proper undo/redo history and a time-lapse replay that redraws your artwork stroke by stroke.

Built with plain HTML, CSS and JavaScript. No libraries, no frameworks. The canvas is 256 real DOM elements (a CSS Grid), not an HTML canvas.

Live site: https://geekhaven-scriptwars-2026.vercel.app/pixel-replay/

## Screenshots

(add screenshots or a screen recording here)

## How to run

The CSS and JS are linked with absolute paths (`/pixel-replay/style.css`) because all the missions are deployed in one Vercel project. So don't double-click `index.html`. Serve the repo root instead:

```
npx serve .
```

then open `/pixel-replay/`. On Vercel it works as is.

## What it does

- 16×16 grid, click to paint, click and drag to paint a line
- 16-colour palette, custom colour picker, eraser, paint bucket and colour picker tool
- Undo and Redo (buttons, Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z)
- Replay: clears the view and redraws every stroke in order at 1×, 2× or 4×, with editing locked
- Clear board (can be undone, and works while a replay is running)
- Autosave: refresh and your artwork, history and settings come back
- Export PNG (crisp 512×512, transparent background)
- Keyboard painting (arrow keys + Space), grid line toggle, optional sound effects (off by default)

## Painting

All pointer listeners are on the grid itself (event delegation). There are no listeners on the 256 cells.

- `pointerdown` starts a stroke, `pointermove` continues it, `pointerup`, `pointercancel` and `lostpointercapture` end it. `endStroke()` can run more than once safely.
- The grid takes pointer capture, so if I release the mouse outside the grid the stroke still ends cleanly.
- Because of capture, moves outside the grid still arrive. `cellAt()` works out the cell from the coordinates and returns `-1` outside. While outside, the stroke pauses. If I come back with the button still held, it continues.
- Fast drags skip cells, so `line()` fills the gap between the last cell and the new one (Bresenham). No holes in lines.
- `touch-action: none` and `user-select: none` on the grid.

## Undo and Redo: data structure

Two stacks, and each item is one transaction:

```js
undoStack = [tx, tx, tx]   // applied, oldest first
redoStack = [tx]           // undone, the next redo is the LAST item
```

A transaction stores only the cells that changed, never a screenshot of the board:

```js
{
  type: "stroke",            // "stroke" | "fill" | "clear"
  tool: "pencil",
  changes: [
    { index: 0, before: null,      after: "#ef7d57" },
    { index: 1, before: null,      after: "#ef7d57" },
    { index: 2, before: "#ffffff", after: "#ef7d57" },
    { index: 3, before: null,      after: "#ef7d57" },
    { index: 4, before: null,      after: "#ef7d57" }
  ]
}
```

- **Undo:** pop from `undoStack`, set every cell back to its `before`, push to `redoStack`.
- **Redo:** pop from `redoStack`, set every cell to its `after`, push to `undoStack`.
- **New edit:** `commit()` pushes to `undoStack` and sets `redoStack = []`. The old redo branch is gone.
- One drag = one transaction. A paint bucket fill = one transaction. Clear board = one transaction.

## Replay: data structure

When I press Replay, `startReplay()` makes a frozen copy of the transactions that are currently applied:

```js
const log = undoStack.map(tx => ({ type: tx.type, changes: tx.changes.map(c => ({ index: c.index, after: c.after })) }));
```

Because it only copies `undoStack`:

- undone strokes are not replayed
- redone strokes are replayed
- if I undo and then paint something new, the discarded branch is gone from the replay too
- the replay ends on exactly the current artwork

Replay only draws on the DOM. It never touches `undoStack`, `redoStack` or `pixels` (the real artwork), so stopping it can't damage anything. When it finishes or is stopped, `renderAll()` redraws the DOM from `pixels`.

Timing is 40 ms, 20 ms or 10 ms per cell at 1×, 2× and 4×, plus a short pause between strokes. Big fills reveal several cells per tick so one fill doesn't take forever.

## Persistence

On every change the app saves this under `pixelreplay-project`:

```js
{ version: 1, undoStack, redoStack, tool, color, speed }
```

The board is not stored. On load it is rebuilt by applying `undoStack` to an empty board. While rebuilding, every `before` value is checked against the real board, and every index and colour is validated. If anything doesn't match (edited or broken data), the save is discarded and I start clean with a message. A running replay is never saved, so a refresh restores the artwork, not an animation.

## README questions

### 1. When I drag across 5 cells, what exact data goes to undoStack? And if the mouse crosses the same cell twice, how is the original colour kept?

Exactly one object is pushed, from `endStroke()` through `commit()`:

```js
{ type: "stroke", tool: "pencil", changes: [
  { index, before, after }, ... one entry per cell ...
] }
```

While dragging, `strokeTo()` calls `touch(i)` for each cell. `touch()` starts with:

```js
if (stroke.seen.has(i)) return;
stroke.seen.add(i);
const before = pixels[i];
```

`stroke.seen` is a `Set` of cells already touched in this stroke. The first visit reads `before` from the board and records it. Any later visit to the same cell returns on the first line, so the original `before` can never be overwritten by the colour we just painted. (Cells where `before === after` are skipped, so nothing useless is recorded.) The stroke is only pushed to `undoStack` once the pointer is released, so a 5-cell drag is one undo step.

### 2. Does replay read from undoStack or a separate log? What happens if I change the speed or press Clear Board during replay?

A separate log. `startReplay()` copies `undoStack` into `log` and the replay only reads that copy (see "Replay: data structure").

**Changing speed:** `step()` paints cells and then schedules the next one with `schedule(CELL_DELAY[speed])`, reading `speed` at that moment. `setSpeed()` also calls `schedule()` straight away while a replay runs, which replaces the waiting timer. So the next cell already uses the new speed, and the replay does not restart.

**Clear Board:** `clearBoard()` calls `cancelReplay()` first. That runs `endSession()`, which does three things: `replayToken++` (invalidates the session), `clearTimeout(replay.timer)` (cancels the waiting timer), and `replay = null`. Even if a callback were somehow already queued, `step(token)` starts with:

```js
if (!replay || replay.token !== token) return;
```

so it does nothing. Then the DOM is redrawn from the real artwork, the board is cleared, and the clear is saved as one transaction. So Undo brings the artwork back.

## Keyboard

| Key | Action |
| --- | --- |
| Ctrl+Z | Undo |
| Ctrl+Y or Ctrl+Shift+Z | Redo |
| P / E / F / I | Pencil / Eraser / Fill / Picker |
| R | Replay or stop |
| 1 / 2 / 4 | Replay speed |
| G | Grid lines on or off |
| Arrow keys, Space | Move and paint on the canvas |

## What I tested

I ran a scripted test of the logic (jsdom, with simulated pointer and key events). All of these passed:

- drag across 5 cells = 1 transaction with 5 changes
- revisiting a cell keeps its original `before`
- fast drag leaves no gaps
- leaving and re-entering the grid mid-drag
- undo and redo, and a new edit clearing the redo branch
- fill is one transaction
- editing is ignored during replay
- speed change and Clear during replay, with no stale painting afterwards
- undo of a clear
- the last replay frame equals the current artwork
- reload restores history and artwork; damaged saved data is rejected
- zero errors thrown

Please still try it in a real browser before submitting.

## Limits

- 16×16 only.
- Storage is `localStorage` (about 5 MB), which is plenty, but a very long session would eventually fill it. If saving fails, the app says so.
- Sound uses the Web Audio API and needs a click to turn on, because browsers require that.

## Files

- `index.html` - structure
- `style.css` - the look
- `script.js` - painting, history, replay, saving, export