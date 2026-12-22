'use strict'

// Builds the standalone site of plan 0051 into dist/ (or the folder given):
// the web app from public/, the plugin's server code bundled for a service
// worker, SQLite as wasm and the demo boat. It copies from fixed places in the
// repository only, so no other data can end up in the public site.
//
//   node scripts/build-standalone.js [outDir]

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const ENTRY = 'standalone/backend/server.js'
// Modules that stand in for others in the browser.
const SWAPPED = { 'src/db.js': 'standalone/backend/db.js' }

const read = (file) => fs.readFileSync(path.join(ROOT, file))
const text = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

function resolveId (from, name) {
  if (!name.startsWith('.')) return name
  let id = path.posix.join(path.posix.dirname(from), name)
  if (!/\.(js|json)$/.test(id)) id += '.js'
  return id
}

// Every module the entry needs, by id.
function collectModules () {
  const found = new Map()
  const visit = (id) => {
    if (found.has(id)) return
    const file = SWAPPED[id] || id
    const source = text(file)
    found.set(id, source)
    if (id.endsWith('.json')) return
    for (const match of source.matchAll(/require\('([^']+)'\)/g)) {
      const name = match[1]
      if (name.startsWith('.') || /^(src|standalone)\//.test(name)) visit(resolveId(id, name))
    }
  }
  visit(ENTRY)
  visit('standalone/backend/node.js')
  return found
}

// One classic script that defines self.wiringRequire(id).
function bundleBackend () {
  const out = ['// Built by scripts/build-standalone.js, do not edit.', '(function () {', 'const modules = {}']
  for (const [id, source] of collectModules()) {
    if (id === 'package.json') {
      out.push(`modules['package.json'] = (module) => { module.exports = ${JSON.stringify({ version: JSON.parse(source).version })} }`)
    } else if (id.endsWith('.json')) {
      out.push(`modules[${JSON.stringify(id)}] = (module) => { module.exports = ${source.trim()} }`)
    } else {
      out.push(`modules[${JSON.stringify(id)}] = (module, exports, require, __dirname, Buffer) => {`, source, '}')
    }
  }
  out.push(`const cache = {}
let node = null
const builtin = (name) => {
  if (name === 'url') return { pathToFileURL: (p) => new URL(p, 'file:///') }
  return node[name]
}
function load (id) {
  if (cache[id]) return cache[id].exports
  if (!modules[id]) throw new Error('no module ' + id)
  const module = cache[id] = { exports: {} }
  const dir = id.split('/').slice(0, -1).join('/')
  const require = (name) => {
    if (modules[name]) return load(name)
    if (!name.startsWith('.')) return builtin(name)
    const parts = dir.split('/').filter(Boolean)
    for (const part of name.split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '.') parts.push(part)
    }
    const target = parts.join('/')
    return load(modules[target] ? target : target + '.js')
  }
  modules[id](module, module.exports, require, dir, node && node.Buffer)
  return module.exports
}
node = load('standalone/backend/node.js')
node.fs.writeFileSync('src/schema.sql', ${JSON.stringify(text('src/schema.sql'))})
self.wiringRequire = load
})()`)
  return out.join('\n') + '\n'
}

// The demo boat as one file list: the database and its drawings.
function demoFiles () {
  const names = ['wiring.db']
  for (const dir of ['plans', 'attachments']) {
    for (const name of fs.readdirSync(path.join(ROOT, 'demo', dir)).sort()) {
      if (!name.startsWith('.')) names.push(`${dir}/${name}`)
    }
  }
  return names
}

// The files of the site: a map of path in dist/ to its content.
function siteFiles () {
  const files = new Map()
  const add = (to, content) => {
    if (files.has(to)) throw new Error(`two files would be ${to}`)
    files.set(to, content)
  }
  const walk = (dir, prefix, skip = () => false) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const to = prefix + entry.name
      if (skip(to)) continue
      if (entry.isDirectory()) walk(`${dir}/${entry.name}`, to + '/', skip)
      else add(to, read(`${dir}/${entry.name}`))
    }
  }
  walk('public', '', (name) => name === 'index.html' || name === 'package.json' || name.endsWith('.md'))
  walk('standalone/web', '', (name) => name === 'sw.js' || name === 'agents.md')
  add('sql-wasm.js', read('standalone/vendor/sql-wasm.js'))
  add('sql-wasm.wasm', read('standalone/vendor/sql-wasm.wasm'))
  add('sql.js-LICENSE', read('standalone/vendor/sql.js-LICENSE'))
  add('backend.js', Buffer.from(bundleBackend()))

  const names = demoFiles()
  const hash = crypto.createHash('sha256')
  for (const name of names) {
    const content = read(`demo/${name}`)
    hash.update(name).update(content)
    add(`demo/${name}`, content)
  }
  add('demo/index.json', Buffer.from(JSON.stringify({ hash: hash.digest('hex'), files: names }) + '\n'))

  const { getOpenApi } = require(path.join(ROOT, 'src/openapi'))
  const { version } = require(path.join(ROOT, 'package.json'))
  add('openapi.json', Buffer.from(JSON.stringify(getOpenApi(version), null, 2) + '\n'))
  const guide = read('standalone/web/agents.md')
  add('agents.md', guide)

  // The worker caches every file under a name that changes with any of them.
  const all = crypto.createHash('sha256')
  for (const [name, content] of files) all.update(name).update(content)
  const worker = text('standalone/web/sw.js')
  all.update(worker)
  add('sw.js', Buffer.from(worker
    .replace("'__BUILD__'", JSON.stringify(all.digest('hex').slice(0, 16)))
    .replace('[/* __ASSETS__ */]', JSON.stringify([...files.keys()]))))
  return files
}

function build (outDir = path.join(ROOT, 'dist')) {
  const files = siteFiles()
  fs.rmSync(outDir, { recursive: true, force: true })
  for (const [name, content] of files) {
    const target = path.join(outDir, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
  return [...files.keys()]
}

module.exports = { build, siteFiles, bundleBackend }

if (require.main === module) {
  const names = build(process.argv[2] && path.resolve(process.argv[2]))
  console.log(`${names.length} files written`)
}
