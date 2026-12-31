# Implementation Plan: 0059 - Battery banks through fuses and bus bars

Tracks GitHub issue #51.

## Overview

Banks were formed only from cables running directly between two batteries, so
batteries wired through their own fuse and switch to bus bars each showed as a
bank of one.

## Decisions

- Series strings are in parallel when both their positive and their negative
  sides meet through distribution devices. A shared negative alone does not
  count, and neither do strings of different purpose.
- A `bankName` on a battery sets the bank by hand: the same name joins, and a
  named battery is never joined by wiring alone. Links still join.
- Series links stay explicit: nothing infers series from the wiring.
- A bank warns when its strings' cable lengths to the bus bar (positive and
  negative together, plus series links) differ by more than 5 %. The meeting
  point is a device typed as a bus bar, or one where three or more cables of a
  conductor meet. A string with a missing length is left out.

## Test Strategy

Pure cases in `test/banks.test.js`, two through the store, and a click-through
of the Batteries tab and device form.

## Implementation Steps

- [x] Migration 23 (`bank_name`), form field, bank card title.
- [x] Implied parallels and the length warning in `src/banks.js`.
- [x] SPEC.md, ARCHITECTURE.md, README, CHANGELOG, demo database.
