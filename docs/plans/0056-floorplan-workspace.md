# Implementation Plan: 0056 - Floorplan workspace, the drawing first

Tracks GitHub issue #38 (Floorplan: workspace layout with the drawing first).
Builds on plan 0055 (one plan at a time, split).

## Overview

At 1100 px the drawing starts some 500 px down the page, on a phone about
780 px, and each pane has a fixed height whatever the window size. The page
becomes a workspace: one toolbar row, the drawing filling the rest of the
window, and everything else in a side panel, a bottom sheet on a phone.

## Decisions agreed with the user

- **Panel on the right, closable.** A "Panel" button in the toolbar hides it
  and the drawing takes the full width. The choice is remembered per browser.
- **Phone: a peek bar.** Closed, the sheet is one bar at the bottom showing the
  tool and its current input or hint; a tap expands it over about 60 percent of
  the height.
- **Plan setup is a folded "Plans" section** at the end of the panel: scale,
  Recalibrate, Remove plan and Add a plan.
- **Choosing Place device, Draw route, Connect or Live opens the panel**, with
  the tool's inputs and hints at its top.

## Defaults, reviewed with the user

- **Toolbar, one row that wraps:** the five tools, the plan picker with Split,
  and at the end the Panel button.
- **Height:** the workspace takes the window height below the page header and
  tabs, with a floor of 360 px. The page itself does not scroll. In split below
  1100 px the two panes share the height, each at least 220 px, and the drawing
  area scrolls if that does not fit.
- **On the canvas:** the plan name and view as a small overlay at the top left,
  the axis markers stay top right, and Zoom in, Zoom out and Fit become three
  floating buttons (+, −, Fit) at the bottom right. Calibration steps and the
  "not calibrated yet" line (with a Calibrate button) sit above the canvas.
- **Panel order:** tool inputs and hints (including the current selection
  blocks, the Connect form and the Live legend), Highlight (circuit, cable,
  conduit, backbone), Show (layer switches and roles), Not drawn (cables and
  backbones, folded), Legend (folded), Plans (folded). All sections but the
  first stay whatever the tool.
- **Show is one section** for both panes; the role list holds the roles of all
  placed devices.
- **Width:** 320 px, 420 px while the full cable form of Connect is open.
- **The sheet** starts closed on a phone (700 px and narrower). It opens on a
  tap of the bar, and by itself when the Connect finish form appears. Its bar
  holds the "Device to place" select in Place mode, else one line: the selected
  item, or the tool's hint.
- The Panel button's stored choice applies to wide screens only; a tool that
  opens a closed panel does not change the stored choice.
- Errors stay above the workspace. Escape does not close the panel.
- With no plans yet the page stays as today (a note and the Add plan form).
- Add a plan lists in the Plans section; Recalibrate switches to that plan and,
  on a phone, closes the sheet.

## Approach

### 1. Pure helpers (`public/floorplanSwitch.js`, tested)

`loadPanel` and `savePanel` (try/catch), and `peekLine({ tool, selected,
connectHint })` for the bar text.

### 2. Layout (`public/floorplanView.js`, `public/style.css`)

The tab renders toolbar, workspace (panes) and panel. The height is set from
the workspace's measured top. `PlanViewer` loses its heading, button row, Show,
Legend and Plan settings; calibration is started by the tab (a `calibratingId`
state) so the Plans section can do it. The panel content moves out of the
toolbar unchanged where possible; the floorplan legend becomes a plain section.

## Test Strategy

- Unit tests for the helpers.
- Container suite, then a headless check at about 1400, 1100 and 390 px in the
  day and the red night theme with every non-GET request blocked: drawing top
  and height, no page scroll, panel close and reload, each tool, calibration
  start from the panel, phone sheet closed and expanded.

## Implementation Steps

- [x] Helpers with tests.
- [x] Workspace, toolbar, floating buttons.
- [x] Panel sections and calibration from the panel.
- [x] Phone sheet.
- [x] Docs, CHANGELOG, headless checks.

## Files to Create/Modify

`public/floorplanView.js`, `public/floorplanSwitch.js`,
`public/floorplanLegend.js`, `public/style.css`,
`test/floorplanSwitch.test.mjs`, `README.md`, `CHANGELOG.md`.

## Open questions

None.
