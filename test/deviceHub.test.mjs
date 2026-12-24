import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cablesOfDevice, circuitsOfDevice, shownOn } from '../public/deviceHub.js'

const cables = [
  { id: 'w1', fromDeviceId: 'fuse', toDeviceId: 'lamp' },
  { id: 'w2', fromDeviceId: 'bat', toDeviceId: 'fuse' },
  { id: 'w3', fromDeviceId: 'fuse', toDeviceId: 'old', status: 'removed' },
  { id: 'w4', fromDeviceId: 'fuse', toDeviceId: 'fuse' }
]

test('cablesOfDevice: direction, other end, a jumper once, removed only on request', () => {
  const rows = cablesOfDevice('fuse', cables)
  assert.deepEqual(rows.map((r) => [r.cable.id, r.direction, r.otherId]), [['w1', 'to', 'lamp'], ['w2', 'from', 'bat'], ['w4', 'to', 'fuse']])
  assert.equal(cablesOfDevice('fuse', cables, { includeRemoved: true }).length, 4)
})

test('circuitsOfDevice: protector, ends, supplies and cables in between; removed circuits out', () => {
  const circuits = [
    { id: 'c1', name: 'B', derived: { protectorId: 'fuse', supplyDeviceIds: ['bat'], endDeviceIds: ['lamp'], cableIds: ['w1'], returnCableIds: [] } },
    { id: 'c2', name: 'A', derived: { protectorId: null, supplyDeviceIds: [], endDeviceIds: [], cableIds: [], returnCableIds: ['w2'] } },
    { id: 'c3', name: 'C', status: 'removed', derived: { protectorId: 'fuse', supplyDeviceIds: [], endDeviceIds: [], cableIds: [], returnCableIds: [] } },
    { id: 'c4', name: 'D' }
  ]
  assert.deepEqual(circuitsOfDevice('fuse', circuits, cables).map((c) => c.id), ['c2', 'c1'])
  assert.deepEqual(circuitsOfDevice('lamp', circuits, cables).map((c) => c.id), ['c1'])
  assert.deepEqual(circuitsOfDevice('nobody', circuits, cables), [])
})

const calibration = { originPx: [0, 0], dir: [1, 0], flip: false, pxPerMeter: 10 }

test('shownOn: own and enclosure placement on schematics and floorplans', () => {
  const devices = [
    { id: 'box', posX: 1, posY: 1, posZ: 3 },
    { id: 'lamp', parentId: 'box' },
    { id: 'pump', posX: 2 }
  ]
  const schematics = [
    { id: 's1', name: 'Box page', devices: [{ deviceId: 'box' }] },
    { id: 's2', name: 'Inside page', devices: [{ deviceId: 'lamp' }] },
    { id: 's3', name: 'Old', status: 'removed', devices: [{ deviceId: 'lamp' }] }
  ]
  const plans = [
    { id: 'p1', name: 'Deck', view: 'top', zMin: 2, zMax: 4, calibration },
    { id: 'p2', name: 'Low deck', view: 'top', zMin: 0, zMax: 2, calibration },
    { id: 'p3', name: 'Side', view: 'side', calibration },
    { id: 'p4', name: 'Uncalibrated', view: 'top' }
  ]
  const r = shownOn('lamp', devices, schematics, plans)
  assert.deepEqual(r.schematics.map((s) => [s.id, s.via]), [['s1', 'box'], ['s2', null]])
  assert.deepEqual(r.plans.map((p) => [p.id, p.via]), [['p1', 'box'], ['p3', 'box']])
  // x only: not placed in the athwartships view
  assert.deepEqual(shownOn('pump', devices, schematics, plans).plans, [])
  assert.deepEqual(shownOn('gone', devices, schematics, plans), { schematics: [], plans: [] })
})
