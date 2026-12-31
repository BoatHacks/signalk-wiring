# signalk-wiring

A SignalK plugin + webapp for documenting a boat's physical electrical
wiring: devices, the cables between them, and the circuits those imply, with photos and a full change
history — so tracing a fault or explaining the boat's electrical system
to someone else doesn't depend on the current owner being present.

## Features

- **Dashboard**: the first tab and the page the app opens on. Statistics,
  what needs attention (the cable and bus checks, circuits with no
  protection, cables in no circuit, unplaced devices, overlapping schematic
  devices), live power in and out with the battery's net flow, battery banks and
  the switches that are on, each entry linked to its record. Live data uses the
  one shared stream at most every 5 seconds, pauses while the browser tab is
  hidden and can be turned off with a switch; with no stream or no value it
  says "no live data", never zero. Small last-hour graphs appear when the
  server has a history provider. The plugin options **Dashboard inputs** and
  **Dashboard outputs** list the SignalK paths of your own sources (Shore,
  Solar, Total load ...), in watts or in amps with a voltage; empty lists fall
  back to the meter paths set on devices. The old address `#/` now opens the
  Dashboard; the Circuits tab is at `#/circuits`.
- **Enclosures**: breaker boxes and panels can hold other devices, so only
  the box goes on the floorplan; on a schematic the box opens its own inside
  page.
- **Zone shapes on schematics**: draw zones as rectangles, ovals or polygons
  behind a schematic page to show which devices sit where.
- **Schematic routing**: wires are routed around device boxes with bridges at
  crossings, devices never overlap, spacing follows cable length, and conduit
  bands show wires that run together.
- **Snap to grid on schematics**: a Snap button (on by default) snaps devices,
  tabs, bend points and zone shapes to a faint 16 unit grid; hold Alt while
  dragging to flip it. Devices you place by hand stay put when you click
  Auto-arrange once; click it again to arrange everything.
- **Touch screens and tablets**: on the schematic and the floorplan, two
  fingers pan and pinch zoom while one finger keeps dragging devices, handles
  and markers (a second finger cancels the drag, nothing is saved). Small
  targets get a larger invisible hit area for fingers only, popovers stay on
  screen, and the browser's own pinch, pull-to-refresh and text selection stay
  out of the canvases. Not yet checked on real touch hardware.
- **Device colors**: give a device a schematic box color (hex text or a color
  picker, empty for the theme color). Its schematic box gets that outline and
  a light tint as fill, enclosures included, and the red night theme dims it.
  An icon color can be stored too; it is used once icons are drawn in the boxes.
- **Cables between devices, circuits worked out for you**: you record
  cables from the supply side to the load side of devices (battery, fuse,
  switch, lamp) and the circuits follow. A circuit is what one fuse or
  breaker protects; an unfused run is still a circuit, flagged. A cable lists
  its conductors (positive, negative, AC line, neutral, earth) with colours,
  and a negative can land on its own bus bar. Fuses and breakers carry a
  trip rating, batteries and sources a nominal voltage, and any device can
  declare terminals (with ports on converters). The cable form has a "New
  device..." entry on both ends, so nothing needs setting up first. A device
  can be fed by more than one circuit, and can record its rated power
  draw and a SignalK path (e.g. `electrical.switches.anchorLight`) it
  corresponds to. You can name a circuit and add notes.
- **Live view and load calibration**: a Live mode on the floorplan, the
  circuit diagram and the schematics shows which consumers are on, switches
  them through the relay that feeds them (a read-write SignalK login, with
  optional confirmation and a never-remote lock per device), and shows live
  meter readings. A Calibrate load dialog measures what a device really draws
  by switching it on and off, or watching it run, against a meter on its
  circuit; accepted figures sit beside the nameplate rating and feed the load
  check.
- **NMEA 2000 buses (advisory)**: record each NMEA 2000 backbone as one record
  with its taps (the device, its port, the drop length, the place along the
  backbone and an optional power feed from a named fuse or source), its cable
  class, length, terminators and supply rating. The Buses tab lists them with a
  verdict and shows the taps and the checks with their reasoning: backbone
  length, each drop (6 m), all drops together (78 m), 50 devices, two
  terminators, the bus current from the devices' LEN (1 LEN is 50 mA) against
  the supply rating, and a power feed. The checks are advice, not a guarantee;
  the limits and their sources are in `docs/bus-checks.md`. The bus load counts
  on the circuit that feeds it. A backbone can be placed on schematic pages (a
  thick line with a drop to each device) and drawn as a route on the floorplan,
  and a device's page says which bus it is on. Cables can also carry an optional
  protocol label (NMEA 2000, Seatalk-1, NMEA 0183, sensor) that colours them.
- **Conduits**: record the conduits, hoses, looms, trunking and cable trays
  that cables share, with an optional route on the floorplan. Add cables to
  a conduit from its page; a cable can pass through several in order. A cable
  with no route of its own is drawn, and measured, along its conduits.
- A **role** on every device (consumer, source, storage, distribution or
  converter) so power sources such as solar, shore power or a generator,
  batteries, switches and inverters are told apart from the things that
  use power. Only consumers count towards a circuit's load.
- **Zones** (e.g. "engine room") on cables and devices, chosen from a
  managed list you can rename and merge, plus free-text **tags** for other
  groupings such as an audio zone, with zone and tag filters on the lists,
  plus a search box and a "Show removed" toggle on the device, cable and
  circuit lists, and links between views. Every list can be sorted: click a
  column header on the Cables and Load Summary tables, or use the "Sort by"
  choice on the card lists; each list remembers its sort in the browser.
  Wire gauge/length recorded with explicit units (AWG or mm²; meters or
  feet) — boats often mix US and EU-sourced equipment.
- Full CRUD via the admin webapp: inline create/edit forms, no page
  reloads.
- **CSV import**: upload a spreadsheet, map its columns to wiring
  fields (or skip them), preview the result, then import — generic
  column mapping rather than a fixed layout, so it isn't tied to one
  particular spreadsheet's shape. It imports devices (matched by name,
  created when missing) and the cables between them, and circuits follow.
  A column can name each cable's conduits.
- **Panel load summary**: per derived circuit, the rated wattage of its
  consumers converted to amps via the voltage of its supply (with an
  optional power factor on AC) and checked against the rating of the fuse or
  breaker that protects it, flagging circuits over their rating and saying what
  is missing on incomplete ones.
- **A page for every device and cable**: the device page brings together its
  facts, cables, circuits and the schematic pages and floorplans that show it,
  and each cable has a page with its ends, size, route, circuit, check result,
  attachments and history.
- **Cable checks (advisory)**: every cable that is not signal only is checked
  for size against the fuse or breaker that protects it and against its load,
  and for voltage drop (3 percent on a circuit with a critical device, 10
  percent otherwise, both plugin options). Warning badges on the Cables tab
  open the reasoning with every number and its source, the load summary counts
  the results and a mark shows on the schematic wire. The ampacity table is our
  own and conservative, with its sources in `docs/cable-checks.md`; it is
  advice, not a safety guarantee, and the table is awaiting review before a
  release.
- **Removing keeps the record.** "Removing" a record marks it `removed`
  rather than dropping it, so the wiring's history stays intact — a refit
  doesn't erase what used to be there. The one exception is a cable that is
  already removed, which can then be deleted permanently (with its history and
  attachments) from the Cables tab.
- A **change log** per record: every create/edit/removal is timestamped
  with a before/after diff, viewable from the webapp. The **Changes** tab
  shows what changed lately across the whole system, grouped by record and
  written in words, with filters for date range, kind and text. A record
  deleted for good leaves a one-line "permanently deleted" entry.
- The same look as the stowage webapp: a header bar, an underlined tab
  strip, and a red-shifted **night theme** that protects night vision,
  switched by a button or, with the `autoTheme` option, by the vessel's
  `environment.sun` or `environment.mode`.
- **Batteries**: chemistry, purpose, capacity, make and model and install
  date, a link to the shunt or monitor, and SignalK paths. Cables between
  batteries are series or parallel links, and batteries wired to the same bus
  bars through fuses and switches count as parallel. The bank is worked out
  from that, or set by hand with a bank name
  (layout like 2S2P, voltage, total and usable capacity, energy). A Batteries
  tab shows each bank, what protects it, warns when cable lengths to the bus bar
  differ, and with Live mode on its voltage,
  state of charge and the monitor's time remaining.
- **Solar arrays**: panels carry Voc, Isc, Vmp, Imp and a Voc temperature
  coefficient, and cables between two solar panels are series or parallel links.
  The array is worked out from them (layout like 3S or 2S2P, string voltage and
  current, power) and checked, in advisory wording, against the charge
  controller's maximum PV voltage (at a cold temperature setting, default
  -10 C), PV input current and PV power. A Solar tab shows each array, and
  the circuit it feeds takes the array's voltage at maximum power.
- **AC and DC aware**: mark devices AC or DC (new devices get it from their
  type) and a new cable's type is chosen from its two ends, with a warning when
  they disagree. A cable cannot carry both AC and DC, a conduit holding both
  gets a warning, and AC cables are drawn dashed and DC solid.
- **Schematics**: several named diagrams of the electrical system. Place
  devices (or create them from a palette by role), drag a wire from one to
  another and the cable and its circuit exist; wires are right-angled and
  coloured by conductor, can be bent, and cables to devices on other pages
  show as labelled stubs. Auto-arrange lays a page out from the supply (the
  first click leaves devices you placed by hand alone, the second arranges
  everything).
  Delete removes the selected wire (with an Undo message; it is deleted for
  good when the message ends) or takes a selected device off the page only.
- A **connect tool** on the floorplan: pick the From and To devices, click
  the route, and the cable gets the drawn route and its measured length.
- A **decluttered floorplan**: device names only on hover or selection, numbered
  marker clusters, a Show section with layer switches and a role filter (kept per
  browser), focus on the selection, and bundled routes with a count.
- **One floorplan at a time**, picked from one list of top and side views, with
  a Split switch that shows both side by side (on by default on wide screens,
  remembered per browser).
- **Fit frames the wiring** on a floorplan, or what is highlighted; All shows
  the whole drawing.
- **Click to see what it is**: a marker or a route on a floorplan shows its
  facts in the side panel, with links to its pages.
- A **floorplan workspace**: the drawing fills the window, with everything else
  in a side panel you can close (a bottom sheet on a phone).
- A **floorplan view**: upload a top-down or side drawing (SVG, PNG,
  JPEG or WebP), calibrate it once with two clicks and a real distance,
  then place devices by clicking (one 3D position shown in both views)
  and draw wire run routes over it. The route's measured length is
  offered next to the recorded length. Several deck plans are supported,
  each with an optional height range. A route that leaves a plan shows
  "continues on <plan>" as a link to the next one, clicking the To device
  ends a route drawn for a wire run, and a wire run can be deleted from the
  route panel (with Undo).
- **Device icons**: every device name is preceded by an icon, a built-in line
  icon picked from the device type (lists, cable and circuit tables, circuit
  diagrams, the schematic palette, pickers and the device page title). Mark
  one of a device's images as its icon and that image is shown instead, also on
  floorplan markers.
- **Photo/file attachments** per cable, device or conduit (JPEG/PNG/WebP/HEIC/
  PDF, 15MB cap), with a "Take photo" button for phone cameras. Devices and
  cables can be duplicated.
- An **auto-generated diagram** per circuit (devices joined by cables), laid out and rendered client-side.
- A configurable **wiring convention** setting (ABYC E-11 / DIN EN ISO
  13297 / freestyle) — drives labeling hints in the UI only, never
  enforced on the data, since not every boat follows one standard.
- Works with **zero internet connectivity**: the webapp's dependencies
  (Preact, `htm`, `dagre`) are vendored into the package, never loaded
  from a CDN — this plugin is meant to work at sea.

## Installation

Install from the SignalK admin UI's **Appstore** (search "wiring"), or:

```sh
cd ~/.signalk
npm install signalk-wiring
```

then restart `signalk-server` — plugin updates don't hot-reload.

Requires **Node.js ≥ 22.13** (see [Why Node ≥ 22.13](#why-node--2213) below).

## Demo mode

A file named `demo-mode-active` in the plugin's data directory
(`<server config>/plugin-config-data/signalk-wiring/`, next to `wiring.db`)
turns demo mode on. The file only has to exist; it can be empty and nothing is
read from it. A server meant for a trade fair or a showroom shows a clean demo
boat after every start. With the file in place, every time the plugin starts
(server restart, or saving the plugin settings):

1. The plugin reads the list of demo files, `demo/manifest.json`, from
   GitHub (`BoatHacks/signalk-wiring`, branch `main`, through
   raw.githubusercontent.com, so the GitHub API's limit of 60 requests an hour
   does not apply) and, if it changed, downloads the files into `demo/` in the
   data directory. Only `demo/wiring.db`, `demo/plans/` and
   `demo/attachments/` are taken. Every file is checked against its checksum
   in the list, size limits apply, and a demo database with a newer schema than the
   plugin knows is refused. If GitHub cannot be reached, or anything is wrong,
   the files already in `demo/` are used and the plugin status says so.
2. The working data is replaced by the demo: `wiring.db` and the `plans/` and
   `attachments/` folders are overwritten with copies of the demo ones. Edits
   made during the demo are gone at the next start. The first time, the existing
   `wiring.db`, `plans/` and `attachments/` are copied to `wiring.db.before-demo`,
   `plans.before-demo/` and `attachments.before-demo/`, and those copies are
   never overwritten afterwards, so an accidental marker file does not cost your
   real data. Without a `demo/wiring.db` (a server that has never reached GitHub)
   the plugin starts with its current data and says so in the status.
3. The Floorplan tab is hidden and the header says "demo mode, some features
   might not work as expected".

The server where the demo content is prepared simply has no `demo-mode-active`
file: its data is never replaced and the Floorplan tab is shown. The old
`showFloorplan` plugin option is gone; an old value in the configuration is
ignored. The demo files themselves are in [demo/](demo/README.md) and are not
part of the npm package.

## Standalone version

The web app also runs without a SignalK server, as a static site
(<https://boathacks.github.io/signalk-wiring/>).
It opens with the fictional demo yacht. You can edit it, start an empty boat or
open your own data, and download your work again. The plugin's own server code
runs in the browser, on SQLite compiled to wasm, and nothing is sent anywhere.

- **Keeping data.** It is stored in the browser. On iPhone and iPad, add the
  page to the Home Screen (Share, Add to Home Screen): Safari can delete the
  data of a site that has not been visited for a week. The installed app works
  offline and has its own storage. Deleting the app or clearing website data
  removes everything, so download a backup.
- **Files.** Download gives a zip laid out like the plugin's data directory
  (`wiring.db`, `attachments/`, `plans/`). Open accepts that zip or a bare
  `wiring.db`. To bring data over from a server, stop the server first and copy
  the files; a running server keeps recent changes in `wiring.db-wal`.
- **Left out:** everything that needs live data (the Live view, switching,
  calibration, path suggestions) and the Floorplan tab.
- **AI assistants** can fill in the data for you in a browser they control.
  They find instructions in [agents.md](standalone/web/agents.md), served with
  the site. What an assistant reads there goes to its provider.

To build it: `node scripts/build-standalone.js` writes `dist/`; serve that
folder with any static web server (on localhost or HTTPS). The `pages` workflow
builds and deploys it for each published release, and can be started by hand. A
fork needs Pages set to deploy from GitHub Actions and the `github-pages`
environment set to accept tags matching `v*`.

## Access & security

Circuit/wire run/device **reads** are anonymous — same as SignalK's
built-in `notes`/`routes` resources — reachable at
`/signalk/v2/api/resources/wiringCircuits` (and `wiringWireRuns`,
`wiringDevices`), and the webapp shell itself
(`/signalk-wiring/`) loads without logging in too. **Writes**,
**attachments**, and the **change log** all require the SignalK admin
login (plan drawings need any logged-in user on signalk-server 2.31 or
later, admin on older servers); a logged-out visitor can browse but not edit, and the webapp
shows a clear message rather than failing silently. If you expose your
SignalK instance beyond your own network, this is controlled by
SignalK's own `allow_readonly` setting. See
[ARCHITECTURE.md §6](ARCHITECTURE.md#6-security-considerations) for the
full reasoning. **Switching and calibration** need a read-write login: the
plugin sends the switch command, so it can refuse a never-remote device, ask
for confirmation and log each action.

## Using the API with an AI assistant

The plugin publishes a full OpenAPI 3.0.3 description of its API, so a bridge
such as the signalk-mcp-server plugin can read it and offer the wiring data to an
AI assistant. There is no MCP server in this plugin: the description is the
interface. How a given bridge discovers and reads it has not been tried here.

- **Address.** The SignalK server serves the document at
  `/skServer/openapi/plugins/signalk-wiring` (for example
  `http://boat.local:3000/skServer/openapi/plugins/signalk-wiring`) and lists it
  in the admin UI under API docs as `plugins/signalk-wiring`. It needs
  signalk-server 2.31 or later and is served for the installed plugin version.
- **Login.** Log in with `POST /signalk/v1/auth/login` (a JSON body with
  `username` and `password`) and send the returned `token` as
  `Authorization: Bearer <token>`. Create a read-only user for the assistant if
  it only needs to look.
- **What is offered.** Every read and write operation: the resource API for
  devices, cables, circuits, conduits, zones, plans, schematic pages and the
  settings (list, read, create or replace, remove), the plugin routes (version,
  plan drawings, device icons, derived data and warnings, circuit diagrams,
  attachments, the change log, the switching table, merge zones, purge), and
  four read-only query routes made for assistants:
  `GET /plugins/signalk-wiring/search` (find devices and cables by words, ranked,
  with why each matched), `.../trace/{deviceId}` (what feeds a device and what it
  feeds, with the protecting fuse or breaker), `.../load-summary` (the numbers and
  warnings of the Load Summary tab) and `.../checks` (the cable check verdicts
  with their reasoning). Every operation has a plain-English description,
  parameters, error cases and, for the main ones, an example.
- **Read-only and admin.** Every `GET` needs only a logged-in user of the
  read-only level; every write (`PUT`, `POST`, `DELETE`, purge, uploads) needs the
  admin login. The document marks each operation with its level.
- **What is not offered.** Switching a relay (`POST /switch`) and steering
  calibration runs are left out of the document on purpose, so an assistant
  cannot act on the boat through it.
- **Advisory.** The data is documentation of one boat's wiring, and the load and
  cable checks are advice, not a safety guarantee.

## Why Node ≥ 22.13

The plugin stores its data with Node's built-in `node:sqlite`, so there is
no native module to build or install, and nothing that can fail to compile on
a boat's Pi. `node:sqlite` is available without a flag from Node 22.13. Until
0.6.8 the plugin used `better-sqlite3`; the data file is the same SQLite file,
so nothing needs migrating.

## Documentation

- [SPEC.md](SPEC.md) — what this plugin does and why (data model,
  domain rules, MVP scope, design decisions).
- [ARCHITECTURE.md](ARCHITECTURE.md) — how it's built (components, data
  storage, API surface, security model).
- [docs/plans/](docs/plans/) — the implementation history, including a
  few corrections made along the way and why.

## Development

```sh
npm install
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report issues, plan larger
changes and send pull requests.

The webapp (`public/`) uses [Preact](https://preactjs.com/) and
[`htm`](https://github.com/developit/htm) (JSX-like syntax without a
build step) plus [`dagre`](https://github.com/dagrejs/dagre) for diagram
layout, all vendored as plain ES modules under `public/vendor/` — see
`public/vendor/README.md` for versions and how to update them. No CDN
dependency, no bundler.

## License

MIT
