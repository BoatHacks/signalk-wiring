# Implementation Plan: 0057 - A selection panel on the Floorplan

Tracks GitHub issue #41 (Floorplan: selection panel for a clicked device or
cable). Builds on the workspace of plan 0056.

## Overview

A marker is a dot and a name, hover does not exist on touch screens, and the
lists for a cluster or a bundle pop up over the drawing. A click on anything on
a plan now says what it is in a "Selection" section at the top of the side
panel, with links to its page.

## Decisions agreed with the user

- **The cluster and bundle lists move into the panel.** Dragging a device out
  of a cluster list onto the plan keeps working on wide screens. (The popover
  the issue names, `public/cablePopover.js`, is only the Connect finish form,
  which is in the panel since plan 0056.)
- **Closed panel or sheet:** on a wide screen the panel opens for a selection
  and closes again when it is cleared, the stored choice stays. On a phone the
  sheet stays closed and its bar shows the name with an "Open" link.
- **Actions per tool:** Select shows the facts, Open, Remove placement (device)
  and Deselect. Draw route shows the same facts plus today's route actions (use
  measured length, undo point, delete point, delete cable). Place device shows
  the facts and Remove placement. Connect and Live show no selection.

## Defaults, reviewed with the user

- **Select also picks lines:** a click on a cable, conduit or backbone selects
  it (8 px around the line, 22 px for a finger). Selecting a line clears a
  selected device and the other way round, in Select.
- **Device facts:** icon, name, role, type, zone, the circuits it is on (links),
  "Open device". An enclosure also lists what it holds, as today.
- **Cable facts:** label, from and to (links), gauge, recorded length, measured
  route, the check result as words with the reasoning folded under it, the
  conduits it runs in (links), "Open".
- **Conduit facts:** name, kind, measured route, cables along it (links),
  "Open". **Backbone facts:** name, recorded length, measured route, taps,
  "Open".
- **Cluster list:** a click on a name selects that device and shows its facts
  (today it goes to the device page); a "back to list" button returns. The
  grips are hidden on a phone.
- **Bundle list:** a click on a name selects that cable or conduit, as today.
- Escape and a click on empty canvas clear the list and the selection.
- A double tap on a marker still opens the device page.
- The circuit highlight is not a selection: it stays in Highlight.
- Check results are advisory, with the same wording as on the Cables tab.

## Approach

### 1. Pure helper (`public/floorSelection.js`, tested)

Builds the facts of a device, cable, conduit or backbone from the loaded
records: label and value pairs, each with an optional page link.

### 2. The page (`public/floorSelectionPanel.js`, `public/floorplanView.js`)

A component renders the facts and actions. The cluster and bundle lists become
state of the tab instead of `PlanViewer`, which registers its drag handler for
the grips. The data hook also loads zones. `escapeStep` learns to close a list.

## Test Strategy

- Unit tests for the helper (missing fields, enclosure, cable without check,
  cable in conduits) and for the Escape step.
- Container suite, then a headless check at about 1100 and 390 px in the day
  and the red night theme with every non-GET request blocked: click a marker,
  a line, a cluster and a bundle; closed panel; phone bar and sheet.

## Implementation Steps

- [x] Helper with tests.
- [x] Selection section, line clicks, lists in the panel.
- [x] Panel opening and the phone bar.
- [x] Docs, CHANGELOG, headless checks.

## Files to Create/Modify

`public/floorSelection.js`, `public/floorSelectionPanel.js`,
`public/floorplanView.js`, `public/floorplan.js`, `public/floorplanSwitch.js`,
`public/style.css`, tests,
`README.md`, `CHANGELOG.md`.

## Open questions

None.
