'use strict'

// Battery banks (plans 0020 and 0059), derived from the storage devices and the
// cables. Pure: no store, no clock. A cable between two storage devices joins
// them; its link type says how: series (batteries in a string) or parallel
// (strings side by side, the default for a cable with no link). Strings are
// also in parallel when both their positive and their negative sides meet
// through distribution devices (fuses, switches, bus bars, shunts), and when
// they carry the same bank name. Only series strings in parallel can be
// reduced; anything else is reported as a warning and gets no totals.

const { deriveCircuits } = require('./circuits')
const { reduceToStrings } = require('./seriesParallel')

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const sum = (list) => list.reduce((a, b) => a + b, 0)
const unique = (list) => [...new Set(list)].sort(byString)

function deriveBanks ({ devices = [], cables = [], circuits } = {}) {
  const live = new Map(devices.filter((d) => d.status !== 'removed' && d.role === 'storage').map((d) => [d.id, d]))
  const links = cables
    .filter((c) => c.status !== 'removed' && c.fromDeviceId !== c.toDeviceId &&
      live.has(c.fromDeviceId) && live.has(c.toDeviceId))
    .sort((a, b) => byString(a.id, b.id))
  const circuitList = circuits || deriveCircuits({ devices, cables }).circuits

  // Group the batteries that are joined by a link, then those in parallel
  // without one.
  const sets = unionFind(live.keys())
  for (const c of links) sets.union(c.fromDeviceId, c.toDeviceId)
  const implied = impliedParallels(devices, cables, live, links)
  for (const c of implied) sets.union(c.fromDeviceId, c.toDeviceId)
  const find = sets.find
  const groups = new Map()
  for (const id of [...live.keys()].sort(byString)) {
    const root = find(id)
    if (!groups.has(root)) groups.set(root, { ids: [], cables: [], implied: [] })
    groups.get(root).ids.push(id)
  }
  for (const c of links) groups.get(find(c.fromDeviceId)).cables.push(c)
  for (const c of implied) groups.get(find(c.fromDeviceId)).implied.push(c)

  return [...groups.values()]
    .map((g) => {
      const bank = buildBank(g, live, circuitList, directProtectors(g.ids, cables, circuitList))
      const unequal = unequalLengths(bank.strings, g.cables, devices, cables, live)
      if (unequal) bank.warnings.push(unequal)
      return bank
    })
    .sort((a, b) => byString(a.batteryIds[0], b.batteryIds[0]))
}

function unionFind (ids) {
  const parent = new Map([...ids].map((id) => [id, id]))
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x }
  const union = (a, b) => {
    const ra = find(a); const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  return { find, union }
}

const nameKey = (d) => (typeof d.bankName === 'string' ? d.bankName.trim().toLowerCase() : '')

const FEET_TO_M = 0.3048
// A cable's length in metres, or null when none is recorded.
function lengthMetres ({ length, lengthUnit }) {
  const n = num(length)
  if (n === null || n <= 0) return null
  return String(lengthUnit || '').trim().toLowerCase() === 'ft' ? n * FEET_TO_M : n
}
const add = (a, b) => (a === null || b === null ? null : a + b)

// The wiring of one conductor around the distribution devices: from a battery
// or distribution device to the distribution devices a cable reaches. A
// converter, load, source or another battery ends the walk.
function conductorGraph (conductor, devices, cables, live) {
  const passive = new Set(devices.filter((d) => d.status !== 'removed' && d.role === 'distribution').map((d) => d.id))
  const next = new Map()
  const edge = (from, to, metres) => {
    if (!passive.has(to) || !(passive.has(from) || live.has(from))) return
    if (!next.has(from)) next.set(from, [])
    next.get(from).push({ to, metres })
  }
  for (const cable of [...cables].sort((a, b) => byString(a.id, b.id))) {
    if (cable.status === 'removed') continue
    const list = cable.conductors && cable.conductors.length > 0 ? cable.conductors : [{ conductor: 'positive' }]
    for (const c of list) {
      if (c.conductor !== conductor) continue
      const from = c.fromDeviceId || cable.fromDeviceId
      const to = c.toDeviceId || cable.toDeviceId
      edge(from, to, lengthMetres(cable))
      edge(to, from, lengthMetres(cable))
    }
  }
  return next
}

// The distribution devices reached from any of the batteries, each with the
// cables and the length in metres of the shortest way there (length null when
// a cable on that way has none recorded).
function reach (graph, batteryIds) {
  const found = new Map()
  let front = batteryIds.map((id) => ({ id, metres: 0 }))
  for (let hops = 1; front.length > 0; hops++) {
    const following = []
    for (const at of front) {
      for (const { to, metres } of graph.get(at.id) || []) {
        if (found.has(to)) continue
        const step = { id: to, hops, metres: add(at.metres, metres) }
        found.set(to, step)
        following.push(step)
      }
    }
    front = following
  }
  return found
}

// The parallel joins that no battery-to-battery cable records, one per pair of
// series strings:
// - strings with the same bank name are one bank;
// - strings without a name are in parallel when they have the same purpose and
//   both their positive and negative sides meet. A shared negative alone is
//   normal between separate banks.
function impliedParallels (devices, cables, live, links) {
  const sets = unionFind(live.keys())
  for (const c of links) if (c.link === 'series') sets.union(c.fromDeviceId, c.toDeviceId)
  const strings = new Map()
  for (const id of [...live.keys()].sort(byString)) {
    const root = sets.find(id)
    if (!strings.has(root)) strings.set(root, [])
    strings.get(root).push(id)
  }
  const positive = conductorGraph('positive', devices, cables, live)
  const negative = conductorGraph('negative', devices, cables, live)
  const units = [...strings.values()].map((ids) => ({
    id: ids[0],
    name: unique(ids.map((id) => nameKey(live.get(id))).filter(Boolean)).join('\n'),
    purpose: unique(ids.map((id) => live.get(id).purpose).filter(Boolean)).join('\n'),
    positive: reach(positive, ids),
    negative: reach(negative, ids)
  }))
  const meet = (a, b) => [...a.keys()].some((x) => b.has(x))
  const joins = []
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]; const b = units[j]
      const same = a.name || b.name
        ? a.name === b.name
        : a.purpose === b.purpose && meet(a.positive, b.positive) && meet(a.negative, b.negative)
      if (same) joins.push({ fromDeviceId: a.id, toDeviceId: b.id, link: 'parallel' })
    }
  }
  return joins
}

// The devices that can be where batteries meet: bus bars by type, and any
// device where three or more cables of the conductor come together. A fuse or
// switch on one battery's own way is neither.
function meetingPoints (conductor, devices, cables) {
  const points = new Set(devices.filter((d) => /bus ?bar/i.test(d.type || '')).map((d) => d.id))
  const ends = new Map()
  for (const cable of cables) {
    if (cable.status === 'removed') continue
    const list = cable.conductors && cable.conductors.length > 0 ? cable.conductors : [{ conductor: 'positive' }]
    for (const c of list) {
      if (c.conductor !== conductor) continue
      for (const id of [c.fromDeviceId || cable.fromDeviceId, c.toDeviceId || cable.toDeviceId]) {
        ends.set(id, (ends.get(id) || 0) + 1)
      }
    }
  }
  for (const [id, n] of ends) if (n >= 3) points.add(id)
  return points
}

// Parallel strings share current evenly only when the cables to the bus bar are
// equally long. Compared per string: the positive and the negative way to the
// nearest meeting point all strings reach, plus its series links. A string with
// a length missing is left out, and without a meeting point nothing is said.
const LENGTH_TOLERANCE = 0.05
function unequalLengths (strings, cables, devices, allCables, live) {
  if (!strings || strings.length < 2) return null
  const totals = strings.map((ids) => {
    const members = new Set(ids)
    return cables
      .filter((c) => c.link === 'series' && members.has(c.fromDeviceId))
      .reduce((total, c) => add(total, lengthMetres(c)), 0)
  })
  const names = new Map(devices.map((d) => [d.id, d.name || d.id]))
  for (const conductor of ['positive', 'negative']) {
    const graph = conductorGraph(conductor, devices, allCables, live)
    const ways = strings.map((ids) => reach(graph, ids))
    const points = meetingPoints(conductor, devices, allCables)
    const common = [...ways[0].keys()].filter((id) => points.has(id) && ways.every((w) => w.has(id)))
    if (common.length === 0) return null
    const hops = (id) => ways.reduce((total, w) => total + w.get(id).hops, 0)
    common.sort((a, b) => hops(a) - hops(b) || byString(a, b))
    ways.forEach((w, i) => { totals[i] = add(totals[i], w.get(common[0]).metres) })
  }
  const known = totals.map((metres, i) => ({ metres, ids: strings[i] })).filter((t) => t.metres !== null)
  if (known.length < 2) return null
  const lengths = known.map((t) => t.metres)
  const longest = Math.max(...lengths)
  if (longest - Math.min(...lengths) <= longest * LENGTH_TOLERANCE) return null
  const list = known.map((t) => `${t.ids.map((id) => names.get(id)).join(' + ')} ${Math.round(t.metres * 100) / 100} m`)
  return {
    code: 'unequal-cable-lengths',
    message: `Cable lengths to the bus bar differ (positive and negative together): ${list.join(', ')}. Parallel batteries share current evenly only when these match.`
  }
}

// The fuses and breakers that sit on a bank's own output: walking back from the
// protector along the positive cables reaches a battery of the bank before
// another protector. Every circuit further downstream (behind a main fuse, on a
// bus bar) also traces back to the battery, but it is protected by the main
// fuse, not by its own fuse as far as the bank is concerned.
const POSITIVE = new Set(['positive', 'line'])
function directProtectors (ids, cables, circuitList) {
  const idSet = new Set(ids)
  const protectors = new Set(circuitList.map((c) => c.protectorId).filter(Boolean))
  const feeders = new Map() // device id -> devices that feed it
  for (const cable of cables) {
    if (cable.status === 'removed' || cable.link === 'series' || cable.link === 'parallel') continue
    const conductor = (cable.conductors || []).find((c) => POSITIVE.has(c.conductor))
    if (!conductor) continue
    const from = conductor.fromDeviceId || cable.fromDeviceId
    const to = conductor.toDeviceId || cable.toDeviceId
    if (!feeders.has(to)) feeders.set(to, [])
    feeders.get(to).push(from)
  }
  const direct = new Set()
  for (const p of protectors) {
    const seen = new Set([p])
    const stack = [p]
    while (stack.length) {
      const node = stack.pop()
      for (const prev of feeders.get(node) || []) {
        if (seen.has(prev)) continue
        seen.add(prev)
        if (idSet.has(prev)) { direct.add(p); continue }
        if (protectors.has(prev)) continue
        stack.push(prev)
      }
    }
  }
  return direct
}

function buildBank ({ ids, cables, implied }, live, circuitList, direct) {
  const members = ids.map((id) => live.get(id))
  const warnings = []
  const strings = reduceToStrings(ids, [...cables, ...implied])
  const idSet = new Set(ids)

  const chemistries = unique(members.map((d) => d.chemistry).filter(Boolean))
  if (chemistries.length > 1) {
    warnings.push({ code: 'mixed-chemistries', message: `Mixed chemistries in one bank: ${chemistries.join(', ')}.` })
  }
  for (const c of cables) {
    if (c.link === 'series') continue
    const a = num(live.get(c.fromDeviceId).nominalVoltage)
    const b = num(live.get(c.toDeviceId).nominalVoltage)
    if (a !== null && b !== null && a !== b) {
      warnings.push({
        code: 'parallel-voltage-mismatch',
        cableId: c.id,
        message: `A parallel link joins batteries of different voltage (${a} V and ${b} V).`
      })
    }
  }

  const missing = []
  for (const d of members) {
    const fields = []
    if (num(d.capacityAh) === null) fields.push('capacityAh')
    if (num(d.nominalVoltage) === null) fields.push('nominalVoltage')
    if (fields.length) missing.push({ deviceId: d.id, fields })
  }

  // Only a link can put differently named batteries in one bank.
  const names = new Map(members.filter(nameKey).map((d) => [nameKey(d), d.bankName.trim()]))
  if (names.size > 1) {
    warnings.push({ code: 'bank-names-differ', message: `Linked batteries have different bank names: ${[...names.values()].sort(byString).join(', ')}.` })
  }

  const bank = {
    name: names.size === 1 ? [...names.values()][0] : null,
    batteryIds: ids,
    cableIds: cables.map((c) => c.id).sort(byString),
    strings: strings || [],
    layout: null,
    voltage: null,
    capacityAh: null,
    usableAh: null,
    energyWh: null,
    usableEnergyWh: null,
    complete: missing.length === 0 && strings !== null,
    missing,
    chemistries,
    monitorDeviceIds: unique(members.map((d) => d.monitorDeviceId).filter(Boolean)),
    protectedBy: unique(circuitList
      .filter((c) => c.protectorId && direct.has(c.protectorId) && (c.supplyDeviceIds || []).some((id) => idSet.has(id)))
      .map((c) => c.protectorId)),
    warnings
  }

  if (!strings) {
    warnings.push({
      code: 'not-reducible',
      message: 'These links do not make series strings in parallel (a cycle, a branch or a mixed link), so no totals are given.'
    })
    return bank
  }

  const lengths = unique(strings.map((s) => s.length))
  if (lengths.length === 1) {
    bank.layout = { series: strings[0].length, parallel: strings.length, label: `${strings[0].length}S${strings.length}P` }
  } else {
    warnings.push({ code: 'uneven-strings', message: 'The strings have different numbers of batteries.' })
  }

  // A string's voltage needs every nominal voltage in it; its capacity is its
  // weakest known battery. Unknown values are left out, never made up.
  const volts = strings.map((s) => {
    const v = s.map((id) => num(live.get(id).nominalVoltage))
    return v.every((x) => x !== null) ? sum(v) : null
  }).filter((v) => v !== null)
  if (volts.length) {
    bank.voltage = Math.min(...volts)
    if (new Set(volts).size > 1) {
      warnings.push({ code: 'strings-differ-in-voltage', message: `The strings differ in voltage (${unique(volts.map(String)).join(' V, ')} V).` })
    }
  }
  const caps = strings.map((s) => {
    const c = s.map((id) => num(live.get(id).capacityAh)).filter((x) => x !== null)
    return c.length ? Math.min(...c) : null
  }).filter((c) => c !== null)
  if (caps.length) bank.capacityAh = sum(caps)
  const fractions = members.map((d) => num(d.usableFraction)).filter((x) => x !== null)
  if (bank.capacityAh !== null && fractions.length) bank.usableAh = bank.capacityAh * Math.min(...fractions)
  if (bank.voltage !== null && bank.capacityAh !== null) bank.energyWh = bank.voltage * bank.capacityAh
  if (bank.voltage !== null && bank.usableAh !== null) bank.usableEnergyWh = bank.voltage * bank.usableAh
  return bank
}

module.exports = { deriveBanks }
