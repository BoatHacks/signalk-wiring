'use strict'

// The few parts of Node the plugin's server code uses, for the standalone
// (plan 0051): a file system held in memory, paths, random ids and Buffer.

const files = new Map()

const clean = (p) => String(p).split('/').filter((s) => s && s !== '.').join('/')

const fs = {
  files,
  existsSync: (p) => files.has(clean(p)),
  readFileSync: (p, encoding) => {
    const data = files.get(clean(p))
    if (data === undefined) throw new Error(`no such file: ${p}`)
    if (!encoding) return data
    return typeof data === 'string' ? data : new TextDecoder().decode(data)
  },
  writeFileSync: (p, data) => { files.set(clean(p), data) },
  mkdirSync: () => {},
  rmSync: (p) => { files.delete(clean(p)) },
  createReadStream: (p) => ({ pipe: (res) => { res.end(fs.readFileSync(p)) } })
}

const path = {
  join: (...parts) => clean(parts.join('/')),
  dirname: (p) => clean(p).split('/').slice(0, -1).join('/'),
  basename: (p) => clean(p).split('/').pop() || '',
  extname: (p) => {
    const name = path.basename(p)
    const dot = name.lastIndexOf('.')
    return dot > 0 ? name.slice(dot) : ''
  }
}

const crypto = { randomUUID: () => globalThis.crypto.randomUUID() }

class NodeBuffer extends Uint8Array {
  static concat (chunks) {
    const out = new NodeBuffer(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) { out.set(c, at); at += c.length }
    return out
  }

  static isBuffer (value) { return value instanceof NodeBuffer }

  equals (other) {
    return this.length === other.length && this.every((b, i) => b === other[i])
  }

  toString () { return new TextDecoder().decode(this) }
}

module.exports = { fs, path, crypto, Buffer: NodeBuffer }
