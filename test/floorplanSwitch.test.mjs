import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  setFloorplanShown, floorplanShown, splitOn, loadSplit, saveSplit, SPLIT_STORAGE_KEY, shownPlans, missingAxisOffer,
  loadPanel, savePanel, peekLine, PANEL_STORAGE_KEY
} from '../public/floorplanSwitch.js'
import { DEFAULT_SETTINGS } from '../public/settings.js'

test('the Floorplan tab is shown by default and only an explicit false hides it', () => {
  assert.equal(DEFAULT_SETTINGS.showFloorplan, true)
  setFloorplanShown(undefined)
  assert.equal(floorplanShown(), true)
  setFloorplanShown(false)
  assert.equal(floorplanShown(), false)
  setFloorplanShown(true)
  assert.equal(floorplanShown(), true)
  setFloorplanShown('no')
  assert.equal(floorplanShown(), true)
})

test('split follows the window width until a choice is stored', () => {
  assert.equal(splitOn(null, 1199), false)
  assert.equal(splitOn(null, 1200), true)
  assert.equal(splitOn('on', 390), true)
  assert.equal(splitOn('off', 1920), false)
})

test('the split choice is stored, and blocked or odd storage is harmless', () => {
  const items = new Map()
  const storage = { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) }
  assert.equal(loadSplit(storage), null)
  saveSplit(false, storage)
  assert.equal(items.get(SPLIT_STORAGE_KEY), 'off')
  assert.equal(loadSplit(storage), 'off')
  saveSplit(true, storage)
  assert.equal(loadSplit(storage), 'on')
  items.set(SPLIT_STORAGE_KEY, 'maybe')
  assert.equal(loadSplit(storage), null)
  const blocked = { getItem () { throw new Error('blocked') }, setItem () { throw new Error('blocked') } }
  assert.equal(loadSplit(blocked), null)
  assert.doesNotThrow(() => saveSplit(true, blocked))
})

test('one plan by the last picked group, both in split', () => {
  const topPlan = { id: 't' }
  const sidePlan = { id: 's' }
  assert.deepEqual(shownPlans({ split: true, view: 'side', topPlan, sidePlan }), [topPlan, sidePlan])
  assert.deepEqual(shownPlans({ split: false, view: null, topPlan, sidePlan }), [topPlan])
  assert.deepEqual(shownPlans({ split: false, view: 'side', topPlan, sidePlan }), [sidePlan])
  assert.deepEqual(shownPlans({ split: false, view: 'side', topPlan, sidePlan: null }), [topPlan])
  assert.deepEqual(shownPlans({ split: false, view: 'top', topPlan: null, sidePlan }), [sidePlan])
  assert.deepEqual(shownPlans({ split: true, view: 'top', topPlan: null, sidePlan: null }), [])
})

test('a placement that leaves an axis unset offers the other view', () => {
  assert.deepEqual(missingAxisOffer({ x: 1, y: 2, z: null }, 'top'), { view: 'side', axis: 'height' })
  assert.deepEqual(missingAxisOffer({ x: 1, y: null, z: 3 }, 'side'), { view: 'top', axis: 'athwartships position' })
  assert.equal(missingAxisOffer({ x: 1, y: 2, z: 0 }, 'top'), null)
  assert.equal(missingAxisOffer({ x: 1, y: 0, z: 3 }, 'side'), null)
})

test('the panel choice is stored, and blocked storage is harmless', () => {
  const items = new Map()
  const storage = { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) }
  assert.equal(loadPanel(storage), null)
  savePanel(false, storage)
  assert.equal(items.get(PANEL_STORAGE_KEY), 'closed')
  assert.equal(loadPanel(storage), 'closed')
  savePanel(true, storage)
  assert.equal(loadPanel(storage), 'open')
  const blocked = { getItem () { throw new Error('blocked') }, setItem () { throw new Error('blocked') } }
  assert.equal(loadPanel(blocked), null)
  assert.doesNotThrow(() => savePanel(true, blocked))
})

test('the closed bottom sheet says what the tool is doing', () => {
  assert.equal(peekLine({ tool: 'select', selected: 'Plotter' }), 'Selected: Plotter')
  assert.equal(peekLine({ tool: 'select', selected: null }), 'Highlight, layers and plans')
  assert.equal(peekLine({ tool: 'route', selected: 'C1' }), 'Route of C1')
  assert.equal(peekLine({ tool: 'connect', selected: 'x', connectHint: 'Pick From.' }), 'Pick From.')
  assert.match(peekLine({ tool: 'place', selected: null }), /Choose a device/)
  assert.match(peekLine({ tool: 'live', selected: 'x' }), /switch/)
  assert.equal(peekLine({ tool: 'select', selected: null, listed: 3 }), '3 items here, tap to list')
})
