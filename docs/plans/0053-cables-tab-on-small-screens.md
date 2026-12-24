# Implementation Plan: 0053 - Cables tab: cards on a phone, one row menu, no empty columns

Tracks GitHub issue #32. Only the Cables part of issue #12 is taken here.

## Overview

The Cables table has up to 13 columns and five icon buttons per row. At 1100 px
the last columns and the actions are off screen, and on a phone only From and
part of To show. This plan draws cables as cards on a phone, puts the row
actions into one menu and leaves out empty columns.

## Decisions agreed with the user

- **Empty columns hide automatically.** No column chooser.
- **Card title is the cable label** (or "A to B"), then From and To with their
  icons, then gauge, length, check result and circuit in a compact line.
- **Edit stays a button on wide screens**, next to a menu with Duplicate,
  Remove, Attachments and History. On a phone everything is in the menu.
- **#12:** only the Cables tab is changed.

## Defaults, reviewed with the user

All kept as proposed. In the build the table also got tighter cells, wrapping
names and badges and a minimum width for From and To, so that all columns fit
at 1100 px.

- **Cards below 700 px**, the table from 700 px.
- **Columns that can hide:** Conduits, Gauge, Length, Zone, Circuit, Checks, and
  Status when every visible cable is active. A column hides when every visible
  (filtered) row is empty in it. The checkbox, From, To, Conductors, Cable and
  the actions always show. A hidden column that is the current sort key keeps
  the sort.
- **Menu:** a button with a 48 px target on every screen; a small list that
  closes on a choice, on Escape and on a press outside, and stays on screen.
  Remove is "Delete permanently" for a removed cable. Attachments and History
  open under the row or card as they do now.
- **Card:** the checkbox at the top left, the menu at the top right. The status
  shows only when it is not active, zone and tags only when set. Protocol and
  link badges follow the title. A card has no conductors line.
- **Phone extras:** a "Select all shown" checkbox and the "Sort by" control of
  the card lists (From, To, Cable, Conduits, Gauge, Length, Zone, Checks,
  Status). Bulk actions work as before.

## Approach

1. `public/cableList.js` (new, pure, tested): which columns are empty.
2. `public/rowMenu.js` (new): the menu button and list.
3. `public/app.js`: the Cables tab renders cards or table, using a media query.
4. `public/style.css`: card and menu styles.

## Test Strategy

Unit tests for the column rule; the suite stays green; headless checks at 1100
and 390 px, day and red night theme, with every non-GET request blocked and the
screenshots looked at.

## Implementation Steps

- [x] Column rule and tests.
- [x] Row menu.
- [x] Cards, hidden columns, styles.
- [x] CHANGELOG, headless checks.

## Files to Create/Modify

`public/app.js`, `public/cableList.js`, `public/rowMenu.js`, `public/style.css`,
tests, `CHANGELOG.md`.

## Open questions

None.
