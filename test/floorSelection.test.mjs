import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deviceFacts, cableFacts, conduitFacts, busFacts } from '../public/floorSelection.js'

const devices = [
  { id: 'box', name: 'Panel', role: 'enclosure' },
  { id: 'a', name: 'Fuse', role: 'distribution', parentId: 'box', zoneId: 'z', type: 'fuse' },
  { id: 'b', name: 'Pump' }
]
const byId = new Map(devices.map((d) => [d.id, d]))
const run = { id: 'r', fromDeviceId: 'a', toDeviceId: 'b', gauge: '2.5', gaugeUnit: 'mm2', length: 4, lengthUnit: 'm' }
const circuits = [{ id: 'c', name: 'Bilge', derived: { protectorId: 'a' } }]
const fact = (facts, label) => facts.facts.find((f) => f.label === label)

test('device facts: role, type, zone, circuits and the enclosure it is in', () => {
  const f = deviceFacts(devices[1], { devices, circuits, wireRuns: [run], zonesById: new Map([['z', { name: 'Engine room' }]]) })
  assert.equal(f.title, 'Fuse')
  assert.equal(fact(f, 'Zone').value, 'Engine room')
  assert.equal(fact(f, 'Type').value, 'fuse')
  assert.deepEqual(fact(f, 'Circuits').links, [{ text: 'Bilge', hash: '#/circuits/c' }])
  assert.equal(fact(f, 'Inside').links[0].text, 'Panel')
  assert.equal(f.holds, null)
  assert.deepEqual(f.open, { text: 'Open device', hash: '#/devices/a' })
})

test('device facts: missing fields read none, an enclosure lists what it holds', () => {
  const f = deviceFacts(devices[0], { devices, circuits: [], wireRuns: [], zonesById: new Map() })
  assert.equal(fact(f, 'Type').value, 'none')
  assert.equal(fact(f, 'Zone').value, 'none')
  assert.equal(fact(f, 'Circuits').value, 'none')
  assert.deepEqual(f.holds.map((l) => l.text), ['Fuse'])
})

test('cable facts: ends, sizes, check words and conduits', () => {
  const conduits = [{ id: 'k', name: 'Tray' }]
  const measured = { length: 3.456, complete: false }
  const f = cableFacts({ ...run, conduitIds: ['k'] }, { devicesById: byId, conduits, measured, result: null })
  assert.equal(fact(f, 'From').links[0].hash, '#/devices/a')
  assert.equal(fact(f, 'Gauge').value, '2.5 mm2')
  assert.equal(fact(f, 'Recorded length').value, '4 m')
  assert.equal(fact(f, 'Measured route').value, '3.46 m (incomplete)')
  assert.equal(fact(f, 'Check').value, 'not checked')
  assert.equal(fact(f, 'Conduit').links[0].text, 'Tray')
  assert.equal(f.open.hash, '#/cables/r')
  const loose = cableFacts({ id: 'x' }, { devicesById: byId, conduits: [], measured: { length: 0, complete: true }, result: { verdict: 'ok', missing: [] } })
  assert.equal(fact(loose, 'From').value, 'none')
  assert.equal(fact(loose, 'Gauge').value, 'none')
  assert.equal(fact(loose, 'Check').value, 'checks ok')
})

test('conduit and backbone facts', () => {
  const c = conduitFacts({ id: 'k', name: 'Tray', kind: 'tray', cableIds: ['r', 'gone'] }, { wireRuns: [run], devicesById: byId, measured: { length: 1, complete: true } })
  assert.equal(fact(c, 'Cables').links.length, 1)
  assert.equal(c.open.hash, '#/conduits/k')
  const b = busFacts({ id: 'n', name: 'N2K', taps: [{}, {}] }, { measured: { length: 2, complete: true } })
  assert.equal(fact(b, 'Taps').value, '2')
  assert.equal(fact(b, 'Recorded length').value, 'none')
  assert.equal(b.open.hash, '#/buses/n')
})
