import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hiddenColumns } from '../public/cableList.js'

const none = { circuitsOf: () => [], resultOf: () => undefined }

test('hiddenColumns: a column empty in every visible cable is hidden, status too while all are active', () => {
  const cables = [{ status: 'active' }, { status: 'active', gauge: 2.5, tags: ['audio'] }]
  assert.deepEqual([...hiddenColumns(cables, none)].sort(), ['checks', 'circuit', 'conduits', 'length', 'status'])
})

test('hiddenColumns: one cable with a value keeps the column', () => {
  const cables = [{ status: 'active' }, { status: 'removed', conduitIds: ['c'], length: 2, zone: 'salon', gauge: 1 }]
  const options = { circuitsOf: (c) => c.length ? [{}] : [], resultOf: (c) => c.length ? { verdict: 'ok', missing: [] } : { verdict: 'exempt' } }
  assert.deepEqual([...hiddenColumns(cables, options)], [])
})

test('hiddenColumns: nothing to judge with no cables', () => {
  assert.equal(hiddenColumns([], none).size, 0)
})
