'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { Database } = require('../src/db')
const { restoreDemoData, BACKUP_NAME } = require('../src/demoRestore')

function tmp () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-restore-'))
}
function write (dir, rel, text) {
  const p = path.join(dir, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text)
}
// The current database has to be a real one: the backup reads it through SQLite.
function writeDb (dir, rel, value) {
  const p = path.join(dir, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.rmSync(p, { force: true })
  const db = new Database(p)
  db.exec('CREATE TABLE IF NOT EXISTS t (v TEXT)')
  db.prepare('INSERT INTO t VALUES (?)').run(value)
  db.close()
}
function readDb (dir, rel) {
  const db = new Database(path.join(dir, rel))
  try { return db.prepare('SELECT v FROM t').all().map((r) => r.v) } finally { db.close() }
}
function read (dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8')
}

test('without demo/wiring.db nothing is touched', () => {
  const dir = tmp()
  write(dir, 'wiring.db', 'mine')
  write(dir, 'plans/a.svg', 'p')
  const r = restoreDemoData(dir)
  assert.equal(r.restored, false)
  assert.equal(read(dir, 'wiring.db'), 'mine')
  assert.equal(read(dir, 'plans/a.svg'), 'p')
  assert.equal(fs.existsSync(path.join(dir, BACKUP_NAME)), false)
})

test('a directory named demo/wiring.db does not count', () => {
  const dir = tmp()
  fs.mkdirSync(path.join(dir, 'demo/wiring.db'), { recursive: true })
  write(dir, 'wiring.db', 'mine')
  assert.equal(restoreDemoData(dir).restored, false)
  assert.equal(read(dir, 'wiring.db'), 'mine')
})

test('the restore replaces the database, plans and attachments and removes -wal and -shm', () => {
  const dir = tmp()
  write(dir, 'demo/wiring.db', 'demo-db')
  write(dir, 'demo/plans/p1.svg', 'demo-plan')
  write(dir, 'demo/attachments/a1.pdf', 'demo-att')
  writeDb(dir, 'wiring.db', 'mine')
  write(dir, 'plans/old.svg', 'old')
  write(dir, 'attachments/old.pdf', 'old')
  const r = restoreDemoData(dir)
  assert.deepEqual(r, { restored: true, backedUp: true, reason: null })
  assert.equal(read(dir, 'wiring.db'), 'demo-db')
  assert.equal(fs.existsSync(path.join(dir, 'wiring.db-wal')), false)
  assert.equal(fs.existsSync(path.join(dir, 'wiring.db-shm')), false)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'plans')), ['p1.svg'])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'attachments')), ['a1.pdf'])
  assert.deepEqual(readDb(dir, BACKUP_NAME), ['mine'])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'plans.before-demo')), ['old.svg'])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'attachments.before-demo')), ['old.pdf'])
  assert.deepEqual(fs.readdirSync(dir).sort(), ['attachments', 'attachments.before-demo', 'demo', 'plans', 'plans.before-demo', 'wiring.db', BACKUP_NAME].sort())
})

test('the first restore keeps the backup and later ones never overwrite it', () => {
  const dir = tmp()
  write(dir, 'demo/wiring.db', 'demo-db')
  writeDb(dir, 'wiring.db', 'real')
  write(dir, 'attachments/real.pdf', 'real')
  assert.equal(restoreDemoData(dir).backedUp, true)
  writeDb(dir, 'wiring.db', 'edited during the demo')
  write(dir, 'attachments/added-in-demo.pdf', 'x')
  const second = restoreDemoData(dir)
  assert.equal(second.backedUp, false)
  assert.deepEqual(readDb(dir, BACKUP_NAME), ['real'])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'attachments.before-demo')), ['real.pdf'])
  assert.equal(read(dir, 'wiring.db'), 'demo-db')
})

test('a first start without a current database makes no backup, and missing demo folders become empty folders', () => {
  const dir = tmp()
  write(dir, 'demo/wiring.db', 'demo-db')
  write(dir, 'plans/old.svg', 'old')
  const r = restoreDemoData(dir)
  assert.equal(r.restored, true)
  assert.equal(r.backedUp, false)
  assert.equal(fs.existsSync(path.join(dir, BACKUP_NAME)), false)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'plans')), [])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'attachments')), [])
})

test('the demo folder itself is left as it was', () => {
  const dir = tmp()
  writeDb(dir, 'demo/wiring.db', 'demo')
  write(dir, 'demo/plans/p.svg', 'x')
  restoreDemoData(dir)
  restoreDemoData(dir)
  assert.deepEqual(readDb(dir, 'demo/wiring.db'), ['demo'])
  assert.equal(read(dir, 'demo/plans/p.svg'), 'x')
})

test('the backup includes changes still in the -wal file', () => {
  const dir = tmp()
  write(dir, 'demo/wiring.db', 'demo-db')
  // A process that dies without closing leaves its rows in the -wal file.
  const script = `
    const { Database } = require(${JSON.stringify(require.resolve('../src/db'))})
    const db = new Database(${JSON.stringify(path.join(dir, 'wiring.db'))})
    db.pragma('journal_mode = WAL')
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('only in the wal')")
    process.kill(process.pid, 'SIGKILL')
  `
  assert.throws(() => execFileSync(process.execPath, ['-e', script], { stdio: 'ignore' }))
  assert.ok(fs.statSync(path.join(dir, 'wiring.db-wal')).size > 0)
  restoreDemoData(dir)
  assert.deepEqual(readDb(dir, BACKUP_NAME), ['only in the wal'])
})

test('a current database that cannot be read is left alone', () => {
  const dir = tmp()
  write(dir, 'demo/wiring.db', 'demo-db')
  write(dir, 'wiring.db', 'not a database, but worth keeping')
  write(dir, 'attachments/mine.pdf', 'mine')
  assert.throws(() => restoreDemoData(dir))
  assert.equal(read(dir, 'wiring.db'), 'not a database, but worth keeping')
  assert.equal(read(dir, 'attachments/mine.pdf'), 'mine')
  assert.equal(fs.existsSync(path.join(dir, BACKUP_NAME)), false)
})
