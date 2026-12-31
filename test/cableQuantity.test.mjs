// Parallel cable runs (issue #53, plan 0060).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCable, explain } from '../public/cableChecks.js'
import { formatGauge } from '../public/gauge.js'
import { buildCablePayload, buildBulkPayload, cableToValues } from '../public/cableForm.js'
import { parseCombinedGauge } from '../public/import.js'

const { Store } = createRequire(import.meta.url)('../src/store.js')

const cable = (extra) => ({ id: 'w', gauge: 10, gaugeUnit: 'mm2', length: 5, lengthUnit: 'm', conductors: [{ conductor: 'positive' }], ...extra })
const circuits = [{ name: 'c', ratingA: 120, ratedA: 100, measuredA: null, voltage: 12, ac: false, critical: false, powerFactor: 1 }]

test('parallel runs add up for ampacity and voltage drop', () => {
  const one = checkCable(cable(), { circuits })
  const two = checkCable(cable({ quantity: 2 }), { circuits })
  assert.equal(one.ampacity.verdict, 'fail')
  assert.equal(two.ampacity.verdict, 'ok')
  assert.equal(two.ampacity.deratedA, one.ampacity.deratedA * 2)
  assert.ok(Math.abs(two.drop.dropPercent - one.drop.dropPercent / 2) < 1e-9)
  assert.match(explain(two).sections[0].lines.join(' '), /2 parallel runs/)
})

test('every run counts for derating', () => {
  const r = checkCable(cable({ quantity: 4 }), { circuits })
  assert.equal(r.ampacity.conductorCount, 4)
  assert.equal(r.ampacity.deratingFactor, 0.6)
})

test('text, form values and CSV cells', () => {
  assert.equal(formatGauge(95, 'mm2', 2), '2 × 95 mm²')
  assert.equal(formatGauge(95, 'mm2', 1), '95 mm²')
  assert.equal(cableToValues({ quantity: 3 }).quantity, 3)
  assert.equal(buildCablePayload({ kind: 'positive', quantity: '1' }).quantity, null)
  assert.equal(buildCablePayload({ kind: 'positive', quantity: '4' }).quantity, 4)
  assert.deepEqual(buildBulkPayload({ quantity: '2' }, {}), { quantity: 2 })
  assert.deepEqual(parseCombinedGauge('2 x 95 mm²'), { gauge: 95, unit: 'mm2', quantity: 2 })
})

test('the store keeps a whole quantity and refuses others', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qty-'))
  const store = new Store(join(dir, 'db.sqlite'))
  try {
    const made = store.create('wireRun', { quantity: '2' })
    assert.equal(made.quantity, 2)
    assert.equal(store.update('wireRun', made.id, { quantity: null }).quantity, null)
    for (const bad of [0, 1.5, 100, 'two']) assert.throws(() => store.update('wireRun', made.id, { quantity: bad }), /quantity/)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
