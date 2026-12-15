# dsh-workflow-map

English | [简体中文](README.md)

A DeepSeek Harness (DSH) plugin that folds the current conversation into a step-by-step workflow map: state, progress, tool calls and file operations per step, plus a way to queue a prompt for the next step.

A long session accumulates thousands of events. This plugin turns "which step am I on", "what did that step do" and "how far along is it" into one readable view whose rules come from the session events themselves.

![Main view: step list on the left, step detail on the right](docs/screenshots/01-main-dark.png)

| Hot inject | Settings |
|---|---|
| ![Queue a prompt for the next step](docs/screenshots/05-hot-inject.png) | ![Palette, motion, detail depth and export](docs/screenshots/06-settings.png) |

## Seats

The plugin registers views on three public slots, all sharing one state:

| Slot | Location |
|---|---|
| `sidebar.panellist` | Sidebar panel icon |
| `main` | Main content panel (opened from the sidebar icon) |
| `conversation.view` | Tab in the conversation area |

Since DSH 0.3.0 the sidebar panel icons can be unpinned; an unpinned panel is reachable again from the sidebar's "More" menu.

## Features

### Step map and detail

Each step is a card: index, title, state, tool and file counts, progress bar. The circular ports on both sides list the main types used by that step (`js`, `md`, `pwsh`, …). Click a card to open its detail on the right page with tool calls, file operations and result summaries.

Per-step nodes are capped at 300 and the whole session at 1200; over the cap the head and tail are kept and only a page-level count is reported.

### Progress

Each step's percentage follows this priority:

| Priority | Source | Rule | Cap |
|---|---|---|---|
| 1 | Completed | fixed at 100% | 100 |
| 2 | Model self-report | latest `stepProgress/report` for that step | 99 |
| 3 | Time baseline | elapsed / median duration of completed steps | 90 |
| 4 | Plan position | current step / total steps when no completed step exists yet | 90 |

A running step never shows 100%; a failed step keeps its last value; a step whose turn ended while its todo row is still `in_progress` shows "waiting for the next turn" and no number. The "estimated N minutes ago" line under the bar tells how stale the value is.

### Self-report tool

When the host provides a `tools` service the plugin registers `report_step_progress(percent, note?)`: `percent` is a finite 0–100 value and `note` is at most 200 characters. The call is written to the session as a `stepProgress/report` event. If a tool with the same name already exists the plugin skips registration; the settings card's "self-report tool" row shows the current state (built in / external / unavailable).

### Hot inject

The header button writes one prompt into the session inbox's `next-step` queue. It is taken at the next step boundary after the current turn ends and never cancels the running turn.

| Endpoint | Method | Meaning |
|---|---|---|
| `/dsh-workflow/steer` | POST | Queue one prompt, return its `messageId` |
| `/dsh-workflow/unsteer` | POST | Retract a queued message that has not been claimed |
| `/dsh-workflow/state` | GET | Read the folded view of one session |
| `/dsh-workflow/heartbeat` | POST | Change the reminder interval |

Injection state (pending / claimed / retracted) is derived from session events, not guessed in the browser. HTTP 200 only means the message reached the inbox. Common codes: 400 missing field or non-JSON body, 404 unknown session, 409 session not running or message already claimed, 413 text or body too large, 503 host does not expose the capability.

### Progress heartbeat

Off by default. Once enabled, the plugin reminds running sessions every N minutes to refresh their todo list and report progress. Idle sessions and child sessions are skipped, and an unconsumed reminder is not queued twice. The interval can be set to 3 / 5 / 10 / 20 minutes (or off) in the settings card and is persisted to `~/.dsh/workflow-map/heartbeat.json`.

### Settings and export

| Option | Values |
|---|---|
| Palette | rainbow / brand / soft |
| Motion | running / always / off |
| Detail | summary / title only |
| Node limit | 30 / 60 / 120 / all |
| Heartbeat interval | off / 3 / 5 / 10 / 20 minutes |

Settings live in browser localStorage. Export supports copying Markdown, copying JSON, downloading `.md` and downloading `.json`.

## Compatibility

```json
"engines": {
  "node": ">=20",
  "dsh": ">=0.2.1-rc.1 <0.3.0-0 || >=0.2.2-rc.1 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0"
}
```

| DSH version | Status |
|---|---|
| 0.2.1-rc.1 – 0.2.1 | supported |
| 0.2.2-rc.1 – 0.2.2 | supported |
| 0.3.0-rc.1 – 0.3.x | supported (plugin 1.3.0 and later) |
| 0.4.0 and later | not declared |

The range is a three-clause union, each clause carrying an explicit prerelease tag: DSH's own check uses `includePrerelease`, npm/pnpm's default engines check does not, and both must accept the target version. The `<0.4.0-0` upper bound means the next minor is not claimed. Details: [docs/host-compatibility.md](docs/host-compatibility.md).

Since DSH 0.3.0 a plugin whose `engines.dsh` is not satisfied is skipped as a whole at startup (logged only, no dialog). If a plugin "disappears" after an upgrade, check that field first.

## Install

```sh
# install into the desktop profile
dsh plugin --profile desktop add dsh-workflow-map

# install from a local checkout
dsh plugin --profile desktop add link:<path-to-this-repo>
```

A host-half change needs a DSH restart; a browser-half change only needs a page reload. After installing, three places should show up: the sidebar icon, the main panel, and the conversation tab.

Check the view endpoint from the command line:

```sh
curl "http://127.0.0.1:<port>/dsh-workflow/state?sessionId=<session-id>"
```

## Data boundary

- Reads the local session event log and `.pae` plan files only; the plugin makes no network requests.
- Does not read file contents beyond what the session already logged, and uploads nothing.
- Titles and paths in the view are truncated (200 characters) or summarised (120); file bodies never enter the state.
- Polling compares `rev` first and returns 304 when nothing changed: 800 ms while visible, 3000 ms while hidden.

## Development

```sh
node tools/build-client.mjs   # build client.js from src/client/*.js
npm test                      # offline suites: fold, host, routes, panel, detail, motion, settings, heartbeat
npm run test:real             # read-only regression on real session logs
```

`client.js` is generated; do not edit it by hand. Scripts under `tools/` are not published to npm.

## Known limitations

- A `tools` service that appears after `apply` does not get the self-report tool registered retroactively.
- Two sidebar `aria-label`s and the server-side error texts are still hard-coded Chinese.
- The node cap is reported per page only.

## Layout

```
dsh-workflow-map/
├─ index.js              package entry (re-exports lib/index.js)
├─ lib/index.js          host half: session projection and HTTP endpoints
├─ src/
│  ├─ fold.mjs           events → state → view (pure functions)
│  ├─ orchestrator.mjs   read-only plan reader
│  ├─ route.js           /state · /steer · /unsteer · /heartbeat
│  ├─ heartbeat.mjs      progress reminder
│  └─ client/            browser half sources
├─ client.js             generated browser bundle
├─ cordis.patch.yml      mount declaration
├─ locale/               zh/en dictionaries
├─ docs/                 screenshots and compatibility notes
└─ tools/                self-tests and probes
```

## License

MIT. Commercial use, modification and redistribution are allowed with the copyright notice kept.

## Feedback

When filing an issue, include the DSH version, the plugin version, the `/dsh-workflow/state` response body (it contains task titles and file paths, so trim it first) and a screenshot of the panel.
