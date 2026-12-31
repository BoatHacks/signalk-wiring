'use strict'

const fs = require('fs')
const path = require('path')
const { rowToResource } = require('./resources')
const query = require('./query')
const { resolveSettings } = require('./settings')
const { version: PLUGIN_VERSION } = require('../package.json')

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf'
])

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024 // 15MB

const MAX_PLAN_IMAGE_BYTES = 15 * 1024 * 1024 // 15MB, same cap as attachments

const CHANGE_LOG_KINDS = new Set(['circuit', 'wireRun', 'device', 'plan', 'zone', 'conduit', 'schematic', 'backbone'])

// Locked down in case someone opens the download URL directly: no scripts,
// no network, no framing. In the webapp the file only ever loads through an
// <image> element, where scripts do not run at all (ARCHITECTURE.md §6).
const PLAN_IMAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"

function plansDir (dataDir) {
  return path.join(dataDir, 'plans')
}

// Drawings may be SVG or a raster image. Each type is checked against the
// file's own bytes, not just the declared content type.
const PLAN_IMAGE_TYPES = {
  'image/svg+xml': { ext: 'svg', matches: (b) => /<svg[\s>]/i.test(b.toString('utf8')) },
  'image/png': { ext: 'png', matches: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { ext: 'jpg', matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': { ext: 'webp', matches: (b) => b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' }
}
const PLAN_MIME_BY_EXT = Object.fromEntries(Object.entries(PLAN_IMAGE_TYPES).map(([mime, t]) => [t.ext, mime]))

// Named by the plan's id and a fixed extension per type, never by anything
// the client sent.
function planImagePath (dataDir, plan) {
  return path.join(plansDir(dataDir), plan.filename)
}

// Reads a request body up to `maxBytes`. Answers 413 and destroys the
// request itself when the limit is exceeded; otherwise calls `onBody`.
function readBody (req, res, maxBytes, onBody) {
  const chunks = []
  let totalBytes = 0
  let rejected = false

  req.on('data', (chunk) => {
    if (rejected) return
    totalBytes += chunk.length
    if (totalBytes > maxBytes) {
      rejected = true
      res.status(413).json({ error: `file exceeds ${maxBytes} byte limit` })
      req.destroy()
      return
    }
    chunks.push(chunk)
  })

  req.on('end', () => {
    if (rejected) return
    // This runs outside Express's error handling: a throw here would take the
    // whole server down.
    try {
      onBody(Buffer.concat(chunks))
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })
}

// The same for a file being sent: a read error must not go unhandled.
function sendFile (res, filePath) {
  const stream = fs.createReadStream(filePath)
  if (stream.on) stream.on('error', (err) => res.destroy(err))
  stream.pipe(res)
}

// Header values are limited to plain characters, so a name with others is sent
// encoded (RFC 6266), with a readable stand-in beside it.
function contentDisposition (filename) {
  const name = String(filename).toWellFormed()
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `inline; filename="${plain}"; filename*=UTF-8''${encoded}`
}

function attachmentsDir (dataDir) {
  return path.join(dataDir, 'attachments')
}

// Filename on disk is derived from the attachment's own id, never the
// client-supplied name, to avoid path traversal (ARCHITECTURE.md §6).
function storedFilePath (dataDir, attachment) {
  const ext = path.extname(attachment.filename).slice(0, 10)
  return path.join(attachmentsDir(dataDir), `${attachment.id}${ext}`)
}

function changeLogEntryToResource (row) {
  const resource = rowToResource(row)
  resource.diff = JSON.parse(resource.diffJson)
  delete resource.diffJson
  return resource
}

// The devices and cables of one circuit as a graph: nodes are devices, edges
// are the cables (kind "feed") and the negative cables that serve it (kind
// "return"). Built from the derivation, never from stored links.
function buildCircuitDiagram (store, circuitId) {
  const circuit = store.get('circuit', circuitId)
  if (!circuit) return null
  const derived = store.deriveAll().circuits.find((c) => c.key === circuit.key)
  if (!derived) return { circuit: rowToResource(circuit), nodes: [], edges: [] }

  const deviceById = new Map(store.list('device').map((d) => [d.id, d]))
  const cableById = new Map(store.list('wireRun').map((w) => [w.id, w]))
  const edges = []
  const deviceIds = new Set(derived.deviceIds)
  const addEdge = (id, kind) => {
    const wr = cableById.get(id)
    if (!wr) return
    deviceIds.add(wr.from_device_id)
    deviceIds.add(wr.to_device_id)
    const conductor = wr.conductors.find((c) => (kind === 'return' ? c.conductor === 'negative' : c.conductor !== 'negative'))
    edges.push({
      id: wr.id,
      from: wr.from_device_id,
      to: wr.to_device_id,
      kind,
      color: conductor ? conductor.color : null,
      gauge: wr.gauge,
      gaugeUnit: wr.gauge_unit,
      quantity: wr.quantity || 1,
      status: wr.status
    })
  }
  for (const id of derived.cableIds) addEdge(id, 'feed')
  for (const id of derived.returnCableIds) addEdge(id, 'return')

  const nodes = [...deviceIds].filter(Boolean).sort().map((id) => {
    const device = deviceById.get(id)
    return device
      ? { id, label: device.name, kind: 'device', status: device.status }
      : { id, label: id, kind: 'label', status: 'active' }
  })
  return { circuit: rowToResource(circuit), nodes, edges }
}

// registerWithRouter runs once at server boot for every installed plugin
// regardless of its enabled state, while `getStore()` only returns a
// Store between plugin.start()/stop() — so every handler reads the store
// fresh and returns 503 rather than crashing on a null store if the
// plugin is currently disabled.
function registerRoutes (router, getStore, dataDir, getSettings = () => resolveSettings({})) {
  const requireStore = (req, res, next) => {
    const store = getStore()
    if (!store) {
      res.status(503).json({ error: 'signalk-wiring is not enabled' })
      return
    }
    req.wiringStore = store
    next()
  }

  // Every GET route is registered for read-only users (a logged-in user is
  // enough, no admin needed); plugin routes default to admin-only. Writes
  // (POST, DELETE, purge) stay on the plain router, which is admin-only. It
  // goes through router.access where the server offers it (signalk-server
  // >= 2.31); older servers keep the admin-only default, which is safe, just
  // stricter.
  const readOnlyRoutes = typeof router.access === 'function' ? router.access('readonly') : router

  router.post('/attachments', requireStore, (req, res) => {
    const { ownerType, ownerId, filename } = req.query
    // A parameter given twice arrives as a list.
    const text = (v) => typeof v === 'string' && v !== ''
    if (!['wireRun', 'device', 'conduit', 'backbone'].includes(ownerType) || !text(ownerId) || !text(filename)) {
      res.status(400).json({ error: 'ownerType (wireRun|device|conduit|backbone), ownerId, and filename query params are required' })
      return
    }

    const mimeType = req.headers['content-type'] || ''
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      res.status(415).json({ error: `unsupported content type: ${mimeType || '(none)'}` })
      return
    }

    readBody(req, res, MAX_ATTACHMENT_BYTES, (body) => {
      const attachment = req.wiringStore.createAttachment({
        owner_type: ownerType,
        owner_id: ownerId,
        filename: path.basename(String(filename)),
        mime_type: mimeType,
        uploaded_at: new Date().toISOString()
      })
      try {
        fs.mkdirSync(attachmentsDir(dataDir), { recursive: true })
        fs.writeFileSync(storedFilePath(dataDir, attachment), body)
      } catch (err) {
        req.wiringStore.deleteAttachment(attachment.id)
        throw err
      }
      res.status(201).json(rowToResource(attachment))
    })
  })

  readOnlyRoutes.get('/attachments', requireStore, (req, res) => {
    const { ownerType, ownerId } = req.query
    if (!ownerType || !ownerId) {
      res.status(400).json({ error: 'ownerType and ownerId query params are required' })
      return
    }
    const attachments = req.wiringStore.listAttachmentsByOwner(ownerType, ownerId)
    res.json(attachments.map(rowToResource))
  })

  readOnlyRoutes.get('/attachments/:id', requireStore, (req, res) => {
    const attachment = req.wiringStore.getAttachment(req.params.id)
    if (!attachment) {
      res.status(404).json({ error: `attachment not found: ${req.params.id}` })
      return
    }
    const filePath = storedFilePath(dataDir, attachment)
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: `attachment file missing on disk: ${req.params.id}` })
      return
    }
    // The type comes from the database, which may have been opened from a file
    // someone else made: only the types an upload accepts are served as such.
    res.setHeader('Content-Type', ALLOWED_ATTACHMENT_MIME_TYPES.has(attachment.mime_type) ? attachment.mime_type : 'application/octet-stream')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', contentDisposition(attachment.filename))
    sendFile(res, filePath)
  })

  router.delete('/attachments/:id', requireStore, (req, res) => {
    const attachment = req.wiringStore.getAttachment(req.params.id)
    if (!attachment) {
      res.status(404).json({ error: `attachment not found: ${req.params.id}` })
      return
    }
    req.wiringStore.deleteAttachment(req.params.id)
    fs.rmSync(storedFilePath(dataDir, attachment), { force: true })
    res.status(204).end()
  })

  // Permanent delete of a cable that is already marked removed. Admin only,
  // like every write route here.
  router.delete('/cables/:id/purge', requireStore, (req, res) => {
    try {
      const attachments = req.wiringStore.purgeCable(req.params.id)
      for (const attachment of attachments) fs.rmSync(storedFilePath(dataDir, attachment), { force: true })
      res.status(204).end()
    } catch (err) {
      res.status(/not found/.test(err.message) ? 404 : 409).json({ error: err.message })
    }
  })

  // The same for devices, conduits and schematic pages: 204 when erased, 404
  // for an unknown record, 409 when it is not removed or something blocks it.
  const purgeRoutes = { devices: 'purgeDevice', conduits: 'purgeConduit', backbones: 'purgeBackbone', schematics: 'purgeSchematic' }
  for (const [path, method] of Object.entries(purgeRoutes)) {
    router.delete(`/${path}/:id/purge`, requireStore, (req, res) => {
      try {
        const attachments = req.wiringStore[method](req.params.id)
        for (const attachment of attachments) fs.rmSync(storedFilePath(dataDir, attachment), { force: true })
        res.status(204).end()
      } catch (err) {
        res.status(err.notFound ? 404 : 409).json({ error: err.message })
      }
    })
  }

  router.post('/plans/:id/image', requireStore, (req, res) => {
    const plan = req.wiringStore.get('plan', req.params.id)
    if (!plan) {
      res.status(404).json({ error: `plan not found: ${req.params.id}` })
      return
    }
    const mimeType = (req.headers['content-type'] || '').split(';')[0].trim()
    const type = PLAN_IMAGE_TYPES[mimeType]
    if (!type) {
      res.status(415).json({ error: `plans must be one of ${Object.keys(PLAN_IMAGE_TYPES).join(', ')}, got: ${mimeType || '(none)'}` })
      return
    }
    readBody(req, res, MAX_PLAN_IMAGE_BYTES, (body) => {
      if (!type.matches(body)) {
        res.status(400).json({ error: `the file is not a valid ${mimeType} image` })
        return
      }
      const filename = `${plan.id}.${type.ext}`
      fs.mkdirSync(plansDir(dataDir), { recursive: true })
      fs.writeFileSync(path.join(plansDir(dataDir), filename), body)
      // A new format replaces the old file rather than leaving it behind.
      if (plan.filename && plan.filename !== filename) {
        fs.rmSync(planImagePath(dataDir, plan), { force: true })
      }
      const updated = req.wiringStore.update('plan', plan.id, { filename })
      res.status(201).json(rowToResource(updated))
    })
  })

  // The plugin version, so an open page can tell it is out of date after an
  // update. It needs no database, so it answers even when the plugin is stopped.
  readOnlyRoutes.get('/version', (req, res) => {
    res.json({ version: PLUGIN_VERSION })
  })

  readOnlyRoutes.get('/plans/:id/image', requireStore, (req, res) => {
    const plan = req.wiringStore.get('plan', req.params.id)
    const filePath = plan && plan.filename ? planImagePath(dataDir, plan) : null
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: `no drawing uploaded for plan: ${req.params.id}` })
      return
    }
    res.setHeader('Content-Type', PLAN_MIME_BY_EXT[path.extname(plan.filename).slice(1)] || 'application/octet-stream')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', PLAN_IMAGE_CSP)
    sendFile(res, filePath)
  })

  router.post('/zones/:id/merge', requireStore, (req, res) => {
    const { into } = req.query
    if (!into) {
      res.status(400).json({ error: 'the into query param (the zone to merge into) is required' })
      return
    }
    try {
      res.json(rowToResource(req.wiringStore.mergeZones(req.params.id, into)))
    } catch (err) {
      res.status(/not found/.test(err.message) ? 404 : 400).json({ error: err.message })
    }
  })

  // The icon of a device, readable like the plans so drawings can show it
  // to anyone who can see them.
  readOnlyRoutes.get('/devices/:id/icon', requireStore, (req, res) => {
    const device = req.wiringStore.get('device', req.params.id)
    const attachment = device && device.icon_attachment_id
      ? req.wiringStore.getAttachment(device.icon_attachment_id)
      : null
    const filePath = attachment ? storedFilePath(dataDir, attachment) : null
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: `no icon for device: ${req.params.id}` })
      return
    }
    res.setHeader('Content-Type', attachment.mime_type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', PLAN_IMAGE_CSP)
    res.setHeader('Cache-Control', 'private, max-age=300')
    sendFile(res, filePath)
  })

  // Banks and warnings of the derivation that belong to no single circuit.
  readOnlyRoutes.get('/derived', requireStore, (req, res) => {
    const { banks, arrays, warnings } = req.wiringStore.deriveAll({ coldTemperatureC: getSettings().coldTemperatureC })
    res.json({ banks, arrays, warnings })
  })

  // The query routes (plan 0036): derived answers for assistants and
  // dashboards, built on the same resources and browser modules as the web app.
  const asyncRoute = (handler) => (req, res) => {
    handler(req, res).catch((err) => res.status(500).json({ error: err.message }))
  }

  readOnlyRoutes.get('/search', requireStore, asyncRoute(async (req, res) => {
    const result = query.search(await query.loadResources(req.wiringStore), req.query || {})
    if (result.error) {
      res.status(400).json({ error: result.error })
      return
    }
    res.json(result)
  }))

  readOnlyRoutes.get('/trace/:deviceId', requireStore, asyncRoute(async (req, res) => {
    const direction = (req.query && req.query.direction) || 'both'
    if (!['up', 'down', 'both'].includes(direction)) {
      res.status(400).json({ error: 'direction must be up, down or both' })
      return
    }
    const result = query.trace(await query.loadResources(req.wiringStore), req.params.deviceId, direction)
    if (!result) {
      res.status(404).json({ error: `device not found: ${req.params.deviceId}` })
      return
    }
    res.json(result)
  }))

  readOnlyRoutes.get('/load-summary', requireStore, asyncRoute(async (req, res) => {
    const resources = await query.loadResources(req.wiringStore)
    resources.limits = query.limitsFromSettings(getSettings())
    res.json(await query.loadSummary(req.wiringStore, resources))
  }))

  readOnlyRoutes.get('/checks', requireStore, asyncRoute(async (req, res) => {
    const resources = await query.loadResources(req.wiringStore)
    resources.limits = query.limitsFromSettings(getSettings())
    res.json(await query.cableChecks(resources))
  }))

  readOnlyRoutes.get('/buses', requireStore, (req, res) => {
    res.json(query.buses(req.wiringStore))
  })

  readOnlyRoutes.get('/circuits/:id/diagram', requireStore, (req, res) => {
    const diagram = buildCircuitDiagram(req.wiringStore, req.params.id)
    if (!diagram) {
      res.status(404).json({ error: `circuit not found: ${req.params.id}` })
      return
    }
    res.json(diagram)
  })

  // The change log across records, grouped by record (the Changes tab). Served
  // like the per-record log below, so the webapp reads it with the same login.
  readOnlyRoutes.get('/changelog', requireStore, (req, res) => {
    const q = req.query || {}
    const kinds = [].concat(q.kind || []).join(',').split(',').filter(Boolean)
    const bad = kinds.find((k) => !CHANGE_LOG_KINDS.has(k))
    if (bad) {
      res.status(400).json({ error: `kind must be one of: ${[...CHANGE_LOG_KINDS].join(', ')}` })
      return
    }
    const number = (v, fallback, max) => {
      const n = Number.parseInt(v, 10)
      return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback
    }
    const result = req.wiringStore.changeGroups({
      kinds,
      since: q.since || undefined,
      until: q.until || undefined,
      q: q.q || undefined,
      id: q.id || undefined,
      limit: number(q.limit, 20, 100),
      cursor: q.cursor || undefined,
      entries: number(q.entries, 5, 1000)
    })
    res.json({
      groups: result.groups.map((g) => ({ ...g, entries: g.entries.map(changeLogEntryToResource) })),
      nextCursor: result.nextCursor
    })
  })

  readOnlyRoutes.get('/changelog/:kind/:id', requireStore, (req, res) => {
    const { kind, id } = req.params
    if (!CHANGE_LOG_KINDS.has(kind)) {
      res.status(400).json({ error: `kind must be one of: ${[...CHANGE_LOG_KINDS].join(', ')}` })
      return
    }
    res.json(req.wiringStore.changeLog(kind, id).map(changeLogEntryToResource))
  })
}

module.exports = { registerRoutes, buildCircuitDiagram }
