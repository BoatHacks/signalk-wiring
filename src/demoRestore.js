'use strict'

const fs = require('fs')
const path = require('path')
const { Database } = require('./db')

const BACKUP_NAME = 'wiring.db.before-demo'
const BACKUP_SUFFIX = '.before-demo'
const FOLDERS = ['plans', 'attachments']

// Keeps what is there before the demo first replaces it. The folders go first
// and the database last: the database backup marks the whole backup as done, so
// an interrupted one is made again. Each is written beside its target and
// renamed into place. Throws when it cannot be done, so nothing is replaced.
function backUp (dataDir, db, backup) {
  for (const name of FOLDERS) {
    const source = path.join(dataDir, name)
    const target = path.join(dataDir, name + BACKUP_SUFFIX)
    if (!fs.existsSync(source) || fs.existsSync(target)) continue
    const staging = `${target}.new`
    fs.rmSync(staging, { recursive: true, force: true })
    fs.cpSync(source, staging, { recursive: true })
    fs.renameSync(staging, target)
  }
  // VACUUM INTO reads through SQLite, so changes still in the -wal file (the
  // server was stopped without closing the database) are in the copy.
  const staging = `${backup}.new`
  fs.rmSync(staging, { force: true })
  const source = new Database(db)
  try {
    source.prepare('VACUUM INTO ?').run(staging)
  } finally {
    source.close()
  }
  fs.renameSync(staging, backup)
}

// Replaces a folder of the data directory by a copy of the demo one (or by an
// empty folder when the demo has none). The copy is made next to the target and
// renamed into place.
function replaceFolder (dataDir, demoDir, name) {
  const target = path.join(dataDir, name)
  const staging = path.join(dataDir, `${name}.demo-new`)
  fs.rmSync(staging, { recursive: true, force: true })
  const source = path.join(demoDir, name)
  if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
    fs.cpSync(source, staging, { recursive: true })
  } else {
    fs.mkdirSync(staging, { recursive: true })
  }
  fs.rmSync(target, { recursive: true, force: true })
  fs.renameSync(staging, target)
}

// Resets the working data to the demo boat. Only acts when
// <dataDir>/demo/wiring.db exists. The first time, the current wiring.db,
// plans/ and attachments/ are kept as wiring.db.before-demo,
// plans.before-demo/ and attachments.before-demo/; those backups are never
// overwritten. Must run before the Store opens the database. Returns { restored, backedUp, reason }.
function restoreDemoData (dataDir) {
  const demoDir = path.join(dataDir, 'demo')
  const demoDb = path.join(demoDir, 'wiring.db')
  let isFile = false
  try { isFile = fs.statSync(demoDb).isFile() } catch (e) { /* none */ }
  if (!isFile) return { restored: false, backedUp: false, reason: 'no demo database' }

  const db = path.join(dataDir, 'wiring.db')
  const backup = path.join(dataDir, BACKUP_NAME)
  let backedUp = false
  if (fs.existsSync(db) && !fs.existsSync(backup)) {
    backUp(dataDir, db, backup)
    backedUp = true
  }
  fs.rmSync(`${db}-wal`, { force: true })
  fs.rmSync(`${db}-shm`, { force: true })
  const staging = `${db}.demo-new`
  fs.copyFileSync(demoDb, staging)
  fs.renameSync(staging, db)
  replaceFolder(dataDir, demoDir, 'plans')
  replaceFolder(dataDir, demoDir, 'attachments')
  return { restored: true, backedUp, reason: null }
}

module.exports = { BACKUP_NAME, restoreDemoData }
