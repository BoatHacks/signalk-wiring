# Implementation Plan: Issue #53 / parallel cable runs

## Overview
Heavy loads are often wired with parallel runs (4 x 10 mm², 2 x 95 mm²). One
cable record should describe them: gauge, length and quantity.

## Relevant SPEC/ARCHITECTURE Sections
SPEC.md §4 (cables) and the cable checks; docs/cable-checks.md.

## Approach
A nullable `quantity` on `wire_runs` (empty means 1), meaning parallel runs of
each conductor. Runs of different size or length stay separate cables, as the
issue suggests. Checks: ampacity and copper cross section times the runs, and
every run counts towards derating.

## Test Strategy
Unit tests for the store, checks, form helpers and CSV import; a click-through
of the standalone build.

## Implementation Steps
- [x] Migration and validation
- [x] Checks
- [x] Form, bulk edit, lists, import, API descriptions
- [x] Docs

## Files to Create/Modify
`src/store.js`, `public/cableChecks.js`, `public/cableForm.js`, `public/app.js`,
`public/gauge.js`, `public/import.js`, and the docs.
