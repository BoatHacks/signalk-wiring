// Pure helpers for the cable form (plan 0014): which conductors a cable
// carries, how the form values become a wire run and back, which terminals
// are worth asking for, and the default for the negative landing.

import { describeConnector } from './connectors.js'
import { isSolarPanel } from './solar.js'

// DC first: the three common choices. AC and earth sit behind "More".
export const CABLE_KINDS = [
  { value: 'positive', label: 'Positive', conductors: ['positive'], more: false },
  { value: 'negative', label: 'Negative', conductors: ['negative'], more: false },
  { value: 'both', label: 'Positive + negative', conductors: ['positive', 'negative'], more: false },
  { value: 'line', label: 'AC line', conductors: ['line'], more: true },
  { value: 'ac', label: 'AC line, neutral and earth', conductors: ['line', 'neutral', 'earth'], more: true },
  { value: 'earth', label: 'Earth', conductors: ['earth'], more: true },
  { value: 'signal', label: 'Signal or data', conductors: ['signal'], more: true }
]

export const CONDUCTOR_LABELS = {
  positive: 'Positive',
  negative: 'Negative',
  line: 'AC line',
  neutral: 'AC neutral',
  earth: 'Earth',
  signal: 'Signal or data'
}

// The colour a new cable's conductors start with. A starting value only: the
// field can be changed or emptied.
export const DEFAULT_CONDUCTOR_COLORS = {
  positive: 'red',
  negative: 'black',
  line: 'brown',
  neutral: 'blue',
  earth: 'green/yellow'
}

export function defaultColorFor (conductor) {
  return DEFAULT_CONDUCTOR_COLORS[conductor] || ''
}

export function kindByValue (value) {
  return CABLE_KINDS.find((k) => k.value === value) || CABLE_KINDS[0]
}

// The kind that matches a cable's conductors, so editing opens on it.
// A cable with none listed is a single positive conductor. Anything that
// matches no kind is 'custom': the editor keeps its conductors as they are.
export function kindOfConductors (conductors) {
  const types = (conductors || []).map((c) => c.conductor)
  if (types.length === 0) return 'positive'
  const found = CABLE_KINDS.find((k) =>
    k.conductors.length === types.length && k.conductors.every((c) => types.includes(c)))
  return found ? found.value : 'custom'
}

// The negative landing to offer first: the device the most recently listed
// live cable lands its negative on at the supply end. Cables are in the order
// they were listed, so the last one wins. Null when no cable has one yet.
export function defaultNegativeLanding (cables) {
  for (let i = cables.length - 1; i >= 0; i--) {
    const cable = cables[i]
    if (cable.status === 'removed') continue
    const negative = (cable.conductors || []).find((c) => c.conductor === 'negative')
    if (!negative) continue
    const landing = negative.fromDeviceId || (kindOfConductors(cable.conductors) === 'negative' ? cable.fromDeviceId : null)
    if (landing) return landing
  }
  return null
}

// Devices that can take a negative landing: bus bars and other distribution
// devices, and batteries and sources (a post). Newest-used first is the
// caller's job; this keeps them in the given order.
export function negativeLandingCandidates (devices) {
  return devices.filter((d) =>
    d.status !== 'removed' && ['distribution', 'storage', 'source'].includes(d.role || 'consumer'))
}

// Terminals are asked for only where they remove ambiguity: on a converter
// (each port is a side of it) and on a device with several terminals.
export function needsTerminal (device) {
  if (!device) return false
  const terminals = device.terminals || []
  return terminals.length > 0 && (device.role === 'converter' || terminals.length > 1)
}

// The label of a terminal in an end picker: its name, then the port and the
// connector in brackets when they are recorded ("B+ (M8 stud)").
export function terminalLabel (t) {
  const extra = [t.port, describeConnector(t)].filter(Boolean).join(', ')
  return extra ? `${t.name} (${extra})` : t.name
}

// The terminals of a device that suit a conductor type, in order.
export function terminalOptions (device, conductor) {
  return ((device && device.terminals) || []).filter((t) => t.conductor === conductor)
}

const blank = (v) => v === '' || v === null || v === undefined

// What a cable carries (plan 0037): a label with a colour on the schematic and
// the floorplan. The values are the ones the server accepts.
export const PROTOCOLS = [
  { value: 'nmea2000', label: 'NMEA 2000 cable' },
  { value: 'seatalk1', label: 'Seatalk-1' },
  { value: 'nmea0183', label: 'NMEA 0183' },
  { value: 'sensor', label: 'Sensor' },
  { value: 'ethernet', label: 'Ethernet' },
  { value: 'canbus', label: 'CAN bus' },
  { value: 'usb', label: 'USB' },
  { value: 'hdmi', label: 'HDMI' },
  { value: 'serial', label: 'Serial (RS-232, RS-485, TTL)' },
  { value: 'coax', label: 'Coaxial (antenna, RF)' },
  { value: 'other', label: 'Other signal' }
]

export function protocolLabel (value) {
  const found = PROTOCOLS.find((p) => p.value === value)
  return found ? found.label : ''
}

// Link type between two batteries (plan 0020): a parallel link carries
// positive and negative, a series link is a single positive conductor.
export const LINK_CHOICES = [
  { value: 'parallel', label: 'Parallel link', kind: 'both' },
  { value: 'series', label: 'Series link', kind: 'positive' }
]

// What a link joins: 'battery' when both ends are storage devices, 'panel' when
// both are solar panels (plan 0048), else null.
export function linkSubject (from, to) {
  if (!from || !to) return null
  if ((from.role || 'consumer') === 'storage' && (to.role || 'consumer') === 'storage') return 'battery'
  if (isSolarPanel(from) && isSolarPanel(to)) return 'panel'
  return null
}

// The link choice applies only when both ends are batteries or both are solar panels.
export function linkApplies (from, to) {
  return linkSubject(from, to) !== null
}

// The cable type a link choice sets.
export function linkKind (link) {
  const found = LINK_CHOICES.find((l) => l.value === link)
  return found ? found.kind : null
}

// The link to send: the chosen one (parallel unless set) when the ends are
// both storage; null when they are not but a link is stored (clears it);
// undefined (not sent at all) for every other cable.
export function resolveLink (values, from, to, storedLink = null) {
  if (linkApplies(from, to)) return values.link === 'series' ? 'series' : 'parallel'
  return storedLink ? null : undefined
}

// Form values -> wire run resource.
//   values: { fromDeviceId, toDeviceId, kind, colors: {conductor: text},
//             negativeLandingId, terminals: {conductor: {from, to}},
//             existingConductors (kept as they are for a 'custom' kind),
//             gauge, gaugeUnit, length, lengthUnit, cableLabel, zoneId, tags,
//             notes }
// With `defaults` (a new cable), a colour the user never touched (undefined,
// as opposed to emptied on purpose) gets the conductor's default colour.
export function buildCablePayload (values, { defaults = false } = {}) {
  const out = {
    fromDeviceId: values.fromDeviceId,
    toDeviceId: values.toDeviceId
  }
  for (const key of ['gauge', 'length']) if (!blank(values[key])) out[key] = Number(values[key])
  for (const key of ['gaugeUnit', 'lengthUnit', 'cableLabel', 'notes']) if (!blank(values[key])) out[key] = values[key]
  // Cleared zone and tags must reach the server, so they are always sent.
  out.zoneId = blank(values.zoneId) ? null : values.zoneId
  if (values.tags !== undefined) out.tags = values.tags
  if (values.link !== undefined) out.link = values.link || null
  if (values.protocol !== undefined) out.protocol = values.protocol || null
  // One run is stored as nothing, and clearing the field must reach the server.
  if (values.quantity !== undefined) out.quantity = blank(values.quantity) || Number(values.quantity) === 1 ? null : Number(values.quantity)

  if (values.kind === 'custom') {
    out.conductors = values.existingConductors || []
    return out
  }
  const kind = kindByValue(values.kind)
  const both = kind.conductors.includes('negative') && kind.conductors.includes('positive')
  out.conductors = kind.conductors.map((conductor) => {
    const terminals = (values.terminals && values.terminals[conductor]) || {}
    const given = values.colors ? values.colors[conductor] : undefined
    const color = given === undefined && defaults ? defaultColorFor(conductor) : given
    const c = {
      conductor,
      color: blank(color) || !String(color).trim() ? null : String(color).trim(),
      fromTerminal: blank(terminals.from) ? null : terminals.from,
      toTerminal: blank(terminals.to) ? null : terminals.to
    }
    // The negative of a two-conductor cable starts on its own device (a
    // negative bus bar or battery post), not at the fuse the positive uses.
    if (both && conductor === 'negative' && !blank(values.negativeLandingId) && values.negativeLandingId !== values.fromDeviceId) {
      c.fromDeviceId = values.negativeLandingId
    }
    return c
  })
  return out
}

// Wire run resource -> form values (the reverse of buildCablePayload).
export function cableToValues (cable) {
  const conductors = cable.conductors || []
  const kind = kindOfConductors(conductors)
  const colors = {}
  const terminals = {}
  for (const c of conductors) {
    colors[c.conductor] = c.color || ''
    terminals[c.conductor] = { from: c.fromTerminal || '', to: c.toTerminal || '' }
  }
  const negative = conductors.find((c) => c.conductor === 'negative')
  return {
    fromDeviceId: cable.fromDeviceId || '',
    toDeviceId: cable.toDeviceId || '',
    kind,
    colors,
    terminals,
    negativeLandingId: kind === 'both' ? (negative && negative.fromDeviceId) || cable.fromDeviceId || '' : '',
    existingConductors: conductors,
    gauge: cable.gauge ?? '',
    gaugeUnit: cable.gaugeUnit || '',
    quantity: cable.quantity ?? '',
    length: cable.length ?? '',
    lengthUnit: cable.lengthUnit || '',
    cableLabel: cable.cableLabel || '',
    zoneId: cable.zoneId || '',
    tags: cable.tags || [],
    notes: cable.notes || '',
    link: cable.link || null,
    protocol: cable.protocol || ''
  }
}

// A readable name for a cable: its label, else "From to To".
export function cableTitle (cable, deviceNameById) {
  if (cable.cableLabel) return cable.cableLabel
  const name = (id) => (id ? deviceNameById.get(id) || '?' : '?')
  return `${name(cable.fromDeviceId)} to ${name(cable.toDeviceId)}`
}

// What to check before saving; returns a message or null.
export function validateCable (values) {
  if (!values.fromDeviceId) return 'Choose the supply side (From).'
  if (!values.toDeviceId) return 'Choose the load side (To).'
  if (values.fromDeviceId === values.toDeviceId) {
    // A jumper between two terminals of one device is fine; the two ends must
    // then name different terminals.
    const ends = Object.values(values.terminals || {})
    const apart = ends.some((t) => t && t.from && t.to && t.from !== t.to)
    if (!apart) return 'From and To are the same device: choose two different terminals, one for each end.'
  }
  return null
}

// The circuits a cable is part of, from the circuit resources: its own feed
// circuit and every circuit its negative serves.
export function circuitsOfCable (cableId, circuits) {
  return circuits
    .filter((c) => c.status !== 'removed' && c.derived &&
      (c.derived.cableIds.includes(cableId) || c.derived.returnCableIds.includes(cableId)))
    .map((c) => ({ circuit: c, via: c.derived.cableIds.includes(cableId) ? 'feed' : 'return' }))
}

// Bulk edit: the partial write for one cable from the bulk form. Blank
// fields leave the cable alone; only what the user filled in is sent. Tags
// are added to the cable's own tags, never replacing them.
export function buildBulkPayload (values, cable) {
  const out = {}
  if (!blank(values.gauge)) out.gauge = Number(values.gauge)
  if (!blank(values.gaugeUnit)) out.gaugeUnit = values.gaugeUnit
  if (!blank(values.quantity)) out.quantity = Number(values.quantity)
  if (!blank(values.length)) out.length = Number(values.length)
  if (!blank(values.lengthUnit)) out.lengthUnit = values.lengthUnit
  if (!blank(values.cableLabel) && values.cableLabel.trim()) out.cableLabel = values.cableLabel.trim()
  if (values.clearZone) out.zoneId = null
  else if (!blank(values.zoneId)) out.zoneId = values.zoneId
  const add = (values.addTags || []).filter((t) => !blank(t))
  if (add.length > 0) {
    const have = cable.tags || []
    const merged = [...have]
    for (const t of add) if (!merged.some((x) => x.toLowerCase() === t.toLowerCase())) merged.push(t)
    if (merged.length !== have.length) out.tags = merged
  }
  return out
}
