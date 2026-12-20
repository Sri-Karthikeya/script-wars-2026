# Script Wars 2026

**Five completed frontend projects, built with vanilla web technologies.**

A collection of interactive applications created for Script Wars 2026, organized by GeekHaven, IIIT Allahabad.

## Projects

| Project | What it does | Status | Live demo | Walkthrough |
|---|---|---|---|---|
| [CadenceLock](./cadence-lock/) | Passphrase lock that compares typing rhythm | Complete | [Open app](https://geekhaven-scriptwars-2026.vercel.app/) | [Watch video](./sources/cadence-lock.mp4) |
| [PixelReplay](./pixel-replay/) | Pixel art editor with undo, redo and stroke replay | Complete | [Open app](https://geekhaven-scriptwars-2026.vercel.app/pixel-replay/) | [Watch video](./sources/pixelart.mp4) |
| [PortalTab](./portal-tab/) | Physics sandbox that passes a ball between browser windows | Complete | [Open app](https://geekhaven-scriptwars-2026.vercel.app/portal-tab/) | [Watch video](./sources/portallab.mp4) |
| [LogStream 50K](./logstream-50k/) | Virtualized, searchable live log viewer for 50,000+ entries | Complete | [Open app](https://geekhaven-scriptwars-2026.vercel.app/logstream-50k/) | [Watch video](./sources/logstream-50k.mp4) |
| [GateCraft](./gatecraft/) | Digital logic simulator with gates, wires and timing diagram | Complete | [Open app](https://geekhaven-scriptwars-2026.vercel.app/gatecraft/) | [Watch video](./sources/gatecraft.mp4) |

Each project folder contains its own source files and README with details, instructions and a link to its walkthrough video.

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
