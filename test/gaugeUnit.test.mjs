import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preferredGaugeUnit, rememberGaugeUnit } from '../public/gaugeUnit.js'

const store = (value) => ({ v: value, getItem () { return this.v }, setItem (k, v) { this.v = v } })

test('preferredGaugeUnit: a chosen setting wins, else the last saved unit, else AWG', () => {
  assert.equal(preferredGaugeUnit('mm2', store('AWG')), 'mm2')
  assert.equal(preferredGaugeUnit('AWG', store('mm2')), 'mm2')
  assert.equal(preferredGaugeUnit('AWG', store(null)), 'AWG')
  assert.equal(preferredGaugeUnit('AWG', store('junk')), 'AWG')
  assert.equal(preferredGaugeUnit('AWG', null), 'AWG')
})

test('rememberGaugeUnit: only real units are kept', () => {
  const s = store(null)
  rememberGaugeUnit('mm2', s)
  rememberGaugeUnit('', s)
  assert.equal(s.v, 'mm2')
})
