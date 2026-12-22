// The service worker of the standalone (plan 0051). It answers the web app's
// requests for the SignalK server from the plugin's own code running here, and
// keeps the whole site cached so it works offline.
/* global importScripts, initSqlJs */

const BUILD = '__BUILD__'
const ASSETS = [/* __ASSETS__ */]

importScripts('sql-wasm.js', 'backend.js')

const CACHE_PREFIX = `wiring:${self.registration.scope}:`
const CACHE = CACHE_PREFIX + BUILD
// Sites under one host share IndexedDB, so the name carries the site's path.
const DB_NAME = `wiring:${self.registration.scope}`
const API = /^\/(signalk\/|plugins\/signalk-wiring\/)|\/__standalone__\//

const at = (name) => new URL(name, self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    // Past the HTTP cache, or an update could be built from old files.
    await cache.addAll(['./', ...ASSETS].map((name) => new Request(at(name), { cache: 'reload' })))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

async function cached (name) {
  const cache = await caches.open(CACHE)
  return (await cache.match(at(name), { ignoreSearch: true })) || fetch(at(name))
}

const bytesOf = async (name) => {
  const res = await cached(name)
  if (!res.ok) throw new Error(`${name} is missing (${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

function openDb () {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function inStore (mode, work) {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('state', mode)
      const request = work(tx.objectStore('state'))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('storage failed'))
    })
  } finally {
    db.close()
  }
}

const storage = {
  load: async () => (await inStore('readonly', (s) => s.get('state'))) || null,
  save: (state) => inStore('readwrite', (s) => s.put(state, 'state'))
}

async function demo () {
  const index = JSON.parse(new TextDecoder().decode(await bytesOf('demo/index.json')))
  let db = null
  const files = []
  for (const name of index.files) {
    const bytes = await bytesOf(`demo/${name}`)
    if (name === 'wiring.db') db = bytes
    else files.push([`data/${name}`, bytes])
  }
  return { hash: index.hash, db, files }
}

let server = null
function getServer () {
  if (!server) {
    server = (async () => {
      const sql = await initSqlJs({ wasmBinary: await bytesOf('sql-wasm.wasm') })
      return self.wiringRequire('standalone/backend/server.js').createServer({ sql, demo, storage })
    })()
    // A failed start is tried again by the next request.
    server.catch(() => { server = null })
  }
  return server
}

async function api (request) {
  try {
    const url = new URL(request.url)
    const query = {}
    for (const key of url.searchParams.keys()) {
      const all = url.searchParams.getAll(key)
      query[key] = all.length > 1 ? all : all[0]
    }
    const body = request.method === 'GET' ? null : new Uint8Array(await request.arrayBuffer())
    const answer = await (await getServer()).handle({
      method: request.method,
      pathname: url.pathname,
      query,
      headers: { 'content-type': request.headers.get('content-type') || '' },
      body
    })
    return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers: answer.headers })
  } catch (err) {
    return new Response(JSON.stringify({ state: 'FAILED', statusCode: 500, message: err.message }), { status: 500, headers: { 'content-type': 'application/json' } })
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (API.test(url.pathname)) {
    event.respondWith(api(event.request))
    return
  }
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const hit = await cache.match(event.request, { ignoreSearch: true })
    return hit || fetch(event.request)
  })())
})
