# Implementation Plan: 0052 - Device page as a hub, and a cable page

Tracks GitHub issue #29.

## Overview

The device page shows a few unlabelled lines of text and nothing about what the
device is wired to. Cables have no page at all, so a cable label is plain text.
This plan turns the device page into the place where everything about a device
comes together, adds a cable page at `#/cables/<id>`, and makes cable labels
links to it.

## Decisions agreed with the user

- **Editing in both places.** The Cables table keeps its inline form; the cable
  page offers the same form for Edit.
- **Device page check detail: the verdict badge** of the Cables table, with the
  reasoning popover on click. The full result is shown on the cable page.
- **Order:** header and facts, Holds (enclosures), Cables, Circuits, Shown on,
  the battery, bus and switching blocks, Attachments, History. A phone shows the
  same order, so the facts come first.
- **The Floorplan "not drawn" list is left out** of this issue, because
  another change is being made to the Floorplan view at the same time.

## Defaults, reviewed with the user

All kept as proposed.

- **Facts** are labelled fields in a two column grid (one column on a phone):
  Role, Type, Zone, Tags, Inside, Rated power, Trip rating, Nominal voltage,
  Current, Power factor, SignalK path, Switch path and protection, Meter path,
  measured draw, box and icon colors, terminals, notes. Empty fields are left out.
- **Cables on the device page:** one row per cable that starts or ends here, with
  the direction ("to X" or "from X", the other end a link), the cable (a link),
  gauge, length and the check badge. Removed cables are left out unless the
  device itself is removed. A phone shows the rows as stacked cards. An empty
  list says so.
- **Circuits:** every active circuit where the device is the protector, a supply
  or an end, or has one of the circuit's cables (feed or return) on it. Each row
  has the circuit name (a link), its facts and "Protected by" with the fuse or
  breaker.
- **Shown on:** active schematic pages that draw the device, and active
  floorplans where its position falls (a device inside an enclosure is shown
  through the enclosure, and says so). Both as links. An empty section says the
  device is on no page or plan.
- **Cable page:** from and to with terminals, conductors and colors, protocol or
  link kind, gauge, length, conduits (links), circuit (links), zone, tags, notes,
  the full check result inline (the same sections as the popover), history and
  attachments. Actions: Edit, Duplicate, Remove (Delete permanently when it is
  removed). Duplicate opens the prefilled form on the page and then goes to the
  new cable. Removing offers Undo and returns to the list.
- **Link text:** the cable label. Where a cable has no label, the Cables table
  shows "Open" and other lists show "A to B".
- **Where links appear:** Cables table, circuit page, conduit page (which also
  gets "from to" under the label), Dashboard findings (instead of the circuit
  page), Changes tab, Zones page (it already writes the address).

## Approach

1. `public/router.js`: `cables` joins the tabs with an id.
2. `public/deviceHub.js` (new, pure, tested): cables of a device with direction,
   circuits of a device, the schematic pages and floorplans that show it.
3. `public/cableCheckView.js`: the popover body becomes `CheckReasoning`, used by
   the popover and the cable page.
4. `public/app.js`: the new `CableDetail`, the rebuilt `DeviceDetail`, links.
5. `public/dashboard.js`, `public/changes.js`: links to the cable page.
6. `public/style.css`: fact grid and phone cards.

## Test Strategy

- Unit tests for `deviceHub.js` and the router; the Dashboard and Changes link
  tests are updated.
- The existing suite stays green.
- Headless Chromium over the demo data and the live data with every non-GET
  request blocked: device pages (consumer, fuse, enclosure, battery), a cable
  page, the links, at 1100 px and 390 px, day and red night theme, screenshots
  looked at.

## Implementation Steps

- [x] Router and pure helpers with tests.
- [x] Cable page and links.
- [x] Device page sections.
- [x] Styles, CHANGELOG, README, headless checks.

## Files to Create/Modify

`public/app.js`, `public/router.js`, `public/deviceHub.js`,
`public/cableCheckView.js`, `public/dashboard.js`, `public/changes.js`,
`public/style.css`, tests, `CHANGELOG.md`, `README.md`.

## Open questions

None.
