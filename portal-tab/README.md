# PortalTab

A physics sandbox that lives in two browser windows at once. Open the page twice, snap the windows side by side, and the ball rolls out of one window and into the other, keeping its speed, direction and height on the screen.

Built with plain HTML, CSS and JavaScript. No libraries, no physics engine. The two windows talk using `BroadcastChannel`.

Live site: https://script-wars-2026.vercel.app/portal-tab

## Demo video

[![PortalTab video preview](../sources/previews/portal-tab.gif)](../sources/portallab.mp4)

Select the preview to open the full recording.

## How to set it up

1. Open the live URL in one browser window.
2. Open the **same URL** again in a second window. It must be the same address, because `BroadcastChannel` only works within one origin.
3. Put the two windows side by side (on Windows: `Win + Left` and `Win + Right`). The windows should touch, or be within about 24 px of each other.
4. The pill in the HUD changes from "Searching for peer" to "Peer online", then "Portal linked". The touching edges glow.
5. Press anywhere in the window to catch the ball, drag backwards, and release to throw it towards the glowing edge. You don't have to click on the ball itself.

The windows don't have to be the same size or at the same height. Only the part where they overlap vertically is an opening, and that part glows brightest.

Running locally: the CSS and JS use absolute paths (`/portal-tab/style.css`) because all the missions are in one Vercel project. So serve the repo root (`npx serve .`) and open `/portal-tab/` in two windows. Add `?debug` to the URL if you want to inspect internals through `window.__portaltab`.

## What it does

**Checkpoint 1: physics and discovery**
- Ball on an HTML canvas, moved with `requestAnimationFrame` and delta time (capped at 32 ms so a paused tab doesn't cause a jump)
- Bounces off all four walls
- Click and flick: press anywhere to catch the ball (it freezes), drag backwards like a slingshot, release to throw. A dotted line shows where it will go and a ring marks a portal entry. A plain click without dragging lets the ball carry on. Speed is limited to 1900 px/s
- Finds the other window automatically and shows the status in the HUD, with a 3-step guide (open a second window, snap side by side, throw)

**Checkpoint 2: portal handoff and heartbeat**
- Detects a window on the left or right, even if it is higher or lower
- Hands the ball over with its velocity unchanged and its desktop height preserved
- Glowing portal edges, plus a ripple and sparks when the ball crosses
- Closing a window turns its edge back into a wall within 1.5 seconds
- "Reset / Spawn ball" button (or press `R`)
- Bonus: it also works with 3 windows in a row, because each window checks its left and right edge on its own

## How discovery works

Every window makes an id with `crypto.randomUUID()` and broadcasts a `HEARTBEAT` every 500 ms:

```js
{ type: "HEARTBEAT", id, timestamp, bounds: { x, y, width, height }, hasBall, epoch }
```

It is also sent straight away when a window moves or resizes, and when a new peer shows up. Each window keeps a `peers` map. If a peer is silent for 1500 ms it is removed (`expirePeers()`). A closing window sends `GOODBYE` so it disappears instantly. The timeout covers crashes.

Expiry uses the time I received the last message, not the sender's clock, and it re-checks every 100 ms, so a late timer can't keep a dead peer alive for long.

## How geometry works

`getWindowBounds()` returns the top-left corner and size of the page content in screen coordinates:

```js
const side    = (outerWidth - innerWidth) / 2;
const chromeY = outerHeight - innerHeight - side;   // tabs, address bar
x = screenX + side;   y = screenY + chromeY;
```

`computePortals()` then decides adjacency for each peer:
- it is on the right if `|peer.left - my.right| <= 24`, on the left if `|my.left - peer.right| <= 24`
- the two windows must share enough height for the ball to fit through (at least ball diameter + 6 px)
- once linked, the tolerance grows to 40 px, so the portal doesn't flicker on and off at the limit

For each portal it also works out the opening (`segTop`, `segBottom`) and the range of ball heights that fit through (`lo`, `hi`). If the ball reaches the edge outside that range, it simply bounces like on a wall.

## How the handoff works

Only one window owns the ball at any time. The ball goes through these steps:

1. The ball touches an edge that has a portal, and its height is inside the opening. It is now "committed" (`ball.crossing`) and no longer bounces.
2. While it is half over the line, the owner sends `BALL_GHOST` messages, so the other window draws the half that has crossed. You see one ball sliding across, not a ball vanishing and reappearing.
3. When the ball's centre crosses the edge, `initiateTransfer()` runs. The ball is frozen as `pending` and a single `BALL_TRANSFER` message is sent.
4. The other window runs `receiveTransfer()`, creates the ball and replies `BALL_ACK`.
5. Only when the matching ACK arrives does the first window let go (`onAck()`).

Safety rules:
- **Duplicate messages:** every transfer has a unique `transferId`. The receiver stores it in `processed`. If the same id arrives again it only re-sends the ACK, and never makes a second ball.
- **Late messages:** a transfer older than 380 ms is refused. The sender waits 600 ms for an ACK before giving up, so a transfer can't be accepted after the sender already took the ball back.
- **No ACK:** `recoverFailedTransfer()` puts the ball just inside its original edge, turns its horizontal velocity around, and sends `BALL_CANCEL`. If the other window did get it, it drops its copy.
- **Peer vanishes while pending:** the same recovery runs immediately.
- **Spawn/reset:** every reset bumps an `epoch` number. Anything from an older epoch is ignored, so a reset can't be undone by a late message.
- **Nobody has the ball** (for example its window was closed): after 1.3 seconds the window with the lowest id spawns a new one.

## README questions

### 1. What exact values are sent when the ball crosses? If Window B is lower than Window A, where do you adjust y?

`initiateTransfer()` sends one `BALL_TRANSFER` message:

```js
{
  type: "BALL_TRANSFER",
  transferId,                 // crypto.randomUUID(), unique per handoff
  from: sourceWindowId,
  to: destinationWindowId,
  side: "right",              // which edge of the sender it left through
  epoch,
  ball: { x, y, vx, vy, radius, color },   // already in the DESTINATION window's coordinates
  timestamp: Date.now()
}
```

The y is adjusted in `initiateTransfer()`:

```js
const globalY = me.y + ball.y;                        // height on the desktop
const targetY = clamp(globalY - tb.y, ball.r, tb.height - ball.r);   // same height in the peer's viewport
```

`me.y` is where my page content starts on the screen, and `tb.y` is where the peer's content starts (it comes from the peer's heartbeat). Example: A's content starts at screen y = 100, B's at 150, and the ball is at y = 300 in A. Its desktop height is 100 + 300 = 400, so in B it is 400 - 150 = **250**. The ball stays at the same physical height on the screen. The `clamp` makes sure the whole ball fits inside B's viewport. x is how far past the edge the ball already is (`ball.x - W`), so the ball continues smoothly. `vx` and `vy` are copied unchanged.

### 2. Walk through the exact frame the ball hits the portal edge. How is a second message stopped?

In `update(dt)`, the ball moves, then `handleSide('right')` runs. Earlier frames already set `ball.crossing = 'right'` once the ball touched the edge inside the opening, so it didn't bounce. On the frame where the centre reaches the edge (`edgeDist <= 0`), `handleSide()` calls `initiateTransfer()`. That function:

1. builds the message with one new `transferId`,
2. stores it in `pending`,
3. sets `ball = null`,
4. sends the message once.

From the next frame on, `update()` starts with `if (!ball || pending || held) return;`. There is no ball to move, no edge to check, and nothing that can send again. A second handoff is impossible until the first one finishes. `pending` stays set until the matching `BALL_ACK` arrives (`onAck()`), or until the 600 ms timeout runs `recoverFailedTransfer()`.

On the other side, `receiveTransfer()` checks `processed.has(transferId)`. A repeated message only gets another ACK, and never creates another ball. It also refuses stale messages, messages from an older `epoch`, and any message when it already holds a ball.

## What I tested

I ran two simulated windows (jsdom plus a real `BroadcastChannel`) with different sizes and positions. All of these passed:

- the windows discover each other, and the shared edges become portals while the outer edges stay walls
- exactly one ball exists after start-up
- crossing sends exactly one `BALL_TRANSFER`, with velocity unchanged
- exact y alignment: y = 300 in A (content top 100) becomes y = 250 in B (content top 150)
- one ball at all times over 6.5 seconds of repeated crossings
- a duplicate transfer never makes a second ball, and a stale transfer is refused
- no ACK: the ball comes back, turned around
- a silent peer expires within about 2 seconds and the edge becomes a wall; `GOODBYE` removes it instantly
- moving the windows apart turns the portal off, together turns it on, and no vertical overlap means no portal
- no errors thrown

Please also test it on your real screen. Real browser window geometry varies.

## Limits

- Same origin only. Two different URLs or domains won't connect.
- Browser window geometry (`screenX`, `outerHeight`, and so on) is a little different in each browser and OS, so I use a 24 px tolerance. If the edges don't link, move the windows a bit closer.
- Browsers slow down timers in background or hidden windows. Keep both windows visible.
- Browser zoom changes `innerWidth`, so bounds are in CSS pixels. Use the same zoom in both windows.
- Left and right only. No top and bottom handoff.

## Files

- `index.html` - structure
- `style.css` - the look and the glowing edges
- `script.js` - physics, discovery, geometry, handoff, drawing
