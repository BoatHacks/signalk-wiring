import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deviceFieldVisible, acConsumerIds, cleanTerminals, portNames, describeTerminal, ratedLine } from '../public/deviceFields.js'

test('trip rating shows on distribution devices, nominal voltage on batteries and sources', () => {
  assert.equal(deviceFieldVisible('tripRatingA', { role: 'distribution' }), true)
  assert.equal(deviceFieldVisible('tripRatingA', { role: 'consumer' }), false)
  assert.equal(deviceFieldVisible('nominalVoltage', { role: 'storage' }), true)
  assert.equal(deviceFieldVisible('nominalVoltage', { role: 'source' }), true)
  assert.equal(deviceFieldVisible('nominalVoltage', { role: 'distribution' }), false)
  assert.equal(deviceFieldVisible('name', { role: 'consumer' }), true)
})

test('power factor shows only on a consumer whose circuit is AC', () => {
  const ctx = { deviceId: 'd1', acDeviceIds: new Set(['d1']) }
  assert.equal(deviceFieldVisible('powerFactor', { role: 'consumer' }, ctx), true)
  assert.equal(deviceFieldVisible('powerFactor', { role: 'consumer' }, { deviceId: 'd2', acDeviceIds: new Set(['d1']) }), false)
  assert.equal(deviceFieldVisible('powerFactor', { role: 'storage' }, ctx), false)
  assert.equal(deviceFieldVisible('powerFactor', { role: 'consumer' }, {}), false)
  assert.equal(deviceFieldVisible('powerFactor', { role: 'consumer' }, { acDeviceIds: new Set(['d1']) }), false) // not saved yet
})

test('terminals show for converters, batteries and distribution, and for others only if present', () => {
  assert.equal(deviceFieldVisible('terminals', { role: 'converter' }), true)
  assert.equal(deviceFieldVisible('terminals', { role: 'storage' }), true)
  assert.equal(deviceFieldVisible('terminals', { role: 'consumer' }), false)
  assert.equal(deviceFieldVisible('terminals', { role: 'consumer', terminals: [{ name: 'x' }] }), true)
})

test('AC consumer ids come from live AC circuits only', () => {
  const ids = acConsumerIds([
    { status: 'active', derived: { ac: true, endDeviceIds: ['a', 'b'] } },
    { status: 'active', derived: { ac: false, endDeviceIds: ['c'] } },
    { status: 'removed', derived: { ac: true, endDeviceIds: ['d'] } },
    { status: 'active', derived: null }
  ])
  assert.deepEqual([...ids].sort(), ['a', 'b'])
})

test('cleanTerminals trims, drops nameless rows and normalises numbers and ports', () => {
  assert.deepEqual(cleanTerminals([
    { name: ' DC + ', conductor: 'positive', voltage: '12', port: ' DC in ' },
    { name: '', conductor: 'negative' },
    { name: 'AC L', conductor: 'line', voltage: '', port: '' }
  ]), [
    { name: 'DC +', conductor: 'positive', voltage: 12, port: 'DC in', connector: null, size: null, gender: null, pins: null },
    { name: 'AC L', conductor: 'line', voltage: null, port: null, connector: null, size: null, gender: null, pins: null }
  ])
  assert.deepEqual(cleanTerminals(undefined), [])
})

test('port names are distinct and in order; terminals describe themselves', () => {
  const t = [{ name: 'a', port: 'DC in' }, { name: 'b', port: 'AC out' }, { name: 'c', port: 'DC in' }, { name: 'd' }]
  assert.deepEqual(portNames(t), ['DC in', 'AC out'])
  assert.equal(describeTerminal({ name: 'DC +', conductor: 'positive', voltage: 12, port: 'DC in' }), 'DC +, positive, 12 V, port DC in')
})

import { terminalPreset } from '../public/deviceFields.js'

test('standard terminals: DC-DC converter and MultiPlus, none for a plain type', () => {
  const dcdc = terminalPreset('DC-DC converter')
  assert.deepEqual(dcdc.terminals.map((t) => t.name), ['DC in +', 'DC in -', 'DC out +', 'DC out -'])
  assert.deepEqual(dcdc.terminals.map((t) => t.port), ['DC in', 'DC in', 'DC out', 'DC out'])
  const multi = terminalPreset('Victron MultiPlus-II 48/5000')
  assert.deepEqual([...new Set(multi.terminals.map((t) => t.port))], ['DC in', 'AC in', 'AC out 1', 'AC out 2', 'VE.Bus', 'Relay 1', 'Relay 2'])
  assert.equal(new Set(multi.terminals.map((t) => t.name)).size, multi.terminals.length)
  assert.equal(terminalPreset('Bilge pump'), null)
  assert.equal(terminalPreset('MPPT charger').terminals[2].port, 'Battery')
})

test('rating fields show for the distribution role only', () => {
  for (const key of ['ratedAcA', 'ratedAcV', 'ratedDcA', 'ratedDcV']) {
    assert.equal(deviceFieldVisible(key, { role: 'distribution' }), true)
    for (const role of ['consumer', 'storage', 'source', 'converter']) {
      assert.equal(deviceFieldVisible(key, { role }), false)
    }
  }
})

test('ratedLine writes the AC and DC ratings as one line', () => {
  assert.equal(ratedLine({ ratedDcA: 300, ratedDcV: 58 }), 'Rated: DC 300 A, 58 V')
  assert.equal(ratedLine({ ratedAcA: 16, ratedAcV: 230, ratedDcA: 16, ratedDcV: 48 }), 'Rated: AC 16 A, 230 V; DC 16 A, 48 V')
  assert.equal(ratedLine({ ratedAcV: 230 }), 'Rated: AC 230 V')
  assert.equal(ratedLine({ ratedDcA: null, ratedAcA: null }), null)
  assert.equal(ratedLine({}), null)
})

test('an enclosure has no terminals, rated power or current field', () => {
  assert.equal(deviceFieldVisible('terminals', { role: 'enclosure', terminals: [{ name: 'x' }] }), false)
  assert.equal(deviceFieldVisible('ratedPowerW', { role: 'enclosure' }), false)
  assert.equal(deviceFieldVisible('current', { role: 'enclosure' }), false)
  assert.equal(deviceFieldVisible('ratedPowerW', { role: 'consumer' }), true)
  assert.equal(deviceFieldVisible('current', { role: 'distribution' }), true)
})

test('presets can be listed and added without repeating a port (plan 0037)', async () => {
  const { terminalPresetList, newPresetTerminals, deviceFieldVisible, NMEA2000_PORT } = await import('../public/deviceFields.js')
  const list = terminalPresetList()
  const n2k = list.find((p) => p.label === 'NMEA 2000 device')
  assert.ok(n2k)
  assert.deepEqual(n2k.terminals.map((t) => [t.name, t.conductor, t.port]), [[NMEA2000_PORT, 'signal', NMEA2000_PORT]])
  assert.deepEqual(newPresetTerminals([{ name: 'nmea 2000' }], n2k.terminals), [])
  assert.equal(newPresetTerminals([{ name: 'DC +' }], n2k.terminals).length, 1)
  // the terminals editor shows for a consumer whose type has standard ports
  assert.equal(deviceFieldVisible('terminals', { role: 'consumer', type: 'NMEA 2000 device', terminals: [] }), true)
  assert.equal(deviceFieldVisible('terminals', { role: 'consumer', type: 'Fan', terminals: [] }), false)
})

test('LEN only for NMEA 2000: port, bus, type or a stored LEN', () => {
  const v = (values, ctx) => deviceFieldVisible('len', values, ctx)
  assert.equal(v({ role: 'consumer', type: 'Light', len: '0' }), false)
  assert.equal(v({ role: 'consumer', type: 'AIS transceiver' }), true)
  assert.equal(v({ role: 'consumer', type: 'NMEA 2000 device' }), true)
  assert.equal(v({ role: 'consumer', terminals: [{ name: 'x', port: 'NMEA 2000' }] }), true)
  assert.equal(v({ role: 'consumer' }, { onBus: true }), true)
  assert.equal(v({ role: 'consumer' }, { initial: { len: 2 } }), true)
  assert.equal(v({ role: 'consumer' }, { initial: { len: 0 } }), false)
  assert.equal(v({ role: 'enclosure' }, { onBus: true }), false)
})

test('switch and meter paths: by role and type, when set, or when asked for', () => {
  const v = (key, values, ctx) => deviceFieldVisible(key, values, ctx)
  assert.equal(v('switchPath', { role: 'consumer' }), false)
  assert.equal(v('switchPath', { role: 'distribution' }), true)
  assert.equal(v('switchPath', { role: 'consumer', type: 'Relay module' }), true)
  assert.equal(v('switchPath', { role: 'consumer', switchPath: 'a.b' }), true)
  assert.equal(v('switchPath', { role: 'consumer', switchPath: '' }, { initial: { switchPath: 'a.b' } }), true)
  assert.equal(v('switchPath', { role: 'consumer' }, { revealPaths: true }), true)
  assert.equal(v('meterPath', { role: 'storage' }), true)
  assert.equal(v('meterUnit', { role: 'consumer' }), false)
  assert.equal(v('meterPath', { role: 'consumer', type: 'Shunt' }), true)
})
