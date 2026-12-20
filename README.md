# Script Wars 2026

**Five completed frontend projects, built with vanilla web technologies.**

A collection of interactive applications created for Script Wars 2026, organized by GeekHaven, IIIT Allahabad.

## Projects

| Project | What it does | Status | Project folder | Live demo | Video preview |
|---|---|---|---|---|---|
| CadenceLock | Passphrase lock that compares typing rhythm | Complete | [Project folder](./cadence-lock/) | [Open app](https://script-wars-2026.vercel.app/cadence-lock) | [![CadenceLock video preview](./sources/previews/cadence-lock.gif)](./sources/cadence-lock.mp4) |
| PixelReplay | Pixel art editor with undo, redo and stroke replay | Complete | [Project folder](./pixel-replay/) | [Open app](https://script-wars-2026.vercel.app/pixel-replay) | [![PixelReplay video preview](./sources/previews/pixel-replay.gif)](./sources/pixelart.mp4) |
| PortalTab | Physics sandbox that passes a ball between browser windows | Complete | [Project folder](./portal-tab/) | [Open app](https://script-wars-2026.vercel.app/portal-tab) | [![PortalTab video preview](./sources/previews/portal-tab.gif)](./sources/portallab.mp4) |
| LogStream 50K | Virtualized, searchable live log viewer for 50,000+ entries | Complete | [Project folder](./logstream-50k/) | [Open app](https://script-wars-2026.vercel.app/logstream-50k) | [![LogStream 50K video preview](./sources/previews/logstream-50k.gif)](./sources/logstream-50k.mp4) |
| GateCraft | Digital logic simulator with gates, wires and timing diagram | Complete | [Project folder](./gatecraft/) | [Open app](https://script-wars-2026.vercel.app/gatecraft) | [![GateCraft video preview](./sources/previews/gatecraft.gif)](./sources/gatecraft.mp4) |

Each project folder contains its own source files and README with details, instructions and an animated video preview. Select a preview to open its full MP4 recording.

## Stack

- HTML, CSS and vanilla JavaScript
- Browser APIs, including Local Storage and BroadcastChannel where useful
- SVG and Canvas for graphics and visualizations

No frontend frameworks or external UI libraries are used.

## Repository layout

```text
script-wars-2026/
├── cadence-lock/
├── gatecraft/
├── logstream-50k/
├── pixel-replay/
├── portal-tab/
├── sources/             # Project walkthrough videos; excluded from Vercel deploys
└── README.md
```

## Run locally

Some projects use root-relative asset paths. Start a static server from the repository root, then open the project path:

```bash
npx serve .
```

For example, open `http://localhost:3000/pixel-replay/`.

## Event

Script Wars 2026 was organized by [GeekHaven, IIIT Allahabad](https://geekhaven-scriptwars-2026.vercel.app/).

## Developer

**Sri Karthikeya** · [GitHub](https://github.com/Sri-Karthikeya)
