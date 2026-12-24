# Implementation Plan: 0055 - One floorplan at a time, split view on wide screens

Tracks GitHub issue #39 (Floorplan: one plan at a time, with a split view on
wide screens). Plan 0027 left this out as a follow up.

## Overview

The Floorplan page always shows two panes, a top view and a side view, with two
button rows that pick the plan for each pane. On a phone the panes stack to
about 2500 px of page. The page now shows one plan at a time by default, picked
from one grouped picker, and a "Split" switch shows a top view and a side view
together where there is room.

## Decisions agreed with the user

- **Picker: grouped buttons** (option A in the mockup). One wrapping row, "Top
  views" with its plans, then "Side views" with its plans, every plan one click
  away.
- **Place device in single view** offers both ways on: after a click that
  leaves an axis unset, a notice says which axis is missing and has two
  buttons, "Switch to side view" (or "top view") and "Split". The device stays
  chosen, so the next click completes the position.
- **Draw route in single view** keeps today's behaviour (a new point takes the
  third axis from the previous one) and only adds a sentence to the tool hint.
- **Split is on by default from 1200 px** of window width.

## Defaults, reviewed with the user

- The switch is a checkbox "Split" at the end of the picker row. It is shown
  only when there is at least one top view and at least one side view.
- Until the switch is used, split follows the window width, also when the
  window is resized or turned. Using it stores the choice in the browser
  (`signalk-wiring-floorplan-split`), which then applies at every width. With
  storage blocked the choice lasts for the page.
- Split turned on below 1100 px stacks the two panes, as today. From 1100 px
  they sit side by side.
- The single view shows the plan picked last, in either group. The plan id in
  the URL picks it too; with neither, the first top view, or the first side view
  when there is no top view.
- In split, each group keeps its own pick and both picked buttons are active.
  Going back to one view keeps the plan picked last.
- A "continues on" arrow and the plan links switch the single view to that
  plan, whatever its group.
- With only one plan there is no picker row.
- The notice after a Place click shows only in single view, only when a plan of
  the other view exists and only while that device is still chosen. It names the
  missing axis: "height" after a top view click, "athwartships position" after a
  side view click. It goes when the position is complete, when another device or
  tool is chosen, or when split is turned on.
- The pane heading, the zoom buttons, Show and Plan settings stay per pane; the
  workspace layout (issue #38) rearranges them later.

## Approach

### 1. Pure helpers (`public/floorplanSwitch.js`, tested)

- `splitOn(stored, width)`: the stored choice when there is one, else width of
  1200 px or more.
- `loadSplit` and `saveSplit`, wrapped in try/catch.
- `shownPlans({ split, view, topPlan, sidePlan })`: the plans to draw.
- `missingAxisOffer(position, view)`: `{ view, axis }` for the other view when
  an axis is unset, else null.

### 2. The page (`public/floorplanView.js`, `public/style.css`)

A `view` state ('top' or 'side') next to `topId` and `sideId`, a split state
with a resize listener, the new picker row in place of the two button rows, and
the notice in the toolbar. The panes keep `.floorplan-pair`, which gets two
columns only when two panes are shown.

## Test Strategy

- Unit tests for the helpers, including blocked storage.
- Container suite, then a headless check at about 1400, 1100 and 390 px in the
  day and the red night theme with every non-GET request blocked: picker, split
  default and switch, stored choice after reload, the Place notice (with writes
  blocked, checked up to the request).

## Implementation Steps

- [x] Helpers with tests.
- [x] Picker, single view, split switch.
- [x] Place notice and route hint.
- [x] Docs, CHANGELOG, headless checks.

## Files to Create/Modify

`public/floorplanSwitch.js`, `public/floorplanView.js`, `public/style.css`,
`test/floorplanSwitch.test.mjs`, `README.md`, `CHANGELOG.md`.

## Open questions

None.
