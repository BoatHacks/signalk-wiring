import { test } from 'node:test'
import assert from 'node:assert/strict'
import { framePoints, frameBox } from '../public/floorFrame.js'
import { calibrationFromClicks } from '../public/floorplan.js'
import { defaultLayers, toggleLayer, toggleRole } from '../public/floorLayers.js'

const size = { x: 0, y: 0, width: 1000, height: 500 }
const plan = { id: 'p', view: 'top', calibration: calibrationFromClicks([0, 100], [100, 100], 10) } // 10 px per meter
const at = (id, x, y, over = {}) => ({ id, posX: x, posY: y, posZ: 0, role: 'consumer', ...over })
const data = (devices, over = {}) => ({
  devices, wireRuns: [], conduits: [], backbones: [], devicesById: new Map(devices.map((d) => [d.id, d])), conduitsById: new Map(), ...over
})

test('frameBox: nothing to frame is null', () => {
  assert.equal(frameBox([], size, 2), null)
})

test('frameBox: one point gets the minimum width in the pane shape, centered on it', () => {
  const box = frameBox([[100, 100]], size, 2)
  assert.deepEqual(box, { x: 0, y: 50, width: 200, height: 100 })
})

test('frameBox: margin, and a tall group widens to the pane shape', () => {
  const wide = frameBox([[0, 0], [500, 10]], size, 2)
  assert.equal(wide.width, 600)
  assert.equal(wide.height, 300)
  const tall = frameBox([[100, 0], [100, 400]], size, 2)
  assert.equal(tall.height, 480)
  assert.equal(tall.width, 960)
  assert.equal(tall.x + tall.width / 2, 100)
})

test('framePoints: drawn devices and routes, less what the switches hide', () => {
  const devices = [at('a', 1, 1), at('b', 9, 1, { role: 'source' }), at('gone', 50, 0, { status: 'removed' }), at('unplaced', null, null)]
  const conduits = [{ id: 'k', route: [{ x: 2, y: 3, z: 0 }, { x: 4, y: 3, z: 0 }] }]
  const d = data(devices, { conduits })
  const layers = defaultLayers()
  assert.equal(framePoints(plan, d, layers).length, 4)
  assert.equal(framePoints(plan, d, toggleRole(layers, 'source')).length, 3)
  assert.equal(framePoints(plan, d, toggleLayer(layers, 'devices')).length, 2)
  assert.equal(framePoints(plan, d, toggleLayer(layers, 'conduits')).length, 2)
  assert.deepEqual(framePoints({ id: 'u', view: 'top' }, d, layers), [])
})

test('framePoints: a highlight takes only its items, an enclosed device its enclosure', () => {
  const devices = [at('box', 1, 1, { role: 'enclosure' }), at('in', null, null, { parentId: 'box' }), at('far', 30, 30)]
  const wireRuns = [{ id: 'r', route: [{ x: 5, y: 5, z: 0 }, { x: 6, y: 5, z: 0 }] }, { id: 'other', route: [{ x: 40, y: 0, z: 0 }, { x: 41, y: 0, z: 0 }] }]
  const only = { deviceIds: new Set(['in']), runIds: new Set(['r']), conduitIds: new Set(), busIds: new Set() }
  const points = framePoints(plan, data(devices, { wireRuns }), defaultLayers(), only)
  assert.equal(points.length, 3)
  const none = { deviceIds: new Set(), runIds: new Set(['nothing']), conduitIds: new Set(), busIds: new Set() }
  assert.deepEqual(framePoints(plan, data(devices, { wireRuns }), defaultLayers(), none), [])
})
