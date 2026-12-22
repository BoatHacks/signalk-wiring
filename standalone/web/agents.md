# Filling in wiring data: guide for AI assistants

This app documents a boat's electrical wiring. A person has asked you to enter
or check data in it. All data lives in their browser. There is no server, so
you can only write through the app as it is open in that browser.

## Before you write

1. Ask the person for their source: notes, photos, a parts list, a
   spreadsheet. Enter only what the source says. Leave a field out when you do
   not know it. Never guess a wire gauge, a fuse rating or a length: the app
   runs safety related checks on them.
2. Look at the bar at the top of the app. "Demo boat" is a fictional example.
   For the person's own boat, ask them to choose "Boat file", then "New empty
   boat". That replaces what is stored, so they should choose it themselves.
3. Ask them to use "Boat file", "Download" for a backup before large changes.
4. Tell them that what you read from the app goes to your provider.

## How to write

If you can run JavaScript in the open page, use `fetch`. These addresses are
answered inside the browser. They do not work from anywhere else.

```js
const base = '/signalk/v2/api/resources'
const list = async (type) => (await fetch(`${base}/${type}`)).json()   // { id: record }
const save = async (type, record, id = crypto.randomUUID()) => {
  const res = await fetch(`${base}/${type}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(record)
  })
  if (!res.ok) throw new Error((await res.json()).message)
  return id
}
```

`PUT` creates the record, or changes only the fields you send when the id
exists. `DELETE` on the same address marks a record removed. Read what is
there first, so you do not add a device or cable twice. Reload the page to see
your changes.

If you can only click and type, use the Devices and Cables tabs. The Cables tab
also imports a CSV file. If you cannot use a browser at all, prepare that CSV
and give it to the person.

## Order

1. Zones (`wiringZones`): `{ "name": "Engine bay" }`.
2. Devices (`wiringDevices`).
3. Cables (`wiringWireRuns`), which point at devices by id.
4. Conduits (`wiringConduits`), if any, with `cableIds`.

Circuits are worked out from the cables. Do not create them. You may change the
`name` or `notes` of one.

## Devices

`name` is needed. `role` is one of `consumer` (the default), `source`,
`storage`, `distribution` (switches, fuses, breakers, bus bars, panels),
`converter` (inverter, charger, DC-DC), `enclosure`, `ground`. Useful fields:
`type` (for example "Battery", "Fuse", "Bus bar", "Cabin light"),
`ratedPowerW`, `tripRatingA` (fuse or breaker), `nominalVoltage`,
`current` (`ac` or `dc`), `capacityAh`, `chemistry`, `makeModel`, `zoneId`,
`notes`.

```js
const battery = await save('wiringDevices', { name: 'House battery', type: 'Battery', role: 'storage', nominalVoltage: 12, capacityAh: 200 })
const fuse = await save('wiringDevices', { name: 'Light fuse', type: 'Fuse', role: 'distribution', tripRatingA: 10 })
const light = await save('wiringDevices', { name: 'Saloon light', type: 'Cabin light', ratedPowerW: 10 })
const negative = await save('wiringDevices', { name: 'Negative bus', type: 'Bus bar', role: 'distribution' })
```

## Cables

A cable runs from one device to another, in the direction of supply to load.
`conductors` lists its cores: `conductor` is `positive`, `negative`, `line`,
`neutral`, `earth` or `signal`, with an optional `color`. A conductor that ends
somewhere else, such as a negative on a bus bar, has its own `fromDeviceId` or
`toDeviceId`. Other fields: `gauge` with `gaugeUnit` (`AWG` or `mm2`),
`length` with `lengthUnit` (`m` or `ft`), `cableLabel`, `zoneId`, `notes`.

```js
await save('wiringWireRuns', { fromDeviceId: battery, toDeviceId: fuse, gauge: 6, gaugeUnit: 'mm2', length: 0.4, lengthUnit: 'm', conductors: [{ conductor: 'positive', color: 'red' }] })
await save('wiringWireRuns', { fromDeviceId: fuse, toDeviceId: light, gauge: 1.5, gaugeUnit: 'mm2', length: 4, lengthUnit: 'm', conductors: [{ conductor: 'positive', color: 'red' }, { conductor: 'negative', color: 'black', fromDeviceId: negative }] })
```

## Check your work

`fetch('/plugins/signalk-wiring/derived')` lists warnings. Read `wiringCircuits`
and see that each load hangs on the fuse the source says. Tell the person what
you entered, what you left empty and what looks wrong in their source.

The full description of the records is in `openapi.json` next to this file.
