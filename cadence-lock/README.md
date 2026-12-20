# CadenceLock

A passphrase lock that checks two things: what you type, and how you type it.

You enroll a passphrase by typing it 3 times. The app saves your typing rhythm. Later, when you unlock, it compares your new rhythm with the saved one and decides to grant or deny access.

Live site: https://script-wars-2026.vercel.app/cadence-lock

Built with plain HTML, CSS and JavaScript. No libraries, no frameworks.

## Demo video

[![CadenceLock video preview](../sources/previews/cadence-lock.gif)](../sources/cadence-lock.mp4)

Select the preview to open the full recording.

## How to run

Open `index.html` in a browser. That's it. For Vercel, upload the folder as a static site, no settings needed.

## How to use

1. **Enroll:** type a passphrase (at least 6 characters) and press Enter. Do it 3 times, same passphrase, same natural pace.
2. **Unlock:** switch to the Unlock tab, type the passphrase, press Enter.
3. Look at the chart, the score and the verdict. Move the tolerance slider to see how it changes the decision.

## What's in it

- Enrollment with 3 runs, saved in `localStorage`
- Unlock mode with a similarity score and an access granted / denied result
- Live chart (the "cadence scope") showing expected vs actual timing for every key gap
- Tolerance slider that changes the result without enrolling again
- Strict and Normalized comparison modes
- Attempt history (last 5 attempts)
- Reset profile button
- Responsive layout, keyboard friendly, no console errors

## Input rules

- Timing uses `performance.now()`, not `Date.now()`.
- Held keys are ignored (`event.repeat`).
- Backspace removes the character and its timestamp together.
- Shift, Caps Lock, Alt etc. are never recorded as characters.
- Paste, drop, cut, copy and right-click are blocked.
- Enrollment rejects a run if there is a pause longer than 1.5 seconds, or if the pace is very different from earlier runs. This keeps one bad run from ruining the profile.

## How the score works

My first version compared each gap as a plain percentage difference. It was unfair, because people vary a lot more on some gaps than others, and it rejected me even when I typed normally. So now the score is measured against **my own natural variation**.

For every key-to-key gap:

1. From the 3 enrollment runs I take the **average** gap (`m`).
2. I measure how much I naturally vary: the average distance of the 3 runs from `m` (called `MAD`).
3. I set a variation scale: `s = max(1.5 × MAD, 25% of m, 40 ms)`. The 25% and 40 ms are minimums, so 3 very similar runs don't make the lock impossibly strict.

When I unlock:

4. For each gap, `z = |actual − m| / s`. This says how many "normal wobbles" away I was.
5. I cap each `z` at 3.5, so one hesitation can't destroy the whole attempt.
6. `D` is the average of all the `z` values.
7. **Score = 100 × e^(−D²/2)**, a number from 0 to 100.

The score depends only on the attempt and the saved profile. It is not affected by the slider.

The settings (1.5, 25%, 40 ms, 3.5) were chosen by testing on simulated genuine and fake typing, not a real user study.

## Tolerance slider

The score says how close I was. The **tolerance** decides how close is close enough.

The slider sets the minimum score needed to unlock:

`needed score = 90 − 0.55 × tolerance`

- **Strict** (left): tolerance 0, needs 90%. Only very close matches get in.
- **Default** (middle): tolerance 50, needs 62.5%.
- **Lenient** (right): tolerance 100, needs 35%. Easy to get in, but also easier for someone else.

Access is granted only if the passphrase text matches exactly **and** score ≥ needed score.

Example: I score 70%. Strict (needs 90%) denies me. The default (needs 62.5%) lets me in. My score is still 70% in both cases. Only the pass mark moved.

## Strict vs Normalized mode

- **Strict milliseconds:** compares the real timings. My overall speed has to match the enrolled speed too.
- **Normalized rhythm:** divides every gap in the attempt by that attempt's median gap first, so only the pattern counts (short, long, short...). Typing faster or slower overall is forgiven. It is more forgiving but a bit easier to imitate.

## Questions from the challenge

### 1. If I type 5 letters, press Backspace twice, then hold Shift for a capital letter, how do the timestamps stay in sync with the text?

I keep two arrays: `state.chars` (the characters) and `state.stamps` (one timestamp each). Only three functions change them, and each one changes both: `addChar()`, `popChar()` and `clearAll()`. After every change, `sync()` rewrites the input box from `state.chars`. So the text and timestamps can't drift apart.

All of this happens in `handleKeydown()`:

- 5 letters: `addChar()` runs 5 times, so 5 characters and 5 timestamps (which make 4 intervals).
- Backspace twice: `popChar()` runs twice. It does `state.chars.pop()` and `state.stamps.pop()`, so now 3 and 3. Intervals are rebuilt from what is left using `getIntervals(state.stamps)`.
- Holding Shift: the browser sends a keydown with `e.key === "Shift"`. That name is longer than one character, so my `printable` check fails and nothing is recorded.
- Pressing `a` with Shift held: `e.key` is `"A"`, a single character, so `addChar("A", performance.now())` runs. Now 4 characters and 4 timestamps.
- Held keys: `if (e.repeat) return;` comes before `addChar()`, so a held key is counted once.
- The browser's own typing is always cancelled with `preventDefault()`, so only my code writes into the box.

For phone keyboards, a `beforeinput` handler does the same job. An `input` listener fixes the box if anything slips through.

### 2. If the saved gap is 200 ms and I type it in 300 ms, what exact score does the code give? What changes when I move the slider?

The function is `calculateCadenceScore()`. Take a gap that was 200 ms in all 3 enrollment runs:

- `MAD = 0`, so `s = max(0, 25% of 200, 40) = max(0, 50, 40) = 50 ms`
- `z = |300 − 200| / 50 = 2`
- score = `100 × e^(−2²/2)` = **13.53%**

For comparison, typing 220 ms gives `z = 0.4` and a score of **92.31%**.

(In a real passphrase there are many gaps, so this gap's `z` is averaged with all the others into `D`. For a single-gap profile, 13.53% is the final score.)

Moving the slider does **not** change 13.53%. It only changes the needed score in `evaluate()` (`90 − 0.55 × tolerance`). At the default it needs 62.5%, so 13.53% is denied. Even at the most lenient setting it needs 35%, which is still denied.

## Limits

This is a demo, not real security. The profile is in `localStorage`, so anyone can open dev tools and read or change it. Typing rhythm also changes with tiredness, stress and different keyboards. Three enrollment runs is a small sample, and the score is a similarity number, not a measured accuracy.

## Files

- `index.html` - structure
- `style.css` - styling
- `script.js` - typing capture, scoring, storage, drawing the chart
