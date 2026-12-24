# Implementation Plan: 0054 - Device form: sections, fields that fit the role, help on demand

Tracks GitHub issue #33.

## Overview

The new device form is about 2200 px tall, every field shows one to three lines
of help, and a plain consumer is asked for paths and bus figures it does not
need. This plan groups the fields into sections, narrows which fields appear,
and moves the long help behind a small "?".

## Decisions agreed with the user

- **Sections:** Basics, Electrical, SignalK and switching, NMEA 2000,
  Appearance, Position. Basics and Electrical start open; the others start
  closed unless they already hold a value.
- **Help opens per field.** One short line stays, a "?" opens the rest.
- **Consumers see Switch path and Meter path only when set.** Confirm before
  switching and Never switch remotely stay for consumers, since they apply to
  devices fed by a switch.
- **LEN** appears when the device has an NMEA 2000 port, sits on a bus, its
  type suggests NMEA 2000, or LEN is already set.

## Defaults, reviewed with the user

Kept as proposed, except the gauge unit: a unit the plugin setting picks
(anything but its AWG default) wins, and only with the default does the unit
last used apply. A new device that shows no LEN field stores no LEN (it used
to store 0).

- **Fields per section.** Basics: name, role, type, inside, zone, tags, notes.
  Electrical: current, rated power, trip rating, ratings, nominal voltage,
  power factor, battery and solar figures, terminals. SignalK and switching:
  SignalK path, switch path, confirm, never switch, meter path and unit, the
  monitoring and PV paths, monitored by. NMEA 2000: LEN. Appearance: the two
  colors. Position: x, y, z.
- **Switch path** shows for distribution and converter devices, for a type that
  names a relay, switch or breaker, and whenever it is set. **Meter path and
  unit** show for distribution, converter, storage and source devices, for a
  shunt, and whenever set.
- **A consumer that switches or meters itself** gets a "Add a switch or meter
  path" button in the SignalK section that shows the two fields.
- **A type suggests NMEA 2000** when it names NMEA 2000, N2K, instrument,
  transducer or AIS.
- **Checkboxes** sit on one line with their label; number inputs are about ten
  characters wide.
- **Gauge unit:** as above.

## Approach

1. `public/deviceFields.js`: the visibility rules (tested).
2. `public/app.js`: the field list gets `section` and short and long help; the
   generic form draws the sections, the "?" and the checkbox rows. Other forms
   are unchanged apart from the checkbox row.
3. `public/gaugeUnit.js` (new, tested): the remembered gauge unit.
4. `public/style.css`.

## Test Strategy

Unit tests for the rules and the remembered unit; the suite stays green;
headless checks at 1100 and 390 px, day and red night theme, with every non-GET
request blocked, and the screenshots looked at.

## Implementation Steps

- [x] Visibility rules and remembered unit, with tests.
- [x] Sections and help in the form.
- [x] Styles, CHANGELOG, headless checks.

## Files to Create/Modify

`public/app.js`, `public/deviceFields.js`, `public/gaugeUnit.js`,
`public/style.css`, tests, `CHANGELOG.md`.

## Open questions

None.
