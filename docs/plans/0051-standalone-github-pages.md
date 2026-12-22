# Implementation Plan: 0051 - Standalone version on GitHub Pages

## Overview

The web app runs without a SignalK server, as a static site on GitHub Pages at
`https://boathacks.github.io/signalk-wiring/`. It is a working app: it opens
with the fictional demo yacht, everything can be edited, and people can load
their own database, start an empty boat and download their work again. No data
ever leaves the browser.

## Decisions agreed with the user

- **A working app**, not a read-only demo.
- **Edits are kept in browser storage**, with a Reset button and a download (and
  upload, because own data is in).
- **Live parts are hidden.** No readings are simulated.
- **No Floorplan tab**, as in demo mode.
- **Installable as a web app on iPhone and iPad**, so boat data is kept.
- **A hint for AI agents**, so users can point an assistant at the web app and
  have it fill in the cabling data.
- **Deployment by a GitHub Actions workflow**, run when a release is published
  and by hand. Default Pages address.

## Approach

The plugin's own server code runs in the browser, so the standalone cannot
drift from the plugin.

- A **service worker** answers the web app's requests (`/signalk/...` and
  `/plugins/signalk-wiring/...`, including images). The web app keeps calling
  the same addresses.
- Inside it run the unchanged `src/store.js`, `src/resources.js`,
  `src/routes.js` and what they need. Small stand-ins replace Node: `src/db.js`
  on SQLite compiled to wasm (sql.js, vendored), an in-memory file system for
  attachments and drawings, and a minimal router.
- The database and files are saved to IndexedDB after every write, before the
  request is answered.
- `scripts/build-standalone.js` writes the site into `dist/`: `public/`, the
  bundled server code, sql.js and `demo/wiring.db`. It copies from a fixed list
  and reads nothing outside the repository. The plugin package is unchanged.

Rejected: pre-rendered JSON (read only), and a second implementation of the
store in the browser (would drift).

## Installable web app and storage

Safari deletes a site's stored data after seven days of Safari use without a
visit. A web app added to the Home Screen has its own counter and is not
expected to lose its data
([WebKit](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)).

- A web app manifest and icons, so it installs from Share, Add to Home Screen.
- The service worker caches the whole site, so it starts and works offline.
- It asks for persistent storage (`navigator.storage.persist()`), which WebKit
  grants by heuristics such as running from the Home Screen
  ([WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/)).
- In a Safari tab on iOS the bar says the data can be deleted and how to
  install. The Home Screen app has its own storage, so data entered in the tab
  is moved by Download and Open.

This is not a guarantee: deleting the app or clearing website data removes
everything. The downloaded file stays the backup.

## AI agents

- `llms.txt` and `agents.md` at the site root, pointed to from the page's HTML
  and from a "For AI assistants" button in the bar.
- `agents.md` says how to write data: an agent that can run JavaScript in the
  open page calls the same resource addresses the web app uses, with the record
  fields, the order of creation and examples. An agent without a browser can
  only prepare a CSV for the import on the Cables tab.
- `openapi.json`, written by the build from the plugin's own API description.
- It says that data stays in the browser, but that whatever an assistant reads
  there goes to its provider.

## Defaults, reviewed with the user

1. **File format.** Download gives a `.zip` laid out like the plugin's data
   directory (`wiring.db`, `attachments/`, `plans/`). Open accepts that zip or a
   bare `wiring.db`.
2. **A bar at the top** says "Demo boat" or "Your data", that it is stored only
   in this browser, and holds Open, Download, New empty boat and Reset to demo.
   Replacing edited data asks first.
3. **Hidden:** every Live switch and its readings, load calibration, the
   Dashboard's live and history values, SignalK path suggestions (the fields
   stay, as free text) and automatic theme.
4. **Plugin options** (convention, gauge and length unit, voltage drop limits,
   cold temperature) get a small settings dialog, saved with the data and
   starting from the plugin's defaults.
5. **Site updates keep saved data.** The database is migrated as the plugin
   would. A demo nobody edited is replaced by the new demo.
6. **Demo content as committed**, no new demo data for this plan.
7. **Workflow** runs the tests, builds and deploys. Enabling Pages (source
   "GitHub Actions") stays a manual step, together with allowing tags `v*` in
   the `github-pages` environment, which by default accepts only `main`.

## Test Strategy

- The bundled backend is run in Node against the vendored sql.js: every route
  the web app reads answers for the demo boat with the same result as the real
  store on `node:sqlite`; writes, removal, attachments, save and reload, and
  opening a WAL database.
- The build output holds only the listed files.
- Headless Chromium against `dist/` served under a `/signalk-wiring/` prefix by
  a plain static server: every tab, an edit that survives reload, Download,
  Open, Reset, no request leaving the server, at 1100 px and 390 px, day and red
  night theme, with screenshots that are looked at.

- Installing, offline start and file Download and Open on a real iPhone or iPad
  can only be checked by the user, after the site is deployed.

## Implementation Steps

- [x] Backend bundle, sql.js adapter and stand-ins, with tests.
- [x] Service worker, storage and boot page.
- [x] Manifest, icons, offline cache, persistent storage and install hint.
- [x] Standalone bar, Open and Download, hidden live parts.
- [x] Guide for AI agents.
- [x] Build script, workflow, README and CHANGELOG.
- [x] Headless checks.

## Files to Create/Modify

- New: `standalone/` (service worker, shims, boot, bar, vendored sql.js),
  `scripts/build-standalone.js`, `.github/workflows/pages.yml`, tests.
- Changed: `public/app.js` and the views with a Live switch, `public/settings.js`,
  `README.md`, `CHANGELOG.md`, `.gitignore`.

## Open questions

None besides the defaults above.
