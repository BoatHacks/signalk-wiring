'use strict'

// The standalone's server (plan 0051): the plugin's own store, resource
// providers and routes, answering requests in the browser. It keeps one state
// (database, files, settings), saved after every change before the answer goes
// out.

const { fs } = require('standalone/backend/node.js')
const { Database, useSqlJs, withoutWal } = require('src/db.js')
const { Store, LATEST_SCHEMA_VERSION } = require('src/store.js')
const { createResourceProvider } = require('src/resources.js')
const { resolveSettings, createSettingsProvider } = require('src/settings.js')
const { registerRoutes } = require('src/routes.js')
const { writeZip, readZip } = require('standalone/backend/zip.js')

const DB = 'data/wiring.db'
const KINDS = {
  wiringCircuits: 'circuit',
  wiringWireRuns: 'wireRun',
  wiringDevices: 'device',
  wiringPlans: 'plan',
  wiringZones: 'zone',
  wiringConduits: 'conduit',
  wiringSchematics: 'schematic',
  wiringBackbones: 'backbone'
}
const SETTING_KEYS = ['convention', 'defaultGaugeUnit', 'defaultLengthUnit', 'voltageDropLimitCritical', 'voltageDropLimitNormal', 'coldTemperatureC']
const FILE_NAME = /^data\/(attachments|plans)\/[A-Za-z0-9._-]+$/
const SERVED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/svg+xml', 'application/pdf', 'application/json', 'application/zip'])
const MAX_OPEN_BYTES = 200 * 1024 * 1024

const json = (status, body) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// A router in the shape registerRoutes expects. It has no access(), so every
// route lands on it.
function createRouter () {
  const routes = []
  const add = (method) => (pattern, ...handlers) => {
    const names = []
    const source = pattern.replace(/:([A-Za-z]+)/g, (_, name) => { names.push(name); return '([^/]+)' })
    routes.push({ method, re: new RegExp(`^${source}$`), names, handlers })
  }
  return {
    routes,
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    delete: add('DELETE')
  }
}

// Runs one route the way Express would and resolves with what it answered.
function runRoute (route, params, request) {
  return new Promise((resolve, reject) => {
    const listeners = {}
    const headers = {}
    let status = 200
    let done = false
    const answer = (body) => {
      done = true
      resolve({ status, headers, body })
    }
    const req = {
      params,
      query: request.query,
      headers: request.headers,
      on: (event, fn) => { listeners[event] = fn },
      destroy: () => {}
    }
    const res = {
      status (code) { status = code; return res },
      setHeader (name, value) { headers[name.toLowerCase()] = value },
      json (body) { headers['content-type'] = 'application/json'; answer(JSON.stringify(body)) },
      end (body) { answer(body === undefined ? null : body) }
    }
    const [first, ...rest] = route.handlers
    const chain = [first, ...rest]
    const step = (i) => chain[i](req, res, () => step(i + 1))
    try {
      step(0)
      if (!done && listeners.end) {
        if (request.body && request.body.length && listeners.data) listeners.data(Buffer.from(request.body))
        listeners.end()
      }
    } catch (err) {
      reject(err)
    }
  })
}

// A database file from outside: is it one of ours, and not from a newer version?
function checkDatabase (bytes) {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 15)) !== 'SQLite format 3') {
    throw new Error('this is not a wiring database (not an SQLite file)')
  }
  const version = new DataView(bytes.buffer, bytes.byteOffset).getUint32(60)
  if (version > LATEST_SCHEMA_VERSION) {
    throw new Error(`this database is from a newer version (schema ${version}, this one knows ${LATEST_SCHEMA_VERSION})`)
  }
}

// The files of an opened zip or bare database, as { db, files }.
async function unpack (bytes) {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return { db: bytes, files: [] }
  const entries = await readZip(bytes, (name) => /(^|\/)(wiring\.db(-wal)?|(attachments|plans)\/[^/]+)$/.test(name), MAX_OPEN_BYTES)
  // The folder that holds wiring.db, the one nearest the top.
  const dbName = [...entries.keys()].filter((n) => /(^|\/)wiring\.db$/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length)[0]
  if (!dbName) throw new Error('the zip file has no wiring.db')
  const root = dbName.slice(0, -'wiring.db'.length)
  const wal = entries.get(root + 'wiring.db-wal')
  if (wal && wal.length > 0) {
    throw new Error('the zip holds wiring.db-wal, so wiring.db is not complete. Stop the SignalK server before copying the files.')
  }
  const files = []
  for (const [name, data] of entries) {
    if (!name.startsWith(root)) continue
    const target = 'data/' + name.slice(root.length)
    if (FILE_NAME.test(target) && !target.endsWith('/.gitkeep')) files.push([target, data])
  }
  return { db: entries.get(dbName), files }
}

// options:
//   sql       an initialized sql.js
//   demo      async () => ({ hash, db, files: [[path, bytes]] })
//   storage   { load: async () => state or null, save: async (state) => {} }
async function createServer (options) {
  useSqlJs(options.sql)
  let store = null
  let routes = null
  let state = null // { origin: 'demo'|'empty'|'user', edited, demoHash, settings }
  let queue = Promise.resolve()

  const settings = () => ({ ...resolveSettings(state.settings), showFloorplan: false, standalone: true })

  function open (db, files) {
    if (store) store.close()
    store = null
    for (const name of [...fs.files.keys()]) if (name.startsWith('data/')) fs.rmSync(name)
    for (const [name, data] of files) fs.writeFileSync(name, data)
    if (db) fs.writeFileSync(DB, db)
    store = new Store(DB)
    routes = createRouter()
    registerRoutes(routes, () => store, 'data', settings)
  }

  const dataFiles = () => [...fs.files].filter(([name]) => FILE_NAME.test(name))

  const snapshot = () => ({ ...state, db: store.db.export(), files: dataFiles() })

  const save = () => options.storage.save(snapshot())

  async function load (saved) {
    const { db, files, ...rest } = saved
    state = rest
    open(db, files)
  }

  async function fromDemo (keepSettings = {}) {
    const demo = await options.demo()
    state = { origin: 'demo', edited: false, demoHash: demo.hash, settings: keepSettings }
    open(demo.db, demo.files)
  }

  async function start () {
    const saved = await options.storage.load()
    if (saved) {
      await load(saved)
      // A newer demo replaces one nobody has changed.
      if (state.origin === 'demo' && !state.edited) {
        const demo = await options.demo()
        if (demo.hash !== state.demoHash) {
          await fromDemo(state.settings)
          await save()
        }
      }
    } else {
      await fromDemo()
      await save()
    }
  }

  // Replaces everything; the old data stays when the new one cannot be read.
  async function replace (build) {
    const before = snapshot()
    try {
      await build()
      await save()
    } catch (err) {
      await load(before)
      throw err
    }
  }

  async function control (name, request) {
    if (name === 'status' && request.method === 'GET') {
      return json(200, { origin: state.origin, edited: state.edited })
    }
    if (name === 'settings' && request.method === 'GET') {
      const all = settings()
      return json(200, Object.fromEntries(SETTING_KEYS.map((k) => [k, all[k]])))
    }
    if (name === 'settings' && request.method === 'PUT') {
      const given = JSON.parse(new TextDecoder().decode(request.body))
      state.settings = Object.fromEntries(SETTING_KEYS.filter((k) => k in given).map((k) => [k, given[k]]))
      await save()
      return json(200, {})
    }
    if (name === 'download' && request.method === 'GET') {
      const entries = [['wiring.db', store.db.export()], ...dataFiles().map(([p, d]) => [p.slice('data/'.length), d])]
      return { status: 200, headers: { 'content-type': 'application/zip' }, body: writeZip(entries) }
    }
    if (request.method !== 'POST') return json(404, { error: 'not found' })
    if (name === 'open') {
      try {
        const { db, files } = await unpack(request.body)
        checkDatabase(db)
        // A database of something else would silently get our tables added.
        const probe = new options.sql.Database(withoutWal(db))
        let tables
        try {
          tables = probe.exec("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('devices', 'wire_runs')")[0].values[0][0]
        } finally {
          probe.close()
        }
        if (tables !== 2) throw new Error('this is not a wiring database (no devices and cables in it)')
        await replace(async () => {
          state = { origin: 'user', edited: false, demoHash: null, settings: state.settings }
          open(db, files)
        })
      } catch (err) {
        return json(400, { error: err.message })
      }
      return json(200, {})
    }
    if (name === 'new') {
      await replace(async () => {
        state = { origin: 'empty', edited: false, demoHash: null, settings: state.settings }
        open(null, [])
      })
      return json(200, {})
    }
    if (name === 'reset') {
      await replace(() => fromDemo())
      return json(200, {})
    }
    return json(404, { error: 'not found' })
  }

  async function resources (type, id, request) {
    const provider = type === 'wiringSettings'
      ? createSettingsProvider(settings())
      : KINDS[type] && createResourceProvider(store, KINDS[type], type)
    if (!provider) return json(404, { state: 'FAILED', statusCode: 404, message: `unknown resource type: ${type}` })
    if (request.method === 'GET' && !id) return json(200, await provider.methods.listResources())
    try {
      if (request.method === 'GET') return json(200, await provider.methods.getResource(id))
      if (!id) return json(404, { state: 'FAILED', statusCode: 404, message: 'no id' })
      if (request.method === 'PUT') await provider.methods.setResource(id, JSON.parse(new TextDecoder().decode(request.body)))
      else if (request.method === 'DELETE') await provider.methods.deleteResource(id)
      else return json(405, { state: 'FAILED', statusCode: 405, message: 'method not allowed' })
    } catch (err) {
      const status = request.method === 'GET' ? 404 : 400
      return json(status, { state: 'FAILED', statusCode: status, message: err.message })
    }
    return json(200, { state: 'COMPLETED', statusCode: 200 })
  }

  async function answer (request) {
    const { pathname } = request
    const own = pathname.match(/\/__standalone__\/([a-z]+)$/)
    if (own) return control(own[1], request)

    const writes = request.method !== 'GET'
    let response = null
    const resource = pathname.match(/^\/signalk\/v2\/api\/resources\/([A-Za-z]+)(?:\/([^/]+))?$/)
    if (resource) {
      response = await resources(resource[1], resource[2] && decodeURIComponent(resource[2]), request)
    } else if (pathname.startsWith('/plugins/signalk-wiring/')) {
      const sub = pathname.slice('/plugins/signalk-wiring'.length)
      for (const route of routes.routes) {
        const found = route.method === request.method && sub.match(route.re)
        if (!found) continue
        const params = Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(found[i + 1])]))
        response = await runRoute(route, params, request)
        break
      }
    }
    if (!response) return json(404, { error: 'not available without a SignalK server' })
    // A database opened from a file says what type its attachments are; only
    // harmless types are served as such.
    const type = response.headers['content-type']
    if (type && !SERVED_TYPES.has(type.split(';')[0])) response.headers['content-type'] = 'application/octet-stream'
    response.headers['x-content-type-options'] = 'nosniff'
    if (writes && response.status < 400) {
      state.edited = true
      try {
        await save()
      } catch (err) {
        const saved = await options.storage.load()
        if (saved) await load(saved)
        return json(507, { state: 'FAILED', statusCode: 507, message: `the browser could not save the change (${err.message})` })
      }
    }
    return response
  }

  await start()

  return {
    // request: { method, pathname, query, headers, body }. One at a time.
    handle (request) {
      const result = queue.then(() => answer(request))
      queue = result.catch(() => {})
      return result.catch((err) => json(500, { state: 'FAILED', statusCode: 500, message: err.message }))
    }
  }
}

module.exports = { createServer }
