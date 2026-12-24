# Implementation Plan: 0058 - Fit frames the wiring

Tracks GitHub issue #40 (Floorplan: Fit frames the wiring, not the whole
drawing).

## Overview

Fit shows the whole drawing. On a side profile with a mast the hull, where
nearly every device is, gets about a fifth of the pane. Fit and the first view
now frame what is drawn on the plan, and the whole drawing is one button away.

## Decisions agreed with the user

- **Highlighting does not move the view.** While a circuit, cable, conduit or
  backbone is highlighted, Fit frames those items.
- **A fourth floating button**, "All", shows the whole drawing.
- **The frame holds what is drawn:** device markers and cable, conduit and
  backbone routes after the layer and role switches, with a 10 percent margin,
  never narrower than a fifth of the drawing, and the whole drawing when there
  is nothing.

## Defaults, reviewed with the user

- The first view of a plan is framed once, when it appears (also after picking
  another plan). Later changes, moving a device, switching layers, resizing,
  Split or calibrating, leave the view alone.
- The frame takes the shape of the pane, so markers keep their usual size on
  screen also for a tall, narrow group.
- When none of the highlighted items is on a plan, Fit on that plan frames all
  its wiring.
- A highlighted cable brings its two end devices, a backbone its tap devices,
  and a device inside an enclosure counts as the enclosure's marker.
- A selected device alone does not change what Fit frames.

## Approach

### 1. Pure helpers (`public/floorFrame.js`, tested)

- `framePoints(plan, data, layers, only)`: the drawing coordinates of
  everything drawn, or of the highlighted items in `only`.
- `frameBox(points, size, aspect)`: the view box with margin, minimum width
  and the pane's aspect, or null without points.

### 2. The page (`public/floorplanView.js`)

`PlanViewer` frames on first appearance and on Fit, and gets the All button.

## Test Strategy

- Unit tests for both helpers: no points, one point, a tall group, layers and
  roles off, a highlight that is not on the plan, enclosures.
- Container suite, then a headless check at about 1100 and 390 px in the day
  and the red night theme with every non-GET request blocked.

## Implementation Steps

- [x] Helpers with tests.
- [x] First view, Fit and All.
- [x] Docs, CHANGELOG, headless checks.

## Files to Create/Modify

`public/floorFrame.js`, `public/floorplanView.js`, `test/floorFrame.test.mjs`,
`README.md`, `CHANGELOG.md`.

## Open questions

None.
