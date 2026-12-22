'use strict'

// Takes the place of src/db.js in the standalone (plan 0051): the same
// interface, on SQLite compiled to wasm (sql.js). A "path" names a file in the
// in-memory file system; export() gives the bytes to keep.

const fs = require('fs')

let SQL = null
const open = new Map()

function useSqlJs (sql) {
  SQL = sql
}

// A database in WAL mode cannot be opened without shared memory, which sql.js
// does not have. Header bytes 18 and 19 say which journal mode wrote the file;
// 1 is the rollback journal. The plugin turns WAL on again when it opens it.
function withoutWal (bytes) {
  if (bytes.length < 100 || (bytes[18] === 1 && bytes[19] === 1)) return bytes
  const copy = Uint8Array.from(bytes)
  copy[18] = 1
  copy[19] = 1
  return copy
}

// sql.js wants the prefix in the names of named parameters.
function bindable (args) {
  if (args.length === 1 && args[0] !== null && typeof args[0] === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(args[0])) out['@' + k] = v === undefined ? null : v
    return out
  }
  return args.map((v) => (v === undefined ? null : v))
}

class Statement {
  constructor (database, sql) {
    this._database = database
    this._sql = sql
  }

  _with (args, fn) {
    const stmt = this._database._db.prepare(this._sql)
    try {
      if (args.length) stmt.bind(bindable(args))
      return fn(stmt)
    } finally {
      stmt.free()
    }
  }

  run (...args) {
    this._with(args, (stmt) => stmt.step())
    return { changes: this._database._db.getRowsModified() }
  }

  get (...args) {
    return this._with(args, (stmt) => (stmt.step() ? stmt.getAsObject() : undefined))
  }

  all (...args) {
    return this._with(args, (stmt) => {
      const rows = []
      while (stmt.step()) rows.push(stmt.getAsObject())
      return rows
    })
  }

  * iterate (...args) {
    yield * this.all(...args)
  }
}

class Database {
  constructor (path) {
    this.path = path
    this._txDepth = 0
    this._db = fs.existsSync(path) ? new SQL.Database(withoutWal(fs.readFileSync(path))) : new SQL.Database()
    this._configure()
    open.set(path, this)
  }

  // node:sqlite enforces foreign keys by default, sql.js does not.
  _configure () {
    this._db.exec('PRAGMA foreign_keys = ON')
  }

  exec (sql) {
    this._db.exec(sql)
  }

  prepare (sql) {
    // Prepare once now so that bad SQL fails here, as with node:sqlite.
    this._db.prepare(sql).free()
    return new Statement(this, sql)
  }

  pragma (text, options) {
    const stmt = this.prepare(`PRAGMA ${text}`)
    if (options && options.simple) {
      const row = stmt.get()
      return row ? Object.values(row)[0] : undefined
    }
    return stmt.all()
  }

  transaction (fn) {
    return (...args) => {
      const depth = this._txDepth
      const name = `sp_${depth}`
      this.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`)
      this._txDepth = depth + 1
      try {
        const result = fn(...args)
        this._txDepth = depth
        this.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`)
        return result
      } catch (err) {
        this._txDepth = depth
        try {
          this.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`)
        } catch (_) { /* the transaction is already gone */ }
        throw err
      }
    }
  }

  // The database file as bytes. sql.js closes and reopens the database to do
  // this, which forgets the pragmas.
  export () {
    const bytes = this._db.export()
    this._configure()
    return bytes
  }

  close () {
    this._db.close()
    if (open.get(this.path) === this) open.delete(this.path)
  }
}

module.exports = { Database, useSqlJs, withoutWal }
