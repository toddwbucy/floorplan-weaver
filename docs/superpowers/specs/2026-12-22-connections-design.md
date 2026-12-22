# Every project open at once: hub pages share and release their live connections

Step t65, goal m15 "Every project open at once". Approved as q-mxz2bays on 22 December 2026.

## Why

On 22 December, Todd approved a card and picked an option, and both stayed at "Sending..." for minutes. The hub was healthy and answered in 10 ms. Nothing had reached it.

Todd manages three projects and keeps a hub tab open for each. Chrome opens at most 6 connections at a time to one address over plain http. Each hub page holds 2 of them open for good, so three tabs use all 6. Every request after that, an Approve included, waits in Chrome's queue.

Opening one tab at `localhost:4370` instead of `127.0.0.1:4370` worked, because Chrome counts each name separately. Todd's words: "that is not an ideal fix."

## What holds the connections today

Each hub page keeps two event streams open:

1. **The hub's stream** (`ui/70-hub.js`, `/hub/api/projects/<p>/events`). It sends a fresh plan whenever the record, the reports or the map change.
2. **The map's live reload** (`viewer.html`, `liveReload`). This goes through the hub to the project's own map server (`serve.mjs`, `/api/events`), and reloads the page when the map is rebuilt.

The hub already watches each project's map folder for its stream. So the second stream repeats news the hub already has.

## The design (recommended): one stream per page, none for a page you are not looking at

**1. One stream per page.** Inside the hub, the map page does not open its own live reload. When the map is rebuilt, the hub's stream sends a `map` event, and the page reloads as it does today. A map opened on its own, outside the hub, keeps its live reload unchanged.

**2. A hidden tab lets go.** When a tab is hidden (another tab in front, or the window minimised), it closes its stream after 30 seconds. When it is shown again, it opens the stream again at once. The stream sends a fresh plan as soon as it opens, so the page is current in under a second. A choice or approval that arrived meanwhile is there when you look. The page also asks for the plan once on its return, as it does on its first load.

**With both:** each tab you can see holds one connection, and a tab you cannot see holds none. Three tabs in one window use 1. Three windows side by side use 3. Chrome's 6 leave room for every click.

**What a hidden tab misses.** A hidden tab does not hear news until you look at it. Nothing is lost: the plan it gets on its return is the whole of it. A step's status, a new approval and a map rebuild all show then. The browser tab's title does not count waiting approvals today, so a hidden tab shows nothing new.

## Other ways considered

- **Only one stream per page (part 1 alone).** Each tab uses 1, so three tabs leave 3 free. This is smaller to build, but a sixth project would hit the limit again.
- **One stream shared by every tab.** A background script that all hub tabs share (a SharedWorker) holds one stream for all projects. It gives one connection in all, however many tabs. But it is a new kind of script for the page and its policy, it behaves differently from browser to browser, and it is harder to test.
- **HTTP/2.** Over HTTP/2 a browser sends every request on one connection, so the limit goes away. But browsers use HTTP/2 only over https, so the hub would need its own certificate, and you would have to trust it in each browser. That is a bigger change to how the hub is reached.

## What does not change

The hub's stream, its token, and what it sends. A map opened on its own (`open.mjs`) keeps its own live reload. The 127.0.0.1-only rule stays.

## Tests

- Inside the hub, the map page opens no live reload of its own, and a `map` event reloads it. Outside the hub, the page keeps its live reload.
- The hub's stream sends `map` when graph.json or index.html is written, and not for a change in the record alone.
- A tab hidden for 30 seconds closes its stream. A tab shown again opens it again at once, and asks for the plan. A tab hidden and shown again within 30 seconds keeps its stream.
- A hidden tab's buttons still work. An Approve sent from a tab that is shown keeps working.

## Touches

`skills/floorplan/assets/ui/70-hub.js` (the stream, hide and show); `skills/floorplan/assets/viewer.html` (`liveReload` stays out inside the hub, and a `map` event reloads); `hub/server.mjs` (the `map` event); tests; `docs/hub.md` and `CHANGELOG.md`.
