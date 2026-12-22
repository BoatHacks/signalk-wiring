// The standalone site (plan 0051): the bundled server code on sql.js, run here
// the way the service worker runs it, against the demo boat.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const { siteFiles, bundleBackend } = require('../scripts/build-standalone.js')
const { Store } = require('../src/store.js')
const { createResourceProvider } = require('../src/resources.js')
const initSqlJs = require('../standalone/vendor/sql-wasm.js')

const KINDS = ['circuit:wiringCircuits', 'wireRun:wiringWireRuns', 'device:wiringDevices', 'zone:wiringZones', 'conduit:wiringConduits', 'schematic:wiringSchematics', 'backbone:wiringBackbones', 'plan:wiringPlans'].map((s) => s.split(':'))

const self = {}
const context = vm.createContext({ self, URL, TextEncoder, TextDecoder, Blob, DecompressionStream, crypto: globalThis.crypto })
vm.runInContext(bundleBackend(), context)
const { createServer } = self.wiringRequire('standalone/backend/server.js')
const { writeZip, readZip } = self.wiringRequire('standalone/backend/zip.js')

const demoDb = new Uint8Array(fs.readFileSync(path.join(root, 'demo/wiring.db')))
let sql, tmp, store
before(async () => {
  sql = await initSqlJs()
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-standalone-'))
  fs.copyFileSync(path.join(root, 'demo/wiring.db'), path.join(tmp, 'wiring.db'))
  store = new Store(path.join(tmp, 'wiring.db'))
})
after(() => {
  store.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

// Storage that keeps a copy, as IndexedDB does.
function memory () {
  const kept = { state: null, fail: false }
  return {
    kept,
    load: async () => kept.state && structuredClone(kept.state),
    save: async (state) => {
      if (kept.fail) throw new Error('quota')
      kept.state = structuredClone(state)
    }
  }
}

async function start (storage = memory(), hash = 'one') {
  const demo = async () => ({ hash, db: demoDb, files: [] })
  const server = await createServer({ sql, demo, storage })
  const call = async (method, url, body, type = 'application/json') => {
    const [pathname, search = ''] = url.split('?')
    const res = await server.handle({
      method,
      pathname,
      query: Object.fromEntries(new URLSearchParams(search)),
      headers: { 'content-type': type },
      body: body === undefined ? null : typeof body === 'string' || body.byteLength !== undefined ? Buffer.from(body) : Buffer.from(JSON.stringify(body))
    })
    const isJson = res.headers['content-type'] === 'application/json'
    return { status: res.status, headers: res.headers, raw: res.body, body: isJson ? JSON.parse(res.body) : res.body }
  }
  return { server, call, storage }
}

const R = '/signalk/v2/api/resources'
const P = '/plugins/signalk-wiring'
// Values made in the sandbox of the bundle have their own prototypes.
const plain = (v) => JSON.parse(JSON.stringify(v))

test('the resources of the demo boat are what the plugin on node:sqlite serves', async () => {
  const { call } = await start()
  for (const [kind, type] of KINDS) {
    const expected = plain(await createResourceProvider(store, kind, type).methods.listResources())
    const got = await call('GET', `${R}/${type}`)
    assert.equal(got.status, 200, type)
    assert.deepEqual(got.body, expected, type)
  }
  const { banks, arrays, warnings } = store.deriveAll({ coldTemperatureC: -10 })
  assert.deepEqual((await call('GET', `${P}/derived`)).body, plain({ banks, arrays, warnings }))
  assert.equal((await call('GET', `${P}/buses`)).status, 200)
  assert.ok((await call('GET', `${P}/changelog?limit=5`)).body.groups.length > 0)
  assert.equal((await call('GET', `${P}/version`)).status, 200)
})

test('settings say it is the standalone, without the floorplan, and can be changed', async () => {
  const { call, storage } = await start()
  const config = (await call('GET', `${R}/wiringSettings/config`)).body
  assert.equal(config.standalone, true)
  assert.equal(config.showFloorplan, false)
  assert.equal((await call('PUT', '/x/__standalone__/settings', { defaultGaugeUnit: 'mm2', demoMode: true })).status, 200)
  const again = await start(storage)
  const after = (await again.call('GET', `${R}/wiringSettings/config`)).body
  assert.equal(after.defaultGaugeUnit, 'mm2')
  assert.equal(after.demoMode, false)
})

test('writes are saved and survive a restart; refusals answer like SignalK', async () => {
  const { call, storage } = await start()
  assert.equal((await call('PUT', `${R}/wiringDevices/new-1`, { name: 'Test lamp' })).status, 200)
  assert.equal((await call('GET', '/__standalone__/status')).body.edited, true)
  const bad = await call('PUT', `${R}/wiringDevices/new-2`, { name: 'x', role: 'nonsense' })
  assert.equal(bad.status, 400)
  assert.ok(bad.body.message)
  assert.equal((await call('DELETE', `${R}/wiringDevices/new-1`)).status, 200)
  assert.equal((await call('DELETE', `${P}/devices/new-1/purge`)).status, 204)

  await call('PUT', `${R}/wiringDevices/new-3`, { name: 'Kept lamp' })
  const again = await start(storage, 'two')
  assert.equal((await again.call('GET', `${R}/wiringDevices/new-3`)).body.name, 'Kept lamp', 'an edited demo is not replaced by a newer one')
  // Foreign keys stay on after the database has been exported.
  const cable = await again.call('PUT', `${R}/wiringWireRuns/c1`, { fromDeviceId: 'nobody', toDeviceId: 'none' })
  assert.equal(cable.status, 400)
})

test('a demo nobody changed is replaced by a newer one', async () => {
  const { storage } = await start()
  await start(storage, 'two')
  assert.equal(storage.kept.state.demoHash, 'two')
})

test('a change that cannot be saved is refused and undone', async () => {
  const { call, storage } = await start()
  storage.kept.fail = true
  assert.equal((await call('PUT', `${R}/wiringDevices/lost`, { name: 'Lost' })).status, 507)
  assert.equal((await call('GET', `${R}/wiringDevices/lost`)).status, 404)
})

test('new empty boat, attachments, download, open again and reset', async () => {
  const { call } = await start()
  assert.equal((await call('POST', '/__standalone__/new')).status, 200)
  assert.deepEqual((await call('GET', `${R}/wiringDevices`)).body, {})

  await call('PUT', `${R}/wiringDevices/d1`, { name: 'Pump' })
  const up = await call('POST', `${P}/attachments?ownerType=device&ownerId=d1&filename=a.png`, new Uint8Array([1, 2, 3]), 'image/png')
  assert.equal(up.status, 201)
  const file = await call('GET', `${P}/attachments/${up.body.id}`)
  assert.equal(file.headers['content-type'], 'image/png')
  assert.deepEqual([...file.raw], [1, 2, 3])

  const zip = (await call('GET', '/__standalone__/download')).raw
  const names = [...(await readZip(zip)).keys()]
  assert.deepEqual(names, ['wiring.db', `attachments/${up.body.id}.png`])

  await call('POST', '/__standalone__/reset')
  assert.ok(Object.keys((await call('GET', `${R}/wiringDevices`)).body).length > 10)

  assert.equal((await call('POST', '/__standalone__/open', zip)).status, 200)
  assert.deepEqual(Object.keys((await call('GET', `${R}/wiringDevices`)).body), ['d1'])
  assert.deepEqual([...(await call('GET', `${P}/attachments/${up.body.id}`)).raw], [1, 2, 3])
  assert.equal((await call('GET', '/__standalone__/status')).body.origin, 'user')

  // The downloaded database is one the plugin itself opens.
  const out = path.join(tmp, 'from-standalone.db')
  fs.writeFileSync(out, (await readZip(zip)).get('wiring.db'))
  const opened = new Store(out)
  assert.equal(opened.list('device').length, 1)
  opened.close()
})

test('a database in WAL mode opens; wrong files are refused and nothing changes', async () => {
  const { call } = await start()
  const walFile = path.join(tmp, 'wal.db')
  const made = new Store(walFile)
  made.create('device', { id: 'w1', name: 'From a server' })
  made.close()
  const bytes = new Uint8Array(fs.readFileSync(walFile))
  assert.equal(bytes[18], 2, 'written in WAL mode')
  assert.equal((await call('POST', '/__standalone__/open', bytes)).status, 200)
  assert.ok((await call('GET', `${R}/wiringDevices/w1`)).body.name)

  const other = new sql.Database()
  other.exec('CREATE TABLE cats (name TEXT)')
  const newer = Uint8Array.from(bytes)
  newer[63] = 200
  const withWal = writeZip([['wiring.db', bytes], ['wiring.db-wal', new Uint8Array([1])]])
  for (const wrong of [new TextEncoder().encode('hello'), other.export(), newer, withWal, writeZip([['a.txt', new Uint8Array(1)]])]) {
    const res = await call('POST', '/__standalone__/open', wrong)
    assert.equal(res.status, 400)
    assert.ok(res.body.error)
  }
  assert.ok((await call('GET', `${R}/wiringDevices/w1`)).body.name)
})

test('the site holds the web app and the demo boat, nothing else from the repository', () => {
  const files = siteFiles()
  const names = [...files.keys()]
  assert.deepEqual(names.filter((n) => /\.(db|zip)$/.test(n)), ['demo/wiring.db'])
  assert.deepEqual(files.get('demo/wiring.db'), fs.readFileSync(path.join(root, 'demo/wiring.db')))
  for (const needed of ['index.html', 'app.js', 'sw.js', 'backend.js', 'sql-wasm.wasm', 'agents.md', 'llms.txt', 'openapi.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png']) {
    assert.ok(names.includes(needed), `${needed} is missing`)
  }
  for (const name of names) assert.ok(!/(^|\/)(node_modules|test|docs|samples|source)\//.test(name), name)
  const worker = files.get('sw.js').toString()
  assert.ok(!worker.includes('__BUILD__') && !worker.includes('__ASSETS__'))
  assert.ok(worker.includes('"demo/wiring.db"'))
})

test('the example calls of the AI guide work', async () => {
  const { call } = await start()
  await call('POST', '/__standalone__/new')
  const guide = fs.readFileSync(path.join(root, 'standalone/web/agents.md'), 'utf8')
  const code = [...guide.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n')
  const fakeFetch = async (url, options = {}) => {
    const res = await call(options.method || 'GET', url, options.body)
    return { ok: res.status < 300, status: res.status, json: async () => res.body }
  }
  const AsyncFunction = (async () => {}).constructor
  await new AsyncFunction('fetch', code)(fakeFetch)
  const cables = Object.values((await call('GET', `${R}/wiringWireRuns`)).body)
  assert.equal(cables.length, 2)
  const circuits = Object.values((await call('GET', `${R}/wiringCircuits`)).body)
  assert.equal(circuits.length, 1)
  assert.equal(circuits[0].derived.ratingA, 10)
})
