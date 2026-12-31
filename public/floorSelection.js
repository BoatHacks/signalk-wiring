// What the Floorplan's selection panel says about a clicked device, cable,
// conduit or backbone (plan 0057). Pure: each function returns a title, the
// facts as label and value pairs (a value can be page links) and the page to
// open.
import { hashForState } from './router.js'
import { roleLabel } from './roles.js'
import { cableName, conduitsOfRun } from './conduits.js'
import { circuitsOfDevice } from './deviceHub.js'
import { childrenOf } from './enclosures.js'
import { badgesFor } from './cableChecks.js'

const link = (tab, id, text) => ({ text, hash: hashForState({ tab, id }) })
const open = (tab, id, text) => ({ text, hash: hashForState({ tab, id }) })
const fact = (label, value) => ({ label, value: value === undefined || value === null || value === '' ? 'none' : value })
const linked = (label, links) => ({ label, links, value: links.length ? undefined : 'none' })
const meters = ({ length, complete }) => `${length.toFixed(2)} m${complete ? '' : ' (incomplete)'}`
const withUnit = (value, unit) => (value === undefined || value === null || value === '' ? null : `${value} ${unit || ''}`.trim())
const deviceName = (byId, id) => (byId.get(id) || {}).name || id

export function deviceFacts (device, { devices, circuits, wireRuns, zonesById }) {
  const byId = new Map(devices.map((d) => [d.id, d]))
  const facts = [
    fact('Role', roleLabel(device.role)),
    fact('Type', device.type),
    fact('Zone', (zonesById.get(device.zoneId) || {}).name),
    linked('Circuits', circuitsOfDevice(device.id, circuits, wireRuns).map((c) => link('circuits', c.id, c.name)))
  ]
  if (device.parentId && byId.has(device.parentId)) facts.push(linked('Inside', [link('devices', device.parentId, deviceName(byId, device.parentId))]))
  const holds = device.role === 'enclosure' ? childrenOf(devices, device.id).map((id) => link('devices', id, deviceName(byId, id))) : null
  return { kind: 'device', title: device.name, facts, holds, open: open('devices', device.id, 'Open device') }
}

// `measured` is the route length in meters, `result` the cable check or null.
export function cableFacts (run, { devicesById, conduits, measured, result }) {
  const names = new Map([...devicesById].map(([id, d]) => [id, d.name]))
  const end = (id) => (id && devicesById.has(id) ? [link('devices', id, deviceName(devicesById, id))] : [])
  const checks = result ? badgesFor(result).map((b) => b.text) : []
  const facts = [
    linked('From', end(run.fromDeviceId)),
    linked('To', end(run.toDeviceId)),
    fact('Gauge', withUnit(run.gauge, run.gaugeUnit)),
    ...(run.quantity > 1 ? [fact('Quantity', String(run.quantity))] : []),
    fact('Recorded length', withUnit(run.length, run.lengthUnit)),
    fact('Measured route', meters(measured)),
    fact('Check', checks.length ? checks.join(', ') : 'not checked'),
    linked('Conduit', conduitsOfRun(run, conduits).map((c) => link('conduits', c.id, c.name)))
  ]
  return { kind: 'run', title: cableName(run, names), facts, open: open('cables', run.id, 'Open') }
}

export function conduitFacts (conduit, { wireRuns, devicesById, measured }) {
  const names = new Map([...devicesById].map(([id, d]) => [id, d.name]))
  const cables = (conduit.cableIds || []).map((id) => wireRuns.find((r) => r.id === id && r.status !== 'removed')).filter(Boolean)
  return {
    kind: 'conduit',
    title: conduit.name,
    facts: [
      fact('Kind', conduit.kind),
      fact('Measured route', meters(measured)),
      linked('Cables', cables.map((r) => link('cables', r.id, cableName(r, names))))
    ],
    open: open('conduits', conduit.id, 'Open')
  }
}

export function busFacts (bus, { measured }) {
  return {
    kind: 'bus',
    title: bus.name,
    facts: [
      fact('Recorded length', withUnit(bus.length, bus.lengthUnit)),
      fact('Measured route', meters(measured)),
      fact('Taps', String((bus.taps || []).length))
    ],
    open: open('buses', bus.id, 'Open')
  }
}
