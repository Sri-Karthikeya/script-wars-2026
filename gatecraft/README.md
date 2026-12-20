# GateCraft

A digital logic simulator in plain HTML, CSS and JavaScript. You place gates on a grid, wire them up, and run them tick by tick, including circuits with feedback like an SR latch.

Live site: https://script-wars-2026.vercel.app/gatecraft

## Demo video

[![GateCraft video preview](../sources/previews/gatecraft.gif)](../sources/gatecraft.mp4)

Select the preview to open the full recording.

## What it does

- Parts: AND, OR, NOT, XOR, Toggle Input, LED. I also added NAND, NOR and a Clock.
- Place a part (click it in the left bar, then click the board), drag it around (snaps to a 20px grid), delete it (Del or right-click).
- Wire an output pin to an input pin by clicking one then the other. Click a wire to delete it.
- HIGH and LOW are shown on wires, pins, toggles and LEDs.
- Play, Pause, Single Step and a speed slider (1 to 30 ticks per second) with a tick counter.
- Export and import JSON, autosave to localStorage, and 3 presets: Half adder, SR latch, Feedback oscillator.
- Extras: undo/redo, a timing diagram, an inspector panel, and an engine self-test that runs when the page loads.

## Files

- `index.html` layout
- `style.css` styling
- `script.js` everything else, split into numbered sections (config, graph, logic, simulation, persistence, presets, rendering, interaction)

## How it is built

The circuit lives in three Maps (`circuit.nodes`, `circuit.pins`, `circuit.wires`). The SVG is only a picture of that data. The simulator never reads anything from the DOM.

- node: `{ id, type, x, y, label, value, period, inputs: [pinId], outputs: [pinId] }`
- pin: `{ id, nodeId, direction, index }`
- wire: `{ id, fromPin, toPin }`

Pin positions for every part come from one table (`DEFS`), so the renderer and the wiring code always agree.

## The tick loop

`stepSimulation(g, s)` in `script.js`:

1. `previousOutValues = new Map(s.outValues)` is a snapshot of the last tick. It is only read.
2. For every node it finds the wire driving each input and reads that wire's source from `previousOutValues`. The result goes into `nextOutValues`.
3. `s.outValues = nextOutValues` swaps everything in at once, then `s.tick += 1`.
4. `deriveSignals` rebuilds the wire values, input pin values and LED values from the new outputs.

Nothing is recursive, so feedback loops can't overflow the stack. A single `setInterval` drives the ticks and `startSimulation` refuses to start a second one. Drawing is separate and goes through `requestAnimationFrame`.

## JSON format

```json
{
  "format": "gatecraft-circuit",
  "version": 1,
  "metadata": { "name": "Half adder", "createdAt": "2026-12-20T10:00:00.000Z" },
  "nodes": [
    { "id": "node-ab12cd34ef", "type": "TOGGLE", "x": 120, "y": 200, "label": "A", "value": 1, "period": 4,
      "inputs": [], "outputs": ["pin-1122334455"] }
  ],
  "wires": [
    { "id": "wire-99aabbccdd", "fromPin": "pin-1122334455", "toPin": "pin-5566778899" }
  ],
  "inputs": { "node-ab12cd34ef": 1 }
}
```

`parseCircuit` checks the format, version, types, ids, pin counts, wire directions and one driver per input. It builds a temporary graph first and only replaces the board if all of it is valid, so a bad file never touches your circuit.

## Question 01: two ticks of an SR latch

I use two NOR gates: `Q = NOR(R, Q̄)` and `Q̄ = NOR(S, Q)`. The preset starts with S = 1, R = 0 and both NOR outputs at 0. (If S and R were both 0 at the very start, both gates would see 0, both go to 1, then both go to 0 together, because every gate reads the same snapshot. S = 1 avoids that.)

**Tick 1.** `previousOutValues`: S out = 1, R out = 0, NOR_Q out = 0, NOR_QB out = 0.
- NOR_Q reads R = 0 and Q̄ = 0, so `nextOutValues` gets 1.
- NOR_QB reads Q = 0 (the old value) and S = 1, so it gets 0.
- Commit: Q = 1, Q̄ = 0.

**Tick 2.** `previousOutValues` now has NOR_Q = 1, NOR_QB = 0.
- NOR_Q reads R = 0 and Q̄ = 0, gets 1.
- NOR_QB reads Q = 1 and S = 1, gets 0.
- Commit: Q = 1, Q̄ = 0. It is stable, and it stays that way after S goes back to 0 because NOR_QB now sees Q = 1.

**What breaks if I update wires directly instead of using a second buffer:** a gate could read a value another gate wrote earlier in the same tick. Then the result depends on which node comes first in the Map, not on the circuit. In the latch, the symmetric start would be "resolved" by iteration order instead of showing the real behaviour. In a chain of gates, the signal would run through the whole chain inside one tick, so ticks would stop meaning anything. The snapshot makes every tick a clean "all gates update together" step.

## Question 02: deleting a gate, and ID clashes

**Deleting a gate with 3 wires.** Everything goes through `deleteNode(nodeId)`:
- `removeNodeFromGraph` collects the node's pin ids, finds every wire whose `fromPin` or `toPin` is one of them, then deletes those wires from `circuit.wires`, the pins from `circuit.pins`, and the node from `circuit.nodes`.
- On screen: each wire's SVG group is removed and dropped from `wireEls`, and the node's SVG group is removed from `nodeEls`.
- Simulation state: its pin entries are removed from `sim.outValues` and `sim.inVals`, plus its timing history and LED value. Then `deriveSignals` runs again so nothing stale is left.
- UI state: selection is cleared, any half-drawn wire is cancelled, the inspector is reset.
- An undo snapshot is saved first and autosave is scheduled after.

**IDs after importing.** `parseCircuit` keeps the imported ids and rejects a file where an id appears twice. New parts get ids from `createId(g, prefix)`, which makes a random id and checks it with `isUniqueId` against the nodes, pins and wires of the current circuit (imported ones included), and retries if it is taken. I never use `nodes.length + 1`, so deleting parts or importing can't cause a clash.

## Tests

`selfTest()` runs on load and shows the result at the bottom right. It checks the truth tables of every gate, the SR latch (set, hold, reset, hold), that a NOT feeding itself alternates, 5000 ticks with no stack overflow, an export/import round trip, and that an invalid file is rejected.

## Run it

Serve the folder at `/gatecraft/` (the CSS and JS paths are `/gatecraft/style.css` and `/gatecraft/script.js`), for example on Vercel.
