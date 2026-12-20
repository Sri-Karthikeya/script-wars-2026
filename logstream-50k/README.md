# LogStream 50K

A log inspector in plain HTML, CSS and JavaScript. It holds 50,000 logs in memory, takes in 25 new ones every second, and never has more than 60 `.log-row` elements in the page.

Live site: https://script-wars-2026.vercel.app/logstream-50k

## Demo video

[![LogStream 50K video preview](../sources/previews/logstream-50k.gif)](../sources/logstream-50k.mp4)

Select the preview to open the full recording.

## What it does

- 50,000 starting logs plus 25 per second streaming in
- Pause / Resume for the stream
- Stats bar with Total Logs, Filtered, and DOM nodes (for example `29 / 60`)
- Level filters for INFO, WARN, ERROR and DEBUG. You can select more than one, and the filter applies to new logs too
- Case-insensitive search with a match counter, highlighted text, Next and Previous
- Regex toggle with an error message for invalid patterns
- Auto-scroll that stops when you scroll up, and a Jump to latest button
- Side panel that shows the full message of the selected row
- Small canvas chart of errors and warnings over the last 60 seconds

## Files

- `index.html` page structure
- `style.css` styling, fixed row height
- `script.js` all the logic
- `README.md` this file

## How the code is organised

`script.js` is split into small parts: the data adapter, `getVisibleRange` / `renderWindow` (virtualizer), `rebuildFilteredIndices` (filters), `searchLogs` / `goToMatch` (search), `startStream` / `pauseStream` (stream), and `handleScroll` / `handleUserIntent` / `jumpToLatest` (scrolling).

Three separate lists are kept, so they never get mixed up:

- `logs` has every log and is never filtered or changed
- `state.filtered` has the indexes of logs that pass the level filter
- `rowPool` has the reusable row elements

## Question 01: how are `.log-row` elements updated on scroll?

I reuse a fixed pool. `createRow()` builds a row once, and the pool in `renderWindow()` grows only until it hits `MAX_DOM_ROWS = 60`. Rows are never added or removed while scrolling.

On every scroll event I only call `scheduleRender()`, which uses `requestAnimationFrame` so many scroll events in one frame cause one render. `renderWindow()` then reads `scrollTop` and the viewport height once and calls `getVisibleRange()`. That function works out `start` from `scrollTop / ROW_HEIGHT` minus overscan, and the count is:

```js
Math.min(wanted, MAX_DOM_ROWS, total - start)
```

Each pool row is then pointed at `logs[filtered[start + i]]`, its text is updated with `textContent`, and it is moved with `translateY(pos * ROW_HEIGHT)`. Rows not needed are hidden with `display: none`. A full-height spacer (`filtered.length * ROW_HEIGHT`) keeps the scrollbar correct.

If you zoom out, the viewport fits more rows, so `wanted` goes up, but the `Math.min` with `MAX_DOM_ROWS` and the pool limit in `renderWindow()` keep it at 60 or fewer. `assertDomLimit()` runs after every render and checks this with `console.assert`.

## Question 02: scroll up vs auto-scroll, and how Next Match finds `scrollTop`

**Telling them apart.** Every time my code moves the scroll position it goes through `setScroll()`, which saves the value in `state.progTop`. In `handleScroll()`, if the new `scrollTop` equals `progTop`, it is my own scroll and I ignore it. Real user input is caught separately in `handleUserIntent()`: wheel with `deltaY < 0`, a touch drag downward, and ArrowUp / PageUp / Home. These set `pinned = false` straight away and show the Jump to latest button. As a fallback, if `scrollTop` goes down without being a programmatic scroll (dragging the scrollbar), it also unpins. When the user scrolls back to within 4px of the bottom, it pins again. While unpinned, new logs are still stored and counted, only the scroll position stays put.

**Next Match with a level filter.** Search runs on `state.filtered`, not on `logs`. `rebuildMatches()` stores positions inside the filtered list in `state.matches`. In `goToMatch()`:

```js
const pos = state.matches[state.cur];
const target = clamp(pos * ROW_HEIGHT - (viewportHeight - ROW_HEIGHT) / 2, 0, maxTop);
```

Because `pos` is a position in the filtered list, and the spacer height is also based on the filtered list, the number is correct whichever levels are on. The match is centred in the view. When the filter changes, `rebuildFilteredIndices()` rebuilds the matches too.

## Security and performance notes

- Log text is only written with `textContent` and text nodes. Highlights are `<mark>` elements made with `createElement`. There is no `innerHTML` anywhere. The generator includes a log with `<img onerror>` to check that it shows as plain text.
- Rows have a fixed height and long messages are cut with an ellipsis, so the scroll maths stays exact. The full message is in the side panel.
- Search input is debounced by 120ms.
- The stream uses one `setInterval`, it is cleared on pause, and `destroyApp()` removes the listeners.

## Run it

Open `index.html` through any static server. The CSS and JS paths are `/logstream-50k/style.css` and `/logstream-50k/script.js`, so the folder is expected to be served at `/logstream-50k/`. Deploy with Vercel.

## Using the provided generator.js

`script.js` has an `adapter` near the top that reads logs from the starter generator and converts them into one format (`id`, `timestamp`, `level`, `source`, `message`).
