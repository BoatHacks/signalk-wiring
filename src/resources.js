'use strict'

function toCamelKey (key) {
  return key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
}

function toSnakeKey (key) {
  return key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())
}

// Columns holding structured data (a wire run's route, a plan's
// calibration, an item's tags). The database keeps them as JSON text so the change log
// records one diff per column; resources expose them as real values.
const JSON_COLUMNS = new Set(['route', 'calibration', 'tags', 'cable_ids'])

// The shape each of them has to have.
const isList = (v) => Array.isArray(v)
const JSON_SHAPES = {
  route: { ok: isList, what: 'a list of points' },
  calibration: { ok: (v) => typeof v === 'object' && !isList(v), what: 'an object' },
  tags: { ok: (v) => isList(v) && v.every((t) => typeof t === 'string'), what: 'a list of text' },
  cable_ids: { ok: isList, what: 'a list' }
}

// A stored value that cannot be read (written before writes were checked)
// counts as unset, so that one bad record does not break the whole list.
function readJson (column, text) {
  try {
    const value = JSON.parse(text)
    return value !== null && JSON_SHAPES[column].ok(value) ? value : null
  } catch (e) {
    return null
  }
}

function checkJsonFields (value) {
  for (const column of ['route', 'calibration', 'tags']) {
    const given = value[column]
    if (given !== undefined && given !== null && !JSON_SHAPES[column].ok(given)) {
      throw new Error(`${column} must be ${JSON_SHAPES[column].what}`)
    }
  }
}

// Flags kept as 0/1 in the database and served as true/false.
const BOOLEAN_COLUMNS = new Set(['confirm_switching', 'never_remote', 'terminator_a', 'terminator_b'])

function rowToResource (row) {
  if (!row) return row
  const out = {}
  for (const [k, v] of Object.entries(row)) {
    // An unset current is absent, not null (plan 0019).
    if (k === 'current' && (v === null || v === undefined)) continue
    out[toCamelKey(k)] = JSON_COLUMNS.has(k) && typeof v === 'string'
      ? readJson(k, v)
      : BOOLEAN_COLUMNS.has(k) && v !== null && v !== undefined ? Boolean(v) : v
  }
  return out
}

// What a device's latest accepted calibration run says (plan 0017), or null.
// A group run, made on a shared switch, lists the switch and its consumers.
function measuredOf (run) {
  if (!run) return null
  return {
    runId: run.id,
    method: run.method,
    at: run.ended_at || run.started_at,
    avgW: run.avg_w,
    peakW: run.peak_w,
    dutyCycle: run.duty_cycle,
    confidence: run.confidence,
    estimate: Boolean(run.estimate),
    group: Array.isArray(run.consumer_ids) && run.consumer_ids.length > 0
      ? { switchDeviceId: run.switch_device_id || run.device_id, consumerIds: run.consumer_ids }
      : null
  }
}

// A calibration run as a resource: camelCase, JSON parsed, flags boolean.
function runToResource (run) {
  if (!run) return run
  const out = {}
  for (const [k, v] of Object.entries(run)) out[toCamelKey(k)] = k === 'estimate' ? Boolean(v) : v
  return out
}

// An enclosure lists what it holds (`contents`, direct, and `allContents`,
// nested too) and the cables crossing its boundary (`boundaryCables`), the
// outer ports of its box (plan 0024).
function withEnclosure (store, resource, info) {
  if (resource.role !== 'enclosure') return resource
  return { ...resource, ...(info || store.enclosureInfo(resource.id)) }
}

function resourceToRow (resource) {
  const out = {}
  for (const [k, v] of Object.entries(resource)) {
    const key = toSnakeKey(k)
    out[key] = JSON_COLUMNS.has(key) && v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  }
  return out
}

// Cable assignments ride along on the two resources they connect: a conduit
// lists the ids of its cables (`cableIds`) and a wire run, which is the
// cable, lists the conduits it passes through in order (`conduitIds`). Both
// are read from the join table; when a write carries one it replaces that
// side's assignments, and when it is absent assignments are left alone.
function withAssignments (kind, resource, maps) {
  if (kind === 'conduit') return { ...resource, cableIds: maps.byConduit[resource.id] || [] }
  if (kind === 'wireRun') return { ...resource, conduitIds: maps.byCable[resource.id] || [] }
  return resource
}

// A circuit resource is its record plus what the cables imply (plan 0014):
// rating, voltage, AC or DC, whether anything protects it, and the devices
// and cables it spans. `derived` is null for a circuit that no longer exists.
function withDerived (resource, derived) {
  const found = derived.circuits.find((c) => c.key === resource.key)
  if (!found) return { ...resource, derived: null }
  const cableIds = new Set([...found.cableIds, ...found.returnCableIds])
  const deviceIds = new Set(found.deviceIds)
  const warnings = derived.warnings.filter((w) =>
    (w.cableId && cableIds.has(w.cableId)) || (w.deviceId && (deviceIds.has(w.deviceId) || found.endDeviceIds.includes(w.deviceId))))
  return {
    ...resource,
    cableIds: found.cableIds,
    derived: {
      protectorId: found.protectorId,
      unprotected: found.unprotected,
      ratingA: found.ratingA,
      voltage: resource.voltage != null ? resource.voltage : found.voltage,
      derivedVoltage: found.voltage,
      ac: found.ac,
      cableIds: found.cableIds,
      returnCableIds: found.returnCableIds,
      implicitReturnDeviceIds: found.implicitReturnDeviceIds,
      noEarthDeviceIds: found.noEarthDeviceIds || [],
      deviceIds: found.deviceIds,
      supplyDeviceIds: found.supplyDeviceIds,
      endDeviceIds: found.endDeviceIds,
      ...(found.busLoads ? { busLoads: found.busLoads } : {}),
      warnings
    }
  }
}

// Only these fields of a circuit record are set from outside.
const CIRCUIT_EDITABLE = ['name', 'notes', 'voltage', 'convention', 'meter_path', 'meter_unit']

function applyAssignments (store, kind, id, value) {
  if (kind === 'conduit' && Array.isArray(value.cableIds)) {
    const wanted = value.cableIds
    const current = store.cablesOfConduit(id)
    for (const cableId of current) if (!wanted.includes(cableId)) store.unassignCable(id, cableId)
    for (const cableId of wanted) if (!current.includes(cableId)) store.assignCable(id, cableId)
  } else if (kind === 'wireRun' && Array.isArray(value.conduitIds)) {
    store.setCableConduits(id, value.conduitIds)
  }
}

// Builds a SignalK ResourceProvider (for app.registerResourceProvider) backed
// by the store. `kind` is the store's internal key ('circuit' | 'wireRun' | 'conduit' |
// 'device' | 'plan'); `type` is the public resource type name served at
// /signalk/v2/api/resources/<type> (SPEC.md §6.1, ARCHITECTURE.md §2.1).
function createResourceProvider (store, kind, type) {
  return {
    type,
    methods: {
      listResources: async () => {
        const out = {}
        const maps = kind === 'conduit' || kind === 'wireRun' ? store.conduitAssignmentMaps() : null
        const derived = kind === 'circuit' ? store.deriveAll() : null
        const accepted = kind === 'device' ? store.latestAcceptedRuns() : null
        for (const row of store.list(kind)) {
          const resource = rowToResource(row)
          out[row.id] = maps
            ? withAssignments(kind, resource, maps)
            : derived
              ? withDerived(resource, derived)
              : accepted ? withEnclosure(store, { ...resource, measured: measuredOf(accepted.get(row.id)) }) : resource
        }
        return out
      },
      getResource: async (id) => {
        const row = store.get(kind, id)
        if (!row) throw new Error(`${type} resource not found: ${id}`)
        const resource = rowToResource(row)
        if (kind === 'circuit') return withDerived(resource, store.deriveAll())
        if (kind === 'device') return withEnclosure(store, { ...resource, measured: measuredOf(store.latestAcceptedRun(id)) })
        return kind === 'conduit' || kind === 'wireRun'
          ? withAssignments(kind, resource, store.conduitAssignmentMaps())
          : resource
      },
      // Upsert, matching the SignalK resource API contract: a client sets a
      // resource by id whether or not it already exists.
      setResource: async (id, value) => {
        checkJsonFields(value)
        const existing = store.get(kind, id)
        let row = resourceToRow(value)
        if (kind === 'circuit') {
          // Circuits follow the cables: they are named and annotated, never made by hand.
          if (!existing) throw new Error('circuits are worked out from the cables and cannot be created by hand')
          row = Object.fromEntries(Object.entries(row).filter(([k]) => CIRCUIT_EDITABLE.includes(k)))
        }
        delete row.cable_ids
        delete row.conduit_ids
        delete row.measured
        delete row.contents
        delete row.all_contents
        delete row.boundary_cables
        if (existing) {
          store.update(kind, id, row)
        } else {
          store.create(kind, { ...row, id })
        }
        applyAssignments(store, kind, id, value)
      },
      // Soft-delete: marks the record removed rather than dropping the row,
      // per the domain rule that removed records are kept for history
      // (SPEC.md §3.1).
      deleteResource: async (id) => {
        const existing = store.get(kind, id)
        if (!existing) throw new Error(`${type} resource not found: ${id}`)
        if (kind === 'circuit') throw new Error('circuits follow the cables: remove or change the cables instead')
        // Zones are a plain list: an unused one is deleted, a used one refused.
        if (kind === 'zone') store.deleteZone(id)
        else store.remove(kind, id)
      }
    }
  }
}

module.exports = { createResourceProvider, rowToResource, resourceToRow, runToResource, measuredOf }
