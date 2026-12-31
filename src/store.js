'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { Database } = require('./db')
const { deriveCircuits } = require('./circuits')
const { attachBusLoads } = require('./buses')
const { isCriticalType } = require('./safety')
const { CHEMISTRIES, PURPOSES, LINKS, typeChemistry, typePurpose } = require('./batteries')
const { deriveBanks } = require('./banks')
const { deriveArrays } = require('./arrays')
const { isSolarPanelType } = require('./seriesParallel')
const { CURRENTS, typeCurrent, terminalsCurrent, mixesAcAndDc } = require('./current')
const { deriveSwitchability } = require('./switchability')
const { wouldCycle, contentsOf, childrenOf, boundaryCables, cablesTouching } = require('./enclosures')

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')

const TABLES = {
  circuit: {
    table: 'circuits',
    columns: ['id', 'name', 'key', 'cable_ids', 'voltage', 'convention', 'meter_path', 'meter_unit', 'status', 'notes']
  },
  wireRun: {
    table: 'wire_runs',
    columns: [
      'id', 'from_device_id', 'to_device_id', 'gauge', 'gauge_unit', 'quantity',
      'length', 'length_unit', 'zone', 'cable_label', 'switch_ref', 'link', 'protocol',
      'route', 'zone_id', 'tags', 'status', 'notes'
    ]
  },
  device: {
    table: 'devices',
    columns: [
      'id', 'name', 'type', 'role', 'icon_attachment_id', 'zone', 'rated_power_w', 'signalk_path',
      'trip_rating_a', 'rated_ac_a', 'rated_ac_v', 'rated_dc_a', 'rated_dc_v', 'nominal_voltage', 'power_factor', 'current', 'switch_path', 'confirm_switching', 'never_remote',
      'meter_path', 'meter_unit', 'chemistry', 'purpose', 'bank_name', 'capacity_ah', 'usable_fraction', 'make_model', 'installed_on',
      'monitor_device_id', 'voltage_path', 'current_path', 'soc_path', 'time_remaining_path',
      'voc_v', 'isc_a', 'vmp_v', 'imp_a', 'voc_temp_coeff', 'pv_max_v', 'pv_max_a', 'pv_max_w', 'pv_voltage_path', 'pv_power_path',
      'schematic_box_color', 'schematic_icon_color', 'len',
      'pos_x', 'pos_y', 'pos_z', 'zone_id', 'parent_id', 'tags', 'status', 'notes'
    ]
  },
  conduit: {
    table: 'conduits',
    columns: [
      'id', 'name', 'kind', 'inner_diameter', 'diameter_unit', 'zone', 'zone_id', 'route',
      'status', 'notes'
    ]
  },
  backbone: {
    table: 'backbones',
    columns: [
      'id', 'name', 'cable_class', 'length', 'length_unit', 'route', 'terminator_a', 'terminator_b',
      'supply_rating_a', 'status', 'notes'
    ]
  },
  zone: {
    table: 'zones',
    columns: ['id', 'name']
  },
  schematic: {
    table: 'schematics',
    columns: ['id', 'name', 'enclosure_id', 'status', 'notes']
  },
  plan: {
    table: 'plans',
    columns: ['id', 'name', 'view', 'filename', 'z_min', 'z_max', 'calibration', 'status', 'notes']
  }
}

// What a device does with power. Consumers are the default, so devices
// recorded before roles existed stay valid. Distribution covers switches,
// breakers, fuses, bus bars, panels, isolators and relays; converters are
// inverters, chargers and DC-DC units. An enclosure (plan 0024) is a housing
// that holds other devices; cables go to what is inside, never to it.
const DEVICE_ROLES = ['consumer', 'source', 'storage', 'distribution', 'converter', 'enclosure', 'ground']

// Tables whose rows can belong to a zone.
const ZONED_TABLES = ['devices', 'wire_runs', 'conduits']
const ZONED_KINDS = ['device', 'wireRun', 'conduit']
// The conductor types of a cable and of a device terminal.
const CONDUCTOR_TYPES = ['positive', 'negative', 'line', 'neutral', 'earth', 'signal']

// Image types a browser can draw in a small icon. HEIC is accepted as an
// attachment but not here, since most browsers cannot display it.
const ICON_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp']

// Each migration is applied at most once per database, tracked via
// SQLite's own `PRAGMA user_version` (an integer SQLite reserves
// exactly for this). Every step guards itself with a PRAGMA
// table_info() check rather than assuming it's needed, so the same
// list is safe to run against both a fresh database (schema.sql
// already has the new shape — every guard is a no-op) and an existing
// one from before this migration existed.
const MIGRATIONS = [
  {
    version: 1,
    description: 'circuits: source -> source_label, + breaker_rating, voltage; ' +
      'wire_runs: + cable_label, switch_ref, length_unit; ' +
      'devices: + rated_power_w, signalk_path',
    apply (db) {
      const hasColumn = (table, column) =>
        db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)

      if (hasColumn('circuits', 'source') && !hasColumn('circuits', 'source_label')) {
        db.exec('ALTER TABLE circuits RENAME COLUMN source TO source_label')
      }
      if (!hasColumn('circuits', 'breaker_rating')) {
        db.exec('ALTER TABLE circuits ADD COLUMN breaker_rating REAL')
      }
      if (!hasColumn('circuits', 'voltage')) {
        db.exec('ALTER TABLE circuits ADD COLUMN voltage REAL')
      }

      if (!hasColumn('wire_runs', 'cable_label')) {
        db.exec('ALTER TABLE wire_runs ADD COLUMN cable_label TEXT')
      }
      if (!hasColumn('wire_runs', 'switch_ref')) {
        db.exec('ALTER TABLE wire_runs ADD COLUMN switch_ref TEXT')
      }
      if (!hasColumn('wire_runs', 'length_unit')) {
        db.exec('ALTER TABLE wire_runs ADD COLUMN length_unit TEXT')
      }

      if (!hasColumn('devices', 'rated_power_w')) {
        db.exec('ALTER TABLE devices ADD COLUMN rated_power_w REAL')
      }
      if (!hasColumn('devices', 'signalk_path')) {
        db.exec('ALTER TABLE devices ADD COLUMN signalk_path TEXT')
      }
    }
  },
  {
    version: 2,
    description: 'circuits: + panel_device_id; wire_runs: + route; devices: + pos_x, pos_y, pos_z ' +
      '(the plans table comes from schema.sql)',
    apply (db) {
      const hasColumn = (table, column) =>
        db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)
      const addColumn = (table, column, type) => {
        if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      }
      addColumn('circuits', 'panel_device_id', 'TEXT')
      addColumn('wire_runs', 'route', 'TEXT')
      addColumn('devices', 'pos_x', 'REAL')
      addColumn('devices', 'pos_y', 'REAL')
      addColumn('devices', 'pos_z', 'REAL')
    }
  },
  {
    version: 3,
    description: 'wire_runs and devices: + zone_id, tags; every distinct zone string becomes a zone',
    apply (db) {
      const hasColumn = (table, column) =>
        db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)
      for (const table of ['wire_runs', 'devices']) {
        if (!hasColumn(table, 'zone_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN zone_id TEXT REFERENCES zones(id)`)
        if (!hasColumn(table, 'tags')) db.exec(`ALTER TABLE ${table} ADD COLUMN tags TEXT`)
      }

      // Zone strings differing only in case or padding are one zone; the
      // first spelling met becomes its name. The old `zone` text column
      // stays, holding the zone's name, as a rollback aid and so responses
      // keep a readable zone.
      const zoneIdByKey = new Map()
      for (const row of db.prepare('SELECT id, name FROM zones').all()) {
        zoneIdByKey.set(row.name.toLowerCase(), row.id)
      }
      for (const table of ['devices', 'wire_runs']) {
        const rows = db.prepare(
          `SELECT id, zone FROM ${table} WHERE zone_id IS NULL AND zone IS NOT NULL AND TRIM(zone) != '' ORDER BY rowid`
        ).all()
        for (const row of rows) {
          const name = row.zone.trim()
          const key = name.toLowerCase()
          if (!zoneIdByKey.has(key)) {
            const id = crypto.randomUUID()
            db.prepare('INSERT INTO zones (id, name) VALUES (?, ?)').run(id, name)
            zoneIdByKey.set(key, id)
          }
          const zoneId = zoneIdByKey.get(key)
          const canonical = db.prepare('SELECT name FROM zones WHERE id = ?').get(zoneId).name
          db.prepare(`UPDATE ${table} SET zone_id = ?, zone = ? WHERE id = ?`).run(zoneId, canonical, row.id)
        }
      }
    }
  },
  {
    version: 4,
    description: "devices: + role (default 'consumer')",
    apply (db) {
      const hasRole = db.prepare('PRAGMA table_info(devices)').all().some((c) => c.name === 'role')
      if (!hasRole) db.exec("ALTER TABLE devices ADD COLUMN role TEXT NOT NULL DEFAULT 'consumer'")
    }
  },
  {
    version: 5,
    description: 'devices: + icon_attachment_id',
    apply (db) {
      const has = db.prepare('PRAGMA table_info(devices)').all().some((c) => c.name === 'icon_attachment_id')
      if (!has) db.exec('ALTER TABLE devices ADD COLUMN icon_attachment_id TEXT')
    }
  },
  {
    version: 6,
    description: 'conduits and wire_run_conduits (the tables come from schema.sql; this guards the version)',
    apply (db) {
      // schema.sql runs on every open with IF NOT EXISTS, so by now the
      // tables exist for fresh and old databases alike. Create them here
      // too in case this step is ever run without that file.
      const exists = (name) =>
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      if (!exists('conduits')) {
        db.exec(`CREATE TABLE conduits (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, inner_diameter REAL,
          diameter_unit TEXT, zone TEXT, zone_id TEXT REFERENCES zones(id), route TEXT,
          status TEXT NOT NULL DEFAULT 'active', notes TEXT)`)
      }
      if (!exists('wire_run_conduits')) {
        db.exec(`CREATE TABLE wire_run_conduits (
          wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
          conduit_id TEXT NOT NULL REFERENCES conduits(id),
          position INTEGER NOT NULL, PRIMARY KEY (wire_run_id, conduit_id))`)
      }
    }
  }
  ,
  {
    version: 7,
    description: 'plan 0014: cables between devices with conductors, device terminals, trip rating, ' +
      'nominal voltage and power factor; circuits keyed by what the cables imply',
    apply (db) {
      const hasColumn = (table, column) =>
        db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)
      const addColumn = (table, column, type) => {
        if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      }

      addColumn('devices', 'trip_rating_a', 'REAL')
      addColumn('devices', 'nominal_voltage', 'REAL')
      addColumn('devices', 'power_factor', 'REAL')

      // schema.sql has created the two new tables by now (IF NOT EXISTS), for
      // fresh and old databases alike; this only matters if it was skipped.
      db.exec(`CREATE TABLE IF NOT EXISTS wire_run_conductors (
        id TEXT PRIMARY KEY, wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
        position INTEGER NOT NULL, conductor TEXT NOT NULL, color TEXT,
        from_device_id TEXT REFERENCES devices(id), to_device_id TEXT REFERENCES devices(id),
        from_terminal TEXT, to_terminal TEXT)`)
      db.exec(`CREATE TABLE IF NOT EXISTS device_terminals (
        id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
        position INTEGER NOT NULL, name TEXT NOT NULL, conductor TEXT NOT NULL,
        voltage REAL, port TEXT)`)

      // Circuits: records now follow the cables. The hand-entered source,
      // breaker, panel fields are retired; a circuit made by hand has no key
      // and is kept as removed at the next sync (name and notes survive).
      addColumn('circuits', 'key', 'TEXT')
      addColumn('circuits', 'cable_ids', 'TEXT')
      for (const column of ['source_label', 'breaker_rating', 'panel_ref', 'panel_device_id']) {
        if (hasColumn('circuits', column)) db.exec(`ALTER TABLE circuits DROP COLUMN ${column}`)
      }

      // Wire runs: free-text ends become devices.
      if (hasColumn('wire_runs', 'circuit_id')) {
        const devices = db.prepare('SELECT id, name FROM devices').all()
        const byId = new Set(devices.map((d) => d.id))
        const byName = new Map()
        for (const d of devices) {
          const key = String(d.name).trim().toLowerCase()
          if (!byName.has(key)) byName.set(key, d.id)
        }
        const resolve = (text) => {
          if (typeof text !== 'string' || !text.trim()) return null
          if (byId.has(text)) return text
          return byName.get(text.trim().toLowerCase()) || null
        }
        const old = db.prepare('SELECT * FROM wire_runs ORDER BY rowid').all()

        db.pragma('foreign_keys = OFF')
        try {
          db.transaction(() => {
            db.exec(`CREATE TABLE wire_runs_new (
              id TEXT PRIMARY KEY,
              from_device_id TEXT REFERENCES devices(id),
              to_device_id TEXT REFERENCES devices(id),
              gauge REAL, gauge_unit TEXT, length REAL, length_unit TEXT, zone TEXT,
              cable_label TEXT, switch_ref TEXT, route TEXT,
              zone_id TEXT REFERENCES zones(id), tags TEXT,
              status TEXT NOT NULL DEFAULT 'active', notes TEXT)`)
            const insert = db.prepare(`INSERT INTO wire_runs_new
              (id, from_device_id, to_device_id, gauge, gauge_unit, length, length_unit, zone,
               cable_label, switch_ref, route, zone_id, tags, status, notes)
              VALUES (@id, @from_device_id, @to_device_id, @gauge, @gauge_unit, @length, @length_unit, @zone,
               @cable_label, @switch_ref, @route, @zone_id, @tags, @status, @notes)`)
            const insertConductor = db.prepare(`INSERT INTO wire_run_conductors
              (id, wire_run_id, position, conductor, color) VALUES (?, ?, 0, 'positive', ?)`)
            for (const row of old) {
              const from = resolve(row.from_endpoint)
              const to = resolve(row.to_endpoint)
              // A free-text end that matches no device is kept in the notes
              // so nothing is lost; the cable then shows as unfinished.
              const lost = []
              if (!from && row.from_endpoint) lost.push(`From: ${row.from_endpoint}`)
              if (!to && row.to_endpoint) lost.push(`To: ${row.to_endpoint}`)
              const notes = lost.length
                ? [row.notes, `Before devices were linked: ${lost.join(', ')}`].filter(Boolean).join('\n')
                : row.notes
              insert.run({
                id: row.id,
                from_device_id: from,
                to_device_id: to,
                gauge: row.gauge,
                gauge_unit: row.gauge_unit,
                length: row.length,
                length_unit: row.length_unit,
                zone: row.zone,
                cable_label: row.cable_label,
                switch_ref: row.switch_ref,
                route: row.route,
                zone_id: row.zone_id,
                tags: row.tags,
                status: row.status,
                notes
              })
              insertConductor.run(crypto.randomUUID(), row.id, row.color || null)
            }
            db.exec('DROP TABLE wire_runs')
            db.exec('ALTER TABLE wire_runs_new RENAME TO wire_runs')
          })()
        } finally {
          db.pragma('foreign_keys = ON')
        }
      }

      db.exec('CREATE INDEX IF NOT EXISTS idx_wire_runs_from ON wire_runs (from_device_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_wire_runs_to ON wire_runs (to_device_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_conductors_wire_run ON wire_run_conductors (wire_run_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_terminals_device ON device_terminals (device_id)')
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_circuits_key ON circuits (key) WHERE key IS NOT NULL')
    }
  },
  {
    version: 8,
    description: 'plan 0016: schematics with their devices and bent wires (tables come from schema.sql; this guards the version)',
    apply (db) {
      db.exec(`CREATE TABLE IF NOT EXISTS schematics (
        id TEXT PRIMARY KEY, name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active', notes TEXT)`)
      db.exec(`CREATE TABLE IF NOT EXISTS schematic_devices (
        id TEXT PRIMARY KEY, schematic_id TEXT NOT NULL REFERENCES schematics(id),
        position INTEGER NOT NULL, device_id TEXT NOT NULL REFERENCES devices(id),
        x REAL NOT NULL, y REAL NOT NULL)`)
      db.exec(`CREATE TABLE IF NOT EXISTS schematic_wires (
        id TEXT PRIMARY KEY, schematic_id TEXT NOT NULL REFERENCES schematics(id),
        position INTEGER NOT NULL, wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
        points TEXT)`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_schematic_devices_schematic ON schematic_devices (schematic_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_schematic_wires_schematic ON schematic_wires (schematic_id)')
    }
  },
  {
    version: 9,
    description: 'plan 0017: devices + switch_path, confirm_switching, never_remote, meter_path, meter_unit; ' +
      'circuits + meter_path, meter_unit; calibration_runs',
    apply (db) {
      const hasColumn = (table, column) =>
        db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)
      const addColumn = (table, column, type) => {
        if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      }
      addColumn('devices', 'switch_path', 'TEXT')
      addColumn('devices', 'confirm_switching', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('devices', 'never_remote', 'INTEGER NOT NULL DEFAULT 0')
      addColumn('devices', 'meter_path', 'TEXT')
      addColumn('devices', 'meter_unit', 'TEXT')
      addColumn('circuits', 'meter_path', 'TEXT')
      addColumn('circuits', 'meter_unit', 'TEXT')
      // schema.sql has created calibration_runs by now, for fresh and old
      // databases alike; this only matters if it was skipped.
      db.exec(`CREATE TABLE IF NOT EXISTS calibration_runs (
        id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
        switch_device_id TEXT REFERENCES devices(id), consumer_ids TEXT,
        method TEXT NOT NULL CHECK (method IN ('delta', 'watch')),
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'cancelled')),
        review TEXT NOT NULL DEFAULT 'pending' CHECK (review IN ('pending', 'accepted', 'rejected')),
        meter_path TEXT, meter_unit TEXT, voltage REAL, estimate INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL, ended_at TEXT, params TEXT, samples TEXT, details TEXT,
        avg_w REAL, peak_w REAL, duty_cycle REAL, confidence TEXT, error TEXT)`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_calibration_runs_device ON calibration_runs (device_id)')
    }
  },
  {
    version: 10,
    description: 'plan 0019: devices + current (ac, dc or null), filled once from the type and terminals',
    apply (db) {
      const hasColumn = db.prepare('PRAGMA table_info(devices)').all().some((c) => c.name === 'current')
      if (!hasColumn) db.exec('ALTER TABLE devices ADD COLUMN current TEXT')
      // The one-time fill: only where nothing is set, never over a mark.
      const terminals = db.prepare('SELECT conductor FROM device_terminals WHERE device_id = ?')
      const set = db.prepare('UPDATE devices SET current = ? WHERE id = ? AND current IS NULL')
      for (const d of db.prepare('SELECT id, type FROM devices WHERE current IS NULL').all()) {
        const value = typeCurrent(d.type) || terminalsCurrent(terminals.all(d.id))
        if (value) set.run(value, d.id)
      }
    }
  },
  {
    version: 11,
    description: 'plan 0020: devices + battery details and monitor paths; wire_runs + link; chemistry and purpose filled once from the type',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      const add = (table, col, type) => { if (!has(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`) }
      add('devices', 'chemistry', 'TEXT')
      add('devices', 'purpose', 'TEXT')
      add('devices', 'capacity_ah', 'REAL')
      add('devices', 'usable_fraction', 'REAL')
      for (const col of ['make_model', 'installed_on', 'monitor_device_id', 'voltage_path', 'current_path', 'soc_path', 'time_remaining_path']) {
        add('devices', col, 'TEXT')
      }
      add('wire_runs', 'link', 'TEXT')
      // The one-time fill: only where nothing is set, never over a mark, and
      // the type text stays as it is.
      const setChem = db.prepare('UPDATE devices SET chemistry = ? WHERE id = ? AND chemistry IS NULL')
      const setPurpose = db.prepare('UPDATE devices SET purpose = ? WHERE id = ? AND purpose IS NULL')
      for (const d of db.prepare('SELECT id, type FROM devices').all()) {
        const chemistry = typeChemistry(d.type)
        if (chemistry) setChem.run(chemistry, d.id)
        const purpose = typePurpose(d.type)
        if (purpose) setPurpose.run(purpose, d.id)
      }
    }
  },
  {
    version: 12,
    description: 'plan 0021: devices + AC and DC rated current and voltage',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      for (const col of ['rated_ac_a', 'rated_ac_v', 'rated_dc_a', 'rated_dc_v']) {
        if (!has('devices', col)) db.exec(`ALTER TABLE devices ADD COLUMN ${col} REAL`)
      }
    }
  },
  {
    version: 13,
    description: 'plan 0022: schematic_stubs, the saved position of an off-page tab on a page',
    apply (db) {
      db.exec(`CREATE TABLE IF NOT EXISTS schematic_stubs (
        id TEXT PRIMARY KEY, schematic_id TEXT NOT NULL REFERENCES schematics(id),
        position INTEGER NOT NULL, wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
        x REAL NOT NULL, y REAL NOT NULL)`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_schematic_stubs_schematic ON schematic_stubs (schematic_id)')
    }
  },
  {
    version: 14,
    description: 'plan 0023: schematic_zones, a zone drawn as a rectangle, oval or polygon on a page',
    apply (db) {
      db.exec(`CREATE TABLE IF NOT EXISTS schematic_zones (
        id TEXT PRIMARY KEY, schematic_id TEXT NOT NULL REFERENCES schematics(id),
        position INTEGER NOT NULL, zone_id TEXT NOT NULL REFERENCES zones(id),
        kind TEXT NOT NULL CHECK (kind IN ('rect', 'oval', 'polygon')),
        x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL,
        points TEXT, UNIQUE (schematic_id, zone_id))`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_schematic_zones_schematic ON schematic_zones (schematic_id)')
    }
  },
  {
    version: 15,
    description: 'plan 0024: devices + parent_id (the enclosure a device sits in), schematics + enclosure_id (the enclosure a page is the inside of, one page per enclosure)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      if (!has('devices', 'parent_id')) db.exec('ALTER TABLE devices ADD COLUMN parent_id TEXT REFERENCES devices(id)')
      if (!has('schematics', 'enclosure_id')) db.exec('ALTER TABLE schematics ADD COLUMN enclosure_id TEXT REFERENCES devices(id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_devices_parent ON devices (parent_id)')
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_schematics_enclosure ON schematics (enclosure_id) WHERE enclosure_id IS NOT NULL')
    }
  },
  {
    version: 16,
    description: 'plan 0028: schematic_devices + hand_placed (1 when the user dragged or dropped the device; old rows read as free)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      if (!has('schematic_devices', 'hand_placed')) db.exec('ALTER TABLE schematic_devices ADD COLUMN hand_placed INTEGER NOT NULL DEFAULT 0')
    }
  },
  {
    version: 17,
    description: 'plan 0030: devices + schematic_box_color and schematic_icon_color (hex text, null means the theme color)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      if (!has('devices', 'schematic_box_color')) db.exec('ALTER TABLE devices ADD COLUMN schematic_box_color TEXT')
      if (!has('devices', 'schematic_icon_color')) db.exec('ALTER TABLE devices ADD COLUMN schematic_icon_color TEXT')
    }
  },
  {
    version: 18,
    description: 'plan 0037: backbones and backbone_taps (NMEA 2000), devices + len (load equivalency number)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      const exists = (name) =>
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      if (!has('devices', 'len')) db.exec('ALTER TABLE devices ADD COLUMN len REAL')
      // schema.sql has created the tables by now; guard in case it was skipped.
      if (!exists('backbones')) {
        db.exec(`CREATE TABLE backbones (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, cable_class TEXT, length REAL, length_unit TEXT,
          route TEXT, terminator_a INTEGER NOT NULL DEFAULT 0, terminator_b INTEGER NOT NULL DEFAULT 0,
          supply_rating_a REAL, status TEXT NOT NULL DEFAULT 'active', notes TEXT)`)
      }
      if (!exists('backbone_taps')) {
        db.exec(`CREATE TABLE backbone_taps (
          id TEXT PRIMARY KEY, backbone_id TEXT NOT NULL REFERENCES backbones(id),
          position INTEGER NOT NULL, device_id TEXT NOT NULL REFERENCES devices(id), port TEXT,
          drop_length REAL, along REAL, power_feed INTEGER NOT NULL DEFAULT 0,
          fed_from_device_id TEXT REFERENCES devices(id))`)
      }
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_backbone_taps_device_port ON backbone_taps (backbone_id, device_id, COALESCE(port, ''))")
      db.exec('CREATE INDEX IF NOT EXISTS idx_backbone_taps_device ON backbone_taps (device_id)')
    }
  },
  {
    version: 19,
    description: 'plan 0037: schematic_backbones, a backbone placed on a schematic page',
    apply (db) {
      db.exec(`CREATE TABLE IF NOT EXISTS schematic_backbones (
        id TEXT PRIMARY KEY, schematic_id TEXT NOT NULL REFERENCES schematics(id),
        position INTEGER NOT NULL, backbone_id TEXT NOT NULL REFERENCES backbones(id),
        x REAL NOT NULL, y REAL NOT NULL, hand_placed INTEGER NOT NULL DEFAULT 0,
        UNIQUE (schematic_id, backbone_id))`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_schematic_backbones_schematic ON schematic_backbones (schematic_id)')
    }
  },
  {
    version: 20,
    description: 'plan 0037: wire_runs + protocol (NMEA 2000 cable, Seatalk-1, NMEA 0183, sensor, other; null for none)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      if (!has('wire_runs', 'protocol')) db.exec('ALTER TABLE wire_runs ADD COLUMN protocol TEXT')
    }
  },
  {
    version: 21,
    description: 'plan 0047: device_terminals + connector, size, gender, pins (the physical connector of a terminal or port)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      for (const [col, type] of [['connector', 'TEXT'], ['size', 'TEXT'], ['gender', 'TEXT'], ['pins', 'INTEGER']]) {
        if (!has('device_terminals', col)) db.exec(`ALTER TABLE device_terminals ADD COLUMN ${col} ${type}`)
      }
    }
  },
  {
    version: 22,
    description: 'plan 0048: devices + solar panel figures (Voc, Isc, Vmp, Imp, Voc temperature coefficient), PV controller limits and live paths; panel-to-panel cables written as negative conductors become series links',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      for (const col of ['voc_v', 'isc_a', 'vmp_v', 'imp_a', 'voc_temp_coeff', 'pv_max_v', 'pv_max_a', 'pv_max_w']) {
        if (!has('devices', col)) db.exec(`ALTER TABLE devices ADD COLUMN ${col} REAL`)
      }
      for (const col of ['pv_voltage_path', 'pv_power_path']) {
        if (!has('devices', col)) db.exec(`ALTER TABLE devices ADD COLUMN ${col} TEXT`)
      }
      // The workaround of a string recorded before arrays existed: a cable between
      // two solar panels, no link, every conductor negative. It becomes a series
      // link with one positive conductor, as a battery series link is.
      const isPanel = db.prepare("SELECT 1 FROM devices WHERE id = ? AND LOWER(TRIM(type)) = 'solar panel'")
      const runs = db.prepare("SELECT id, from_device_id, to_device_id FROM wire_runs WHERE link IS NULL AND status != 'removed'").all()
      const conductorsOf = db.prepare('SELECT conductor FROM wire_run_conductors WHERE wire_run_id = ?')
      for (const run of runs) {
        if (!isPanel.get(run.from_device_id) || !isPanel.get(run.to_device_id)) continue
        const conductors = conductorsOf.all(run.id)
        if (conductors.length === 0 || !conductors.every((c) => c.conductor === 'negative')) continue
        db.prepare("UPDATE wire_runs SET link = 'series' WHERE id = ?").run(run.id)
        db.prepare("UPDATE wire_run_conductors SET conductor = 'positive' WHERE wire_run_id = ?").run(run.id)
      }
    }
  },
  {
    version: 23,
    description: 'plan 0059: devices + bank name (puts batteries in one bank by hand)',
    apply (db) {
      const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
      if (!has('devices', 'bank_name')) db.exec('ALTER TABLE devices ADD COLUMN bank_name TEXT')
    }
  },
  {
    version: 24,
    description: 'plan 0060: wire_runs + quantity (parallel runs of the same gauge and length; null for one)',
    apply (db) {
      const has = db.prepare('PRAGMA table_info(wire_runs)').all().some((c) => c.name === 'quantity')
      if (!has) db.exec('ALTER TABLE wire_runs ADD COLUMN quantity INTEGER')
    }
  }
]

const TERMINAL_GENDERS = ['socket', 'plug']
const CABLE_PROTOCOLS = ['nmea2000', 'seatalk1', 'nmea0183', 'sensor', 'ethernet', 'canbus', 'usb', 'hdmi', 'serial', 'coax', 'other']
const BACKBONE_CLASSES = ['micro', 'mini', 'maxi']
const ZONE_SHAPE_KINDS = ['rect', 'oval', 'polygon']
const RATING_COLUMNS = ['rated_ac_a', 'rated_ac_v', 'rated_dc_a', 'rated_dc_v']
const METER_UNITS = ['A', 'W']
const RUN_METHODS = ['delta', 'watch']
const RUN_STATUSES = ['running', 'done', 'failed', 'cancelled']
const RUN_REVIEWS = ['pending', 'accepted', 'rejected']
const RUN_COLUMNS = [
  'device_id', 'switch_device_id', 'consumer_ids', 'method', 'status', 'review', 'meter_path', 'meter_unit',
  'voltage', 'estimate', 'started_at', 'ended_at', 'params', 'samples', 'details', 'avg_w', 'peak_w',
  'duty_cycle', 'confidence', 'error'
]
const RUN_JSON_COLUMNS = ['consumer_ids', 'params', 'samples', 'details']

// A run row as the rest of the code sees it: JSON columns parsed.
function runFromRow (row) {
  if (!row) return null
  const out = { ...row }
  for (const c of RUN_JSON_COLUMNS) out[c] = typeof row[c] === 'string' ? JSON.parse(row[c]) : null
  return out
}

const numberOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v))
const textOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)

const checkConductorType = (value, what) => {
  if (!CONDUCTOR_TYPES.includes(value)) {
    throw new Error(`${what} must be one of: ${CONDUCTOR_TYPES.join(', ')}`)
  }
  return value
}

// Child tables written as part of their parent record.
const CHILDREN = {
  wireRun: {
    field: 'conductors',
    table: 'wire_run_conductors',
    parent: 'wire_run_id',
    columns: ['conductor', 'color', 'from_device_id', 'to_device_id', 'from_terminal', 'to_terminal'],
    toKey: (column) => column.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
    fromRow: (r) => ({
      conductor: r.conductor,
      color: r.color,
      fromDeviceId: r.from_device_id,
      toDeviceId: r.to_device_id,
      fromTerminal: r.from_terminal,
      toTerminal: r.to_terminal
    }),
    normalize: (i) => ({
      conductor: i.conductor,
      color: textOrNull(i.color),
      fromDeviceId: textOrNull(i.fromDeviceId),
      toDeviceId: textOrNull(i.toDeviceId),
      fromTerminal: textOrNull(i.fromTerminal),
      toTerminal: textOrNull(i.toTerminal)
    }),
    check (item, store) {
      const out = CHILDREN.wireRun.normalize(item)
      checkConductorType(out.conductor, 'conductor')
      for (const key of ['fromDeviceId', 'toDeviceId']) {
        if (out[key] && !store.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(out[key])) {
          throw new Error(`device not found: ${out[key]}`)
        }
      }
      return out
    }
  },
  backbone: {
    field: 'taps',
    table: 'backbone_taps',
    parent: 'backbone_id',
    columns: ['device_id', 'port', 'drop_length', 'along', 'power_feed', 'fed_from_device_id'],
    toKey: (column) => column.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
    fromRow: (r) => ({
      deviceId: r.device_id,
      port: r.port,
      dropLength: r.drop_length,
      along: r.along,
      powerFeed: Boolean(r.power_feed),
      fedFromDeviceId: r.fed_from_device_id
    }),
    normalize: (i) => ({
      deviceId: textOrNull(i.deviceId),
      port: textOrNull(i.port),
      dropLength: numberOrNull(i.dropLength),
      along: numberOrNull(i.along),
      powerFeed: i.powerFeed === true || i.powerFeed === 1 ? 1 : 0,
      fedFromDeviceId: textOrNull(i.fedFromDeviceId)
    }),
    check (item, store) {
      const out = CHILDREN.backbone.normalize(item)
      if (!out.deviceId) throw new Error('a tap needs a device')
      if (!store.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(out.deviceId)) {
        throw new Error(`device not found: ${out.deviceId}`)
      }
      for (const key of ['dropLength', 'along']) {
        const v = out[key]
        if (v !== null && (!Number.isFinite(v) || v < 0)) throw new Error(`a tap ${key === 'dropLength' ? 'drop length' : 'position along the backbone'} must be a number of 0 or more`)
      }
      if (out.powerFeed) {
        if (!out.fedFromDeviceId) throw new Error('a power feed tap needs the fuse, breaker or source it is fed from')
        if (!store.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(out.fedFromDeviceId)) {
          throw new Error(`device not found: ${out.fedFromDeviceId}`)
        }
      } else if (out.fedFromDeviceId) {
        throw new Error('only a power feed tap names what it is fed from')
      }
      return out
    }
  },
  device: {
    field: 'terminals',
    table: 'device_terminals',
    parent: 'device_id',
    columns: ['name', 'conductor', 'voltage', 'port', 'connector', 'size', 'gender', 'pins'],
    toKey: (column) => column,
    fromRow: (r) => ({
      name: r.name,
      conductor: r.conductor,
      voltage: r.voltage,
      port: r.port,
      connector: r.connector ?? null,
      size: r.size ?? null,
      gender: r.gender ?? null,
      pins: r.pins ?? null
    }),
    normalize: (i) => ({
      name: textOrNull(i.name),
      conductor: i.conductor,
      voltage: numberOrNull(i.voltage),
      port: textOrNull(i.port),
      connector: textOrNull(i.connector),
      size: textOrNull(i.size),
      gender: textOrNull(i.gender),
      pins: numberOrNull(i.pins)
    }),
    check (item) {
      const out = CHILDREN.device.normalize(item)
      if (!out.name) throw new Error('a terminal needs a name')
      checkConductorType(out.conductor, 'terminal conductor')
      if (out.gender !== null && !TERMINAL_GENDERS.includes(out.gender)) {
        throw new Error(`terminal gender must be one of: ${TERMINAL_GENDERS.join(', ')}`)
      }
      if (out.pins !== null && (!Number.isInteger(out.pins) || out.pins < 1)) {
        throw new Error('terminal pins must be a whole number of 1 or more')
      }
      for (const key of ['connector', 'size']) {
        if (out[key] !== null && out[key].length > 60) throw new Error(`terminal ${key} is too long (60 characters at most)`)
      }
      return out
    }
  }
}

// Records are never hard-deleted (SPEC.md §3.1): "removing" a wire run or
// device means setting status to 'removed' so the history stays queryable.
const REMOVED_STATUS = 'removed'
const RESTORED_SUMMARY = 'restored (undo)'
const REMOVED_WITH_CONTENTS = 'removed with contents'

// The one allowed way back from removed to active is the undo message, so a
// write that does it is logged as a restore (SPEC.md section 3.2).
function changeSummary (existing, updated) {
  if (existing.status !== REMOVED_STATUS && updated.status === REMOVED_STATUS) return 'removed'
  if (existing.status === REMOVED_STATUS && updated.status === 'active') return RESTORED_SUMMARY
  return 'updated'
}

// The name of a record that no longer exists, from its newest logged entry
// that carries one (the permanent deletion entry, a deleted zone, a creation).
function loggedName (rows) {
  for (const row of rows) {
    let diff
    try { diff = JSON.parse(row.diff_json) } catch (e) { continue }
    if (!diff) continue
    const name = (typeof diff.name === 'string' && diff.name) ||
      (diff.before && diff.before.name) || (diff.after && diff.after.name)
    if (name) return name
  }
  return null
}

// The units a record's numbers are in, so an entry that changed only a number
// can still say "6 to 10 mm2".
function unitsOf (record) {
  const units = {}
  if (record) {
    for (const f of ['gauge_unit', 'length_unit', 'diameter_unit']) if (record[f]) units[f] = record[f]
  }
  return units
}

const PURGED_SUMMARY = 'permanently deleted'

class Store {
  constructor (dbPath) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(SCHEMA_SQL)
    this._migrate()
  }

  close () {
    this.db.close()
  }

  _migrate () {
    const currentVersion = this.db.pragma('user_version', { simple: true })
    for (const migration of MIGRATIONS) {
      if (migration.version > currentVersion) {
        migration.apply(this.db)
        this.db.pragma(`user_version = ${migration.version}`)
      }
    }
  }

  create (kind, fields) {
    const { table, columns } = TABLES[kind]
    const id = fields.id || crypto.randomUUID()
    let row = { ...fields, id, status: fields.status || 'active' }
    if (kind === 'zone') row.name = this._checkZoneName(row.name, id)
    else if (ZONED_KINDS.includes(kind)) row = this._resolveZone(this._checkConduit(kind, row, true))
    // A new device starts with a LEN of 0; null stays the value for "unknown".
    if (kind === 'device' && !('len' in row)) row = { ...row, len: 0 }
    if (kind === 'device') row = this._checkLen(this._checkSolar(this._checkRatings(this._checkBattery(id, this._checkSwitching(this._checkColors(this._checkIcon(id, this._checkParent(id, this._checkRole(row), null))), true)))))
    else if (kind === 'circuit') row = this._checkSwitching(row, false)
    if (kind === 'backbone') row = this._checkBackbone(kind, row, true)
    if (kind === 'wireRun') { this._checkWireRunEnds(row); row = this._checkProtocol(this._checkLink(row, null)); row = this._checkQuantity(this._checkGauge(row, null)) }
    if (kind === 'schematic') { row.name = this._checkSchematicName(row.name); row = this._checkEnclosureId(row, null) }
    const lists = kind === 'schematic' ? this._checkSchematicLists(row) : null
    const children = this._childrenOf(kind)
    const list = children ? this._checkChildren(kind, children, row[children.field], row) : null
    const cols = columns.filter((c) => c in row)
    const placeholders = cols.map((c) => `@${c}`).join(', ')
    this.db.transaction(() => {
      this.db
        .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`)
        .run(row)
      if (list) this._writeChildren(children, id, list)
      if (lists) this._writeSchematicLists(id, lists)
    })()
    this._logChange(kind, id, 'created', { after: this.get(kind, id) })
    this._afterWrite(kind)
    return this.get(kind, id)
  }

  get (kind, id) {
    const { table } = TABLES[kind]
    const row = this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) || null
    return row ? this._withChildren(kind, [row])[0] : null
  }

  list (kind) {
    const { table } = TABLES[kind]
    const order = kind === 'zone' ? ' ORDER BY name COLLATE NOCASE' : ''
    return this._withChildren(kind, this.db.prepare(`SELECT * FROM ${table}${order}`).all())
  }

  // Schematics (plan 0016). A page lists its devices (with x and y) and the
  // cables the user bent (with their bend points). Both are written with the
  // page. Only adding or removing a device on a page is a logged change:
  // moving a device or a bend point is layout and is not, and a wire needs no
  // entry because the cable itself carries the wiring facts.
  _withSchematicLists (rows) {
    if (rows.length === 0) return rows
    const one = rows.length === 1
    const devices = one
      ? this.db.prepare('SELECT * FROM schematic_devices WHERE schematic_id = ? ORDER BY position').all(rows[0].id)
      : this.db.prepare('SELECT * FROM schematic_devices ORDER BY schematic_id, position').all()
    const wires = one
      ? this.db.prepare('SELECT * FROM schematic_wires WHERE schematic_id = ? ORDER BY position').all(rows[0].id)
      : this.db.prepare('SELECT * FROM schematic_wires ORDER BY schematic_id, position').all()
    const stubs = one
      ? this.db.prepare('SELECT * FROM schematic_stubs WHERE schematic_id = ? ORDER BY position').all(rows[0].id)
      : this.db.prepare('SELECT * FROM schematic_stubs ORDER BY schematic_id, position').all()
    const zoneShapes = one
      ? this.db.prepare('SELECT * FROM schematic_zones WHERE schematic_id = ? ORDER BY position').all(rows[0].id)
      : this.db.prepare('SELECT * FROM schematic_zones ORDER BY schematic_id, position').all()
    const placed = one
      ? this.db.prepare('SELECT * FROM schematic_backbones WHERE schematic_id = ? ORDER BY position').all(rows[0].id)
      : this.db.prepare('SELECT * FROM schematic_backbones ORDER BY schematic_id, position').all()
    const group = (list, map) => {
      const by = new Map()
      for (const r of list) {
        if (!by.has(r.schematic_id)) by.set(r.schematic_id, [])
        by.get(r.schematic_id).push(map(r))
      }
      return by
    }
    const dByS = group(devices, (r) => ({ deviceId: r.device_id, x: r.x, y: r.y, ...(r.hand_placed ? { handPlaced: true } : {}) }))
    const wByS = group(wires, (r) => ({ wireRunId: r.wire_run_id, points: r.points ? JSON.parse(r.points) : [] }))
    const sByS = group(stubs, (r) => ({ wireRunId: r.wire_run_id, x: r.x, y: r.y }))
    const zByS = group(zoneShapes, (r) => {
      const shape = { zoneId: r.zone_id, kind: r.kind, x: r.x, y: r.y, width: r.width, height: r.height }
      if (r.kind === 'polygon') shape.points = r.points ? JSON.parse(r.points) : []
      return shape
    })
    const bByS = group(placed, (r) => ({ backboneId: r.backbone_id, x: r.x, y: r.y, ...(r.hand_placed ? { handPlaced: true } : {}) }))
    return rows.map((row) => ({ ...row, devices: dByS.get(row.id) || [], wires: wByS.get(row.id) || [], stubs: sByS.get(row.id) || [], zone_shapes: zByS.get(row.id) || [], backbone_boxes: bByS.get(row.id) || [] }))
  }

  _checkSchematicName (name) {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed) throw new Error('a schematic needs a name')
    return trimmed
  }

  // Validates and normalises the lists of a schematic write. A list that was
  // not given is null (left alone). A wire without bend points is dropped,
  // since an unbent wire needs no row.
  _checkSchematicLists (fields, existing = null) {
    const out = { devices: null, wires: null, stubs: null, zone_shapes: null, backbone_boxes: null }
    const finite = (v, what) => {
      const n = Number(v)
      if (v === null || v === '' || v === undefined || !Number.isFinite(n)) throw new Error(`${what} must be a number`)
      return n
    }
    if (fields.devices !== undefined) {
      if (!Array.isArray(fields.devices)) throw new Error('devices must be a list')
      const seen = new Set()
      const had = new Set(((existing && existing.devices) || []).map((d) => d.deviceId))
      const insideOf = existing ? existing.enclosure_id : fields.enclosure_id
      out.devices = fields.devices.map((item) => {
        const deviceId = item && item.deviceId
        const device = deviceId && this.db.prepare('SELECT name, parent_id FROM devices WHERE id = ?').get(deviceId)
        if (!device) throw new Error(`device not found: ${deviceId}`)
        if (seen.has(deviceId)) throw new Error(`device listed twice: ${deviceId}`)
        seen.add(deviceId)
        // Plan 0024: what an enclosure holds goes on its inside page only (a
        // placement made before it was put inside stays), and an enclosure is
        // not placed on its own inside page.
        if (insideOf && deviceId === insideOf) throw new Error('an enclosure is not placed on its own inside page')
        if (!had.has(deviceId) && device.parent_id && device.parent_id !== insideOf) {
          throw new Error(`${device.name} is inside an enclosure: place it on that enclosure's inside page`)
        }
        return { deviceId, x: finite(item.x, 'x'), y: finite(item.y, 'y'), ...(item.handPlaced === true ? { handPlaced: true } : {}) }
      })
    }
    if (fields.backbone_boxes !== undefined) {
      if (!Array.isArray(fields.backbone_boxes)) throw new Error('backboneBoxes must be a list')
      const seen = new Set()
      out.backbone_boxes = fields.backbone_boxes.map((item) => {
        const backboneId = item && item.backboneId
        if (!backboneId || !this.db.prepare('SELECT 1 FROM backbones WHERE id = ?').get(backboneId)) throw new Error(`backbone not found: ${backboneId}`)
        if (seen.has(backboneId)) throw new Error(`backbone listed twice: ${backboneId}`)
        seen.add(backboneId)
        return { backboneId, x: finite(item.x, 'x'), y: finite(item.y, 'y'), ...(item.handPlaced === true ? { handPlaced: true } : {}) }
      })
    }
    if (fields.wires !== undefined) {
      if (!Array.isArray(fields.wires)) throw new Error('wires must be a list')
      const seen = new Set()
      out.wires = []
      for (const item of fields.wires) {
        const wireRunId = item && item.wireRunId
        if (!wireRunId || !this.db.prepare('SELECT 1 FROM wire_runs WHERE id = ?').get(wireRunId)) {
          throw new Error(`wire run not found: ${wireRunId}`)
        }
        if (seen.has(wireRunId)) throw new Error(`wire run listed twice: ${wireRunId}`)
        seen.add(wireRunId)
        if (item.points !== undefined && item.points !== null && !Array.isArray(item.points)) {
          throw new Error('points must be a list')
        }
        const points = (item.points || []).map((p) => ({ x: finite(p && p.x, 'x'), y: finite(p && p.y, 'y') }))
        if (points.length > 0) out.wires.push({ wireRunId, points })
      }
    }
    if (fields.stubs !== undefined) {
      if (!Array.isArray(fields.stubs)) throw new Error('stubs must be a list')
      const seen = new Set()
      out.stubs = fields.stubs.map((item) => {
        const wireRunId = item && item.wireRunId
        if (!wireRunId || !this.db.prepare('SELECT 1 FROM wire_runs WHERE id = ?').get(wireRunId)) {
          throw new Error(`wire run not found: ${wireRunId}`)
        }
        if (seen.has(wireRunId)) throw new Error(`stub listed twice: ${wireRunId}`)
        seen.add(wireRunId)
        return { wireRunId, x: finite(item.x, 'x'), y: finite(item.y, 'y') }
      })
    }
    if (fields.zone_shapes !== undefined) {
      if (!Array.isArray(fields.zone_shapes)) throw new Error('zone shapes must be a list')
      const seen = new Set()
      out.zone_shapes = fields.zone_shapes.map((item) => {
        const zoneId = item && item.zoneId
        if (!zoneId || !this.db.prepare('SELECT 1 FROM zones WHERE id = ?').get(zoneId)) {
          throw new Error(`zone not found: ${zoneId}`)
        }
        if (seen.has(zoneId)) throw new Error(`zone shape listed twice: ${zoneId}`)
        seen.add(zoneId)
        const kind = item.kind
        if (!ZONE_SHAPE_KINDS.includes(kind)) throw new Error(`zone shape kind must be one of: ${ZONE_SHAPE_KINDS.join(', ')}`)
        if (kind === 'polygon') {
          if (!Array.isArray(item.points) || item.points.length < 3) throw new Error('a polygon needs at least three corners')
          const points = item.points.map((p) => ({ x: finite(p && p.x, 'x'), y: finite(p && p.y, 'y') }))
          const xs = points.map((p) => p.x)
          const ys = points.map((p) => p.y)
          const x = Math.min(...xs)
          const y = Math.min(...ys)
          return { zoneId, kind, x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y, points }
        }
        const width = finite(item.width, 'width')
        const height = finite(item.height, 'height')
        if (width <= 0 || height <= 0) throw new Error('a zone shape needs a width and a height above zero')
        return { zoneId, kind, x: finite(item.x, 'x'), y: finite(item.y, 'y'), width, height }
      })
    }
    return out
  }

  _writeSchematicLists (id, lists) {
    if (lists.devices) {
      this.db.prepare('DELETE FROM schematic_devices WHERE schematic_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO schematic_devices (id, schematic_id, position, device_id, x, y, hand_placed) VALUES (?, ?, ?, ?, ?, ?, ?)')
      lists.devices.forEach((d, i) => insert.run(crypto.randomUUID(), id, i, d.deviceId, d.x, d.y, d.handPlaced ? 1 : 0))
    }
    if (lists.backbone_boxes) {
      this.db.prepare('DELETE FROM schematic_backbones WHERE schematic_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO schematic_backbones (id, schematic_id, position, backbone_id, x, y, hand_placed) VALUES (?, ?, ?, ?, ?, ?, ?)')
      lists.backbone_boxes.forEach((b, i) => insert.run(crypto.randomUUID(), id, i, b.backboneId, b.x, b.y, b.handPlaced ? 1 : 0))
    }
    if (lists.wires) {
      this.db.prepare('DELETE FROM schematic_wires WHERE schematic_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO schematic_wires (id, schematic_id, position, wire_run_id, points) VALUES (?, ?, ?, ?, ?)')
      lists.wires.forEach((w, i) => insert.run(crypto.randomUUID(), id, i, w.wireRunId, JSON.stringify(w.points)))
    }
    if (lists.stubs) {
      this.db.prepare('DELETE FROM schematic_stubs WHERE schematic_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO schematic_stubs (id, schematic_id, position, wire_run_id, x, y) VALUES (?, ?, ?, ?, ?, ?)')
      lists.stubs.forEach((st, i) => insert.run(crypto.randomUUID(), id, i, st.wireRunId, st.x, st.y))
    }
    if (lists.zone_shapes) {
      this.db.prepare('DELETE FROM schematic_zones WHERE schematic_id = ?').run(id)
      const insert = this.db.prepare(
        'INSERT INTO schematic_zones (id, schematic_id, position, zone_id, kind, x, y, width, height, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      lists.zone_shapes.forEach((z, i) => insert.run(crypto.randomUUID(), id, i, z.zoneId, z.kind, z.x, z.y, z.width, z.height,
        z.kind === 'polygon' ? JSON.stringify(z.points) : null))
    }
  }

  _updateSchematic (id, patch, existing) {
    const fields = { ...patch }
    if ('name' in fields) fields.name = this._checkSchematicName(fields.name)
    Object.assign(fields, this._checkEnclosureId(fields, existing))
    const lists = this._checkSchematicLists(fields, existing)
    const cols = TABLES.schematic.columns.filter((c) => c !== 'id' && c in fields)
    const idsOf = (list, key) => (list || []).map((i) => i[key]).sort()
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const layoutChanged =
      (lists.devices && !same(lists.devices, existing.devices)) ||
      (lists.wires && !same(lists.wires, existing.wires)) ||
      (lists.stubs && !same(lists.stubs, existing.stubs)) ||
      (lists.zone_shapes && !same(lists.zone_shapes, existing.zone_shapes)) ||
      (lists.backbone_boxes && !same(lists.backbone_boxes, existing.backbone_boxes))
    const diff = {}
    this.db.transaction(() => {
      if (cols.length) {
        this.db.prepare(`UPDATE schematics SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`)
          .run({ ...fields, id })
      }
      if (layoutChanged) this._writeSchematicLists(id, lists)
    })()
    const updated = this.get('schematic', id)
    for (const c of cols) {
      if (existing[c] !== updated[c]) diff[c] = { before: existing[c], after: updated[c] }
    }
    if (lists.devices) {
      const before = idsOf(existing.devices, 'deviceId')
      const after = idsOf(updated.devices, 'deviceId')
      if (!same(before, after)) diff.devices = { before, after }
    }
    if (Object.keys(diff).length > 0) {
      const summary = changeSummary(existing, updated)
      this._logChange('schematic', id, summary, diff)
    }
    return updated
  }

  // Cables list their conductors and devices their terminals. Both live in
  // child tables but are written and logged as part of their parent.
  _childrenOf (kind) {
    return CHILDREN[kind] || null
  }

  _withChildren (kind, rows) {
    if (kind === 'schematic') return this._withSchematicLists(rows)
    const children = this._childrenOf(kind)
    if (!children || rows.length === 0) return rows
    const all = rows.length === 1
      ? this.db.prepare(`SELECT * FROM ${children.table} WHERE ${children.parent} = ? ORDER BY position`).all(rows[0].id)
      : this.db.prepare(`SELECT * FROM ${children.table} ORDER BY ${children.parent}, position`).all()
    const byParent = new Map()
    for (const r of all) {
      if (!byParent.has(r[children.parent])) byParent.set(r[children.parent], [])
      byParent.get(r[children.parent]).push(children.fromRow(r))
    }
    return rows.map((row) => ({ ...row, [children.field]: byParent.get(row.id) || [] }))
  }

  _writeChildren (children, parentId, list) {
    this.db.prepare(`DELETE FROM ${children.table} WHERE ${children.parent} = ?`).run(parentId)
    const insert = this.db.prepare(
      `INSERT INTO ${children.table} (id, ${children.parent}, position, ${children.columns.join(', ')}) ` +
      `VALUES (?, ?, ?, ${children.columns.map(() => '?').join(', ')})`
    )
    list.forEach((item, index) => {
      insert.run(crypto.randomUUID(), parentId, index, ...children.columns.map((c) => item[children.toKey(c)] ?? null))
    })
  }

  // Validates and normalises the conductors of a cable or the terminals of a
  // device. Returns null when the field was not given at all.
  _checkChildren (kind, children, value, owner) {
    if (value === undefined) return null
    if (!Array.isArray(value)) throw new Error(`${children.field} must be a list`)
    const list = value.map((item) => children.check(item || {}, this, owner))
    if (kind === 'backbone') this._checkTapsUnique(list, owner)
    if (kind === 'wireRun' && mixesAcAndDc(list)) throw new Error('A cable cannot carry both AC and DC')
    return list
  }

  // A device and port sit on one backbone once: not twice on this one, and
  // not on another live backbone either.
  _checkTapsUnique (list, owner) {
    const seen = new Set()
    for (const t of list) {
      const key = `${t.deviceId}\u0000${t.port || ''}`
      if (seen.has(key)) throw new Error(`device ${t.deviceId}${t.port ? ` port ${t.port}` : ''} is already a tap on this backbone`)
      seen.add(key)
      const other = this.db.prepare(
        `SELECT b.name FROM backbone_taps t JOIN backbones b ON b.id = t.backbone_id
          WHERE t.device_id = ? AND COALESCE(t.port, '') = ? AND b.id != ? AND b.status != 'removed'`
      ).get(t.deviceId, t.port || '', owner && owner.id || '')
      if (other) throw new Error(`device ${t.deviceId}${t.port ? ` port ${t.port}` : ''} is already a tap on the backbone ${other.name}`)
    }
  }

  // A backbone needs a name; its class is micro, mini or maxi; length and
  // supply rating are numbers of 0 or more; the terminator flags are stored
  // as 0 and 1.
  _checkBackbone (kind, fields, creating) {
    if (kind !== 'backbone') return fields
    let out = fields
    if (creating || 'name' in fields) {
      const name = typeof fields.name === 'string' ? fields.name.trim() : ''
      if (!name) throw new Error('a backbone needs a name')
      out = { ...out, name }
    }
    if ('cable_class' in out) {
      if (out.cable_class === '' || out.cable_class === undefined) out = { ...out, cable_class: null }
      else if (out.cable_class !== null && !BACKBONE_CLASSES.includes(out.cable_class)) {
        throw new Error(`cable class must be one of: ${BACKBONE_CLASSES.join(', ')}`)
      }
    }
    for (const key of ['length', 'supply_rating_a']) {
      if (!(key in out)) continue
      const v = out[key]
      if (v === null || v === undefined || v === '') { out = { ...out, [key]: null }; continue }
      const n = typeof v === 'string' ? Number(v) : v
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Error(`${key} must be a number of 0 or more`)
      out = { ...out, [key]: n }
    }
    if ('length_unit' in out && typeof out.length_unit === 'string') out = { ...out, length_unit: out.length_unit.trim() || null }
    for (const key of ['terminator_a', 'terminator_b']) {
      if (key in out) out = { ...out, [key]: out[key] === true || out[key] === 1 ? 1 : 0 }
    }
    return out
  }

  // A device's LEN is a number of 0 or more, or empty.
  _checkLen (fields) {
    if (!('len' in fields)) return fields
    const v = fields.len
    if (v === null || v === undefined || v === '') return { ...fields, len: null }
    const n = typeof v === 'string' ? Number(v) : v
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Error('len must be a number of 0 or more')
    return { ...fields, len: n }
  }

  // A gauge is a real number. Zero and below only exist in AWG, where 0 to -3
  // stand for 1/0 to 4/0, so a size of 0 or less needs the AWG unit and a
  // whole number from 0 to -3. `existing` supplies the unit a patch leaves
  // alone, and the gauge a patch of the unit alone leaves in place.
  _checkGauge (fields, existing) {
    if (!('gauge' in fields) && !('gauge_unit' in fields)) return fields
    let out = fields
    if ('gauge' in out) {
      const v = out.gauge
      if (v === null || v === undefined || v === '') out = { ...out, gauge: null }
      else {
        const n = typeof v === 'string' ? Number(v) : v
        if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('gauge must be a number')
        out = { ...out, gauge: n }
      }
    }
    const merged = { ...(existing || {}), ...out }
    const gauge = merged.gauge
    if (gauge !== null && gauge !== undefined && gauge <= 0) {
      const unit = String(merged.gauge_unit || '').trim().toLowerCase()
      if (unit !== 'awg') throw new Error('a gauge of 0 or less (1/0 to 4/0) only exists in AWG')
      if (!Number.isInteger(gauge) || gauge < -3) throw new Error('an AWG gauge of 0 or less must be 0, -1, -2 or -3 (1/0 to 4/0)')
    }
    return out
  }

  // How many parallel runs a cable has: a whole number from 1 to 99, or
  // nothing, which counts as 1.
  _checkQuantity (fields) {
    if (!('quantity' in fields)) return fields
    const v = fields.quantity
    if (v === null || v === undefined || v === '') return { ...fields, quantity: null }
    const n = typeof v === 'string' ? Number(v) : v
    if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error('quantity must be a whole number from 1 to 99')
    return { ...fields, quantity: n }
  }

  _checkWireRunEnds (fields) {
    for (const key of ['from_device_id', 'to_device_id']) {
      const id = fields[key]
      if (id !== null && id !== undefined && id !== '' && !this.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id)) {
        throw new Error(`device not found: ${id}`)
      }
    }
  }

  // Circuit records follow the cables (plan 0014): after any change to a
  // device or cable they are brought in step. Implemented in syncCircuits.
  _afterWrite (kind) {
    if (kind === 'device' || kind === 'wireRun') this.syncCircuits()
  }

  // What the cables and devices imply right now (src/circuits.js).
  deriveAll ({ coldTemperatureC } = {}) {
    const devices = this.list('device').map((d) => ({
      id: d.id,
      name: d.name,
      type: d.type,
      role: d.role,
      status: d.status,
      ratedPowerW: d.rated_power_w,
      vocV: d.voc_v,
      iscA: d.isc_a,
      vmpV: d.vmp_v,
      impA: d.imp_a,
      vocTempCoeff: d.voc_temp_coeff,
      pvMaxV: d.pv_max_v,
      pvMaxA: d.pv_max_a,
      pvMaxW: d.pv_max_w,
      tripRatingA: d.trip_rating_a,
      nominalVoltage: d.nominal_voltage,
      terminals: d.terminals,
      chemistry: d.chemistry,
      purpose: d.purpose,
      bankName: d.bank_name,
      capacityAh: d.capacity_ah,
      usableFraction: d.usable_fraction,
      monitorDeviceId: d.monitor_device_id
    }))
    const cables = this.list('wireRun').map((w) => ({
      id: w.id,
      fromDeviceId: w.from_device_id,
      toDeviceId: w.to_device_id,
      status: w.status,
      link: w.link,
      length: w.length,
      lengthUnit: w.length_unit,
      conductors: w.conductors
    }))
    const arrays = deriveArrays({ devices, cables, coldTemperatureC })
    // Plan 0048: the circuit an array feeds takes the array's voltage at maximum
    // power, in place of a nominal voltage typed on one panel as a workaround.
    const arrayVmp = new Map()
    for (const a of arrays) if (a.vmp !== null) for (const id of a.panelIds) arrayVmp.set(id, a.vmp)
    const derived = deriveCircuits({
      devices: devices.map((d) => (arrayVmp.has(d.id) ? { ...d, nominalVoltage: arrayVmp.get(d.id) } : d)),
      cables
    })
    // Plan 0037: a powered bus loads the circuit its power feed joins.
    const { backbones, busDevices } = this.busInputs()
    const circuits = backbones.length > 0 ? attachBusLoads(derived.circuits, backbones, busDevices) : derived.circuits
    return { ...derived, circuits, banks: deriveBanks({ devices, cables, circuits }), arrays }
  }

  // Backbones and the device fields the bus code reads, in the shape of the
  // resources (src/buses.js).
  busInputs () {
    const backbones = this.list('backbone').map((b) => ({
      id: b.id,
      name: b.name,
      cableClass: b.cable_class,
      length: b.length,
      lengthUnit: b.length_unit,
      terminatorA: Boolean(b.terminator_a),
      terminatorB: Boolean(b.terminator_b),
      supplyRatingA: b.supply_rating_a,
      status: b.status,
      taps: b.taps
    }))
    const busDevices = backbones.length === 0 ? [] : this.list('device').map((d) => ({
      id: d.id, name: d.name, status: d.status, len: d.len, ratedPowerW: d.rated_power_w
    }))
    return { backbones, busDevices }
  }

  // Which consumers can be switched remotely and which meters measure them
  // (src/switchability.js), from the devices, cables and circuit records now.
  deriveSwitching () {
    const devices = this.list('device').map((d) => ({
      id: d.id,
      name: d.name,
      name: d.name,
      role: d.role,
      status: d.status,
      tripRatingA: d.trip_rating_a,
      nominalVoltage: d.nominal_voltage,
      terminals: d.terminals,
      switchPath: d.switch_path,
      confirmSwitching: Boolean(d.confirm_switching),
      neverRemote: Boolean(d.never_remote),
      // A shunt's own SignalK path is where its readings come from, unless a
      // separate meter path is set.
      meterPath: d.meter_path || (/^\s*shunt\s*$/i.test(d.type || '') ? d.signalk_path : null) || null,
      meterUnit: d.meter_unit,
      monitorDeviceId: d.monitor_device_id,
      voltagePath: d.voltage_path,
      currentPath: d.current_path,
      socPath: d.soc_path,
      timeRemainingPath: d.time_remaining_path
    }))
    const cables = this.list('wireRun').map((w) => ({
      id: w.id,
      fromDeviceId: w.from_device_id,
      toDeviceId: w.to_device_id,
      status: w.status,
      conductors: w.conductors
    }))
    const circuits = this.list('circuit').map((c) => ({
      id: c.id, key: c.key, status: c.status, voltage: c.voltage, meterPath: c.meter_path, meterUnit: c.meter_unit
    }))
    return deriveSwitchability({ devices, cables, circuits })
  }

  // An action worth keeping a trace of that is not a change to the record
  // (a switch command sent), written to the record's change log.
  logAction (kind, id, summary, diff) {
    this._logChange(kind, id, summary, diff)
  }

  // Brings the circuit records in step with the derived circuits. Records
  // are never created or deleted by hand: a new derived circuit gets one, a
  // circuit whose key changed (a fuse added or taken out) keeps its record,
  // name and notes, and a circuit that disappears is marked removed and
  // comes back to life if it reappears. Each change is logged.
  syncCircuits () {
    const derived = this.deriveAll()
    const deviceName = new Map(this.list('device').map((d) => [d.id, d.name]))
    const records = this.list('circuit')
    const byKey = new Map(records.filter((r) => r.key).map((r) => [r.key, r]))
    const derivedKeys = new Set(derived.circuits.map((c) => c.key))
    const spare = records
      .filter((r) => r.status !== REMOVED_STATUS && !derivedKeys.has(r.key))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
    const claimed = new Set()

    this.db.transaction(() => {
      for (const circuit of derived.circuits) {
        const cableIds = JSON.stringify(circuit.cableIds)
        let record = byKey.get(circuit.key)
        if (record) {
          const patch = {}
          if (record.status === REMOVED_STATUS) patch.status = 'active'
          if (record.cable_ids !== cableIds) patch.cable_ids = cableIds
          if (Object.keys(patch).length) this.update('circuit', record.id, patch)
          continue
        }
        // Same cables under a new key: carry the record over.
        const wanted = new Set(circuit.cableIds)
        let best = null
        let bestOverlap = 0
        for (const candidate of spare) {
          if (claimed.has(candidate.id)) continue
          const overlap = JSON.parse(candidate.cable_ids || '[]').filter((id) => wanted.has(id)).length
          if (overlap > bestOverlap) { best = candidate; bestOverlap = overlap }
        }
        if (best) {
          claimed.add(best.id)
          this.update('circuit', best.id, { key: circuit.key, cable_ids: cableIds })
          continue
        }
        const name = circuit.protectorId
          ? deviceName.get(circuit.protectorId)
          : `Unprotected: ${circuit.endDeviceIds.map((id) => deviceName.get(id)).filter(Boolean).join(', ') || circuit.cableIds[0]}`
        this.create('circuit', { name, key: circuit.key, cable_ids: cableIds })
      }
      for (const record of spare) {
        if (!claimed.has(record.id)) this.update('circuit', record.id, { status: REMOVED_STATUS })
      }
    })()
  }

  update (kind, id, patch) {
    const existing = this.get(kind, id)
    if (!existing) return null

    if (kind === 'schematic') return this._updateSchematic(id, patch, existing)
    // Plan 0024: removing an enclosure removes what it holds, and putting it
    // back puts that back.
    if (kind === 'device' && existing.role === 'enclosure' && !this._cascading) {
      if (patch.status === REMOVED_STATUS && existing.status !== REMOVED_STATUS) return this._removeEnclosure(id, patch, existing)
      if (patch.status === 'active' && existing.status === REMOVED_STATUS) return this._restoreEnclosure(id, patch, existing)
    }
    if (kind === 'zone' && 'name' in patch) patch = { ...patch, name: this._checkZoneName(patch.name, id) }
    else if (ZONED_KINDS.includes(kind)) patch = this._resolveZone(this._checkConduit(kind, patch, false))
    if (kind === 'device') patch = this._checkLen(this._checkSolar(this._checkRatings(this._checkBattery(id, this._checkSwitching(this._checkColors(this._checkIcon(id, this._checkParent(id, this._checkRole(patch), existing))), false)))))
    else if (kind === 'circuit') patch = this._checkSwitching(patch, false)

    if (kind === 'backbone') {
      patch = this._checkBackbone(kind, patch, false)
      // Undo must not bring back a tap that another backbone took meanwhile.
      if (patch.status === 'active' && existing.status === REMOVED_STATUS && patch.taps === undefined) {
        this._checkTapsUnique(existing.taps.map((t) => CHILDREN.backbone.normalize(t)), existing)
      }
    }
    if (kind === 'wireRun') {
      this._checkWireRunEnds(patch)
      patch = this._checkQuantity(this._checkGauge(this._checkProtocol(this._checkLink(patch, existing)), existing))
    }

    const { table, columns } = TABLES[kind]
    const children = this._childrenOf(kind)
    const list = children ? this._checkChildren(kind, children, patch[children.field], { ...existing, ...patch }) : null
    const cols = columns.filter((c) => c !== 'id' && c in patch)
    const childrenChanged = list !== null &&
      JSON.stringify(list) !== JSON.stringify(existing[children.field].map((i) => children.normalize(i)))
    if (cols.length === 0 && !childrenChanged) return existing

    this.db.transaction(() => {
      if (cols.length > 0) {
        const assignments = cols.map((c) => `${c} = @${c}`).join(', ')
        this.db
          .prepare(`UPDATE ${table} SET ${assignments} WHERE id = @id`)
          .run({ ...patch, id })
      }
      if (childrenChanged) this._writeChildren(children, id, list)
    })()

    const updated = this.get(kind, id)
    if (kind === 'zone' && existing.name !== updated.name) this._syncZoneName(id, updated.name)
    const diff = {}
    for (const c of cols) {
      if (existing[c] !== updated[c]) diff[c] = { before: existing[c], after: updated[c] }
    }
    if (childrenChanged) diff[children.field] = { before: existing[children.field], after: updated[children.field] }
    if (Object.keys(diff).length > 0) {
      const summary = changeSummary(existing, updated)
      this._logChange(kind, id, summary, diff)
    }
    this._afterWrite(kind)
    return updated
  }

  // Removes an enclosure with every device inside it (nested too), the live
  // cables that end on those devices and the inside pages, as one action. The
  // list goes into the enclosure's change log so the undo restores exactly
  // that and nothing the user had removed before.
  _removeEnclosure (id, patch, existing) {
    const devices = this._enclosureDevices()
    const contents = contentsOf(devices, id)
    const cables = cablesTouching(this.list('wireRun').map((w) => ({
      id: w.id, fromDeviceId: w.from_device_id, toDeviceId: w.to_device_id, status: w.status, conductors: w.conductors
    })), contents)
    const enclosures = new Set([id, ...contents.filter((c) => devices.find((d) => d.id === c).role === 'enclosure')])
    const pages = this.list('schematic').filter((s) => s.status !== REMOVED_STATUS && enclosures.has(s.enclosure_id)).map((s) => s.id)
    this._cascading = true
    try {
      return this.db.transaction(() => {
        for (const cid of contents) this.update('device', cid, { status: REMOVED_STATUS })
        for (const cid of cables) this.update('wireRun', cid, { status: REMOVED_STATUS })
        for (const pid of pages) this.update('schematic', pid, { status: REMOVED_STATUS })
        const updated = this.update('device', id, patch)
        this._logChange('device', id, REMOVED_WITH_CONTENTS, { devices: contents, cables, schematics: pages })
        return updated
      })()
    } finally { this._cascading = false }
  }

  // Undo of the above: the enclosure and what its latest removal took with it.
  _restoreEnclosure (id, patch, existing) {
    const entry = this.db.prepare(
      "SELECT diff_json FROM change_log WHERE record_type = 'device' AND record_id = ? AND summary = ? ORDER BY rowid DESC LIMIT 1"
    ).get(id, REMOVED_WITH_CONTENTS)
    const took = entry && entry.diff_json ? JSON.parse(entry.diff_json) : { devices: [], cables: [], schematics: [] }
    this._cascading = true
    try {
      return this.db.transaction(() => {
        const updated = this.update('device', id, patch)
        const back = (kind, ids) => {
          for (const rid of ids || []) {
            const row = this.get(kind, rid)
            if (row && row.status === REMOVED_STATUS) this.update(kind, rid, { status: 'active' })
          }
        }
        back('device', took.devices)
        back('wireRun', took.cables)
        back('schematic', took.schematics)
        return updated
      })()
    } finally { this._cascading = false }
  }

  // A conduit needs a name; its kind is free text, trimmed.
  _checkConduit (kind, fields, creating) {
    if (kind !== 'conduit') return fields
    let out = fields
    if (creating || 'name' in fields) {
      const name = typeof fields.name === 'string' ? fields.name.trim() : ''
      if (!name) throw new Error('a conduit needs a name')
      out = { ...out, name }
    }
    if ('kind' in out && typeof out.kind === 'string') {
      out = { ...out, kind: out.kind.trim() || null }
    }
    return out
  }

  // Cable assignments (plan 0015). A cable, which is a wire run, lists the
  // conduits it passes through in order; `position` is that order, counted
  // from 0 per cable. Assignments are not records of their own: a change is
  // logged on the conduit (assigned, unassigned) or on the wire run (the
  // whole list replaced).
  conduitsOfCable (wireRunId) {
    return this.db
      .prepare('SELECT conduit_id FROM wire_run_conduits WHERE wire_run_id = ? ORDER BY position')
      .all(wireRunId).map((r) => r.conduit_id)
  }

  cablesOfConduit (conduitId) {
    return this.db
      .prepare('SELECT wire_run_id FROM wire_run_conduits WHERE conduit_id = ? ORDER BY rowid')
      .all(conduitId).map((r) => r.wire_run_id)
  }

  // Every assignment at once, for listing: { conduitId: [wireRunId], ... }
  // and { wireRunId: [conduitId], ... }.
  conduitAssignmentMaps () {
    const byConduit = {}
    const byCable = {}
    const rows = this.db
      .prepare('SELECT wire_run_id, conduit_id FROM wire_run_conduits ORDER BY position, rowid')
      .all()
    for (const r of rows) {
      (byCable[r.wire_run_id] = byCable[r.wire_run_id] || []).push(r.conduit_id)
    }
    const byRowid = this.db.prepare('SELECT wire_run_id, conduit_id FROM wire_run_conduits ORDER BY rowid').all()
    for (const r of byRowid) {
      (byConduit[r.conduit_id] = byConduit[r.conduit_id] || []).push(r.wire_run_id)
    }
    return { byConduit, byCable }
  }

  _requireAssignable (conduitId, wireRunId) {
    if (!this.get('conduit', conduitId)) throw new Error(`conduit not found: ${conduitId}`)
    if (!this.get('wireRun', wireRunId)) throw new Error(`wire run not found: ${wireRunId}`)
  }

  // Adds the cable to the end of its own conduit list. Already assigned is
  // a no-op (nothing logged).
  assignCable (conduitId, wireRunId) {
    this._requireAssignable(conduitId, wireRunId)
    const current = this.conduitsOfCable(wireRunId)
    if (current.includes(conduitId)) return current
    this.db
      .prepare('INSERT INTO wire_run_conduits (wire_run_id, conduit_id, position) VALUES (?, ?, ?)')
      .run(wireRunId, conduitId, current.length)
    this._logChange('conduit', conduitId, 'cable assigned', { wireRunId })
    return this.conduitsOfCable(wireRunId)
  }

  // Takes the cable out of the conduit; its other conduits keep their order.
  unassignCable (conduitId, wireRunId) {
    this._requireAssignable(conduitId, wireRunId)
    const current = this.conduitsOfCable(wireRunId)
    if (!current.includes(conduitId)) return current
    const apply = this.db.transaction(() => {
      this.db
        .prepare('DELETE FROM wire_run_conduits WHERE wire_run_id = ? AND conduit_id = ?')
        .run(wireRunId, conduitId)
      this._writeCableOrder(wireRunId, current.filter((c) => c !== conduitId))
    })
    apply()
    this._logChange('conduit', conduitId, 'cable unassigned', { wireRunId })
    return this.conduitsOfCable(wireRunId)
  }

  // Replaces the whole ordered conduit list of a cable (this is also how
  // conduits are reordered). One change-log entry on the wire run.
  setCableConduits (wireRunId, conduitIds) {
    if (!this.get('wireRun', wireRunId)) throw new Error(`wire run not found: ${wireRunId}`)
    const next = []
    for (const id of conduitIds || []) {
      if (!this.get('conduit', id)) throw new Error(`conduit not found: ${id}`)
      if (!next.includes(id)) next.push(id)
    }
    const before = this.conduitsOfCable(wireRunId)
    if (before.length === next.length && before.every((c, i) => c === next[i])) return before
    const apply = this.db.transaction(() => {
      this.db.prepare('DELETE FROM wire_run_conduits WHERE wire_run_id = ?').run(wireRunId)
      this._writeCableOrder(wireRunId, next)
    })
    apply()
    this._logChange('wireRun', wireRunId, 'conduits changed', { conduits: { before, after: next } })
    return next
  }

  _writeCableOrder (wireRunId, conduitIds) {
    const upsert = this.db.prepare(
      `INSERT INTO wire_run_conduits (wire_run_id, conduit_id, position) VALUES (?, ?, ?)
       ON CONFLICT (wire_run_id, conduit_id) DO UPDATE SET position = excluded.position`
    )
    conduitIds.forEach((id, i) => upsert.run(wireRunId, id, i))
  }

  // Plan 0021 ratings: the AC and DC rated current and voltage printed on a
  // switch, breaker or fuse. Optional, positive numbers, an empty value clears
  // them. They are documentation only and never change how circuits derive.
  _checkRatings (fields) {
    let out = fields
    for (const key of RATING_COLUMNS) {
      if (!(key in out)) continue
      const v = out[key]
      if (v === null || v === undefined || v === '') { out = { ...out, [key]: null }; continue }
      const n = typeof v === 'string' ? Number(v) : v
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) throw new Error(`${key} must be a positive number`)
      out = { ...out, [key]: n }
    }
    return out
  }

  // Plan 0020 battery fields. Lists and the date are checked, numbers must be
  // real numbers in range, text is trimmed, and a monitor must be another
  // existing device. An empty value clears a field.
  _checkBattery (id, fields) {
    let out = fields
    const empty = (v) => v === null || v === undefined || v === ''
    const oneOf = (key, list) => {
      if (!(key in out)) return
      if (empty(out[key])) { out = { ...out, [key]: null }; return }
      if (!list.includes(out[key])) throw new Error(`${key} must be one of: ${list.join(', ')}`)
    }
    oneOf('chemistry', CHEMISTRIES)
    oneOf('purpose', PURPOSES)
    const number = (key, ok, message) => {
      if (!(key in out)) return
      if (empty(out[key])) { out = { ...out, [key]: null }; return }
      const n = typeof out[key] === 'string' ? Number(out[key]) : out[key]
      if (typeof n !== 'number' || !Number.isFinite(n) || !ok(n)) throw new Error(message)
      out = { ...out, [key]: n }
    }
    number('capacity_ah', (n) => n > 0, 'capacity_ah must be a positive number')
    number('usable_fraction', (n) => n >= 0 && n <= 1, 'usable_fraction must be a number from 0 to 1')
    for (const key of ['bank_name', 'make_model', 'voltage_path', 'current_path', 'soc_path', 'time_remaining_path']) {
      if (key in out) out = { ...out, [key]: textOrNull(out[key]) }
    }
    if ('installed_on' in out) {
      const v = textOrNull(out.installed_on)
      if (v !== null) {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null
        if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
          throw new Error('installed_on must be a date like 2026-03-14')
        }
      }
      out = { ...out, installed_on: v }
    }
    if ('monitor_device_id' in out) {
      const v = textOrNull(out.monitor_device_id)
      if (v !== null) {
        if (v === id) throw new Error('A battery cannot be its own monitor')
        if (!this.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(v)) throw new Error(`device not found: ${v}`)
      }
      out = { ...out, monitor_device_id: v }
    }
    return out
  }

  // Plan 0048 solar fields: panel figures and PV controller limits are positive
  // numbers (the Voc temperature coefficient is a negative percent per degree C
  // down to -1.5, zero allowed), paths are dotted SignalK names. An empty value
  // clears a field.
  _checkSolar (fields) {
    let out = fields
    const empty = (v) => v === null || v === undefined || v === ''
    for (const key of ['voc_v', 'isc_a', 'vmp_v', 'imp_a', 'pv_max_v', 'pv_max_a', 'pv_max_w', 'voc_temp_coeff']) {
      if (!(key in out)) continue
      if (empty(out[key])) { out = { ...out, [key]: null }; continue }
      const n = typeof out[key] === 'string' ? Number(out[key]) : out[key]
      const coeff = key === 'voc_temp_coeff'
      const ok = typeof n === 'number' && Number.isFinite(n) && (coeff ? n <= 0 && n >= -1.5 : n > 0)
      if (!ok) throw new Error(coeff ? 'voc_temp_coeff must be a number from -1.5 to 0 (percent per degree C)' : `${key} must be a positive number`)
      out = { ...out, [key]: n }
    }
    for (const key of ['pv_voltage_path', 'pv_power_path']) {
      if (!(key in out)) continue
      const v = textOrNull(out[key])
      if (v !== null && !/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(v)) throw new Error(`${key} must be a dotted SignalK path`)
      out = { ...out, [key]: v }
    }
    return out
  }

  // The optional protocol label of a cable (plan 0037): one of CABLE_PROTOCOLS or null.
  _checkProtocol (fields) {
    if (!('protocol' in fields)) return fields
    const v = fields.protocol === '' || fields.protocol === undefined ? null : fields.protocol
    if (v !== null && !CABLE_PROTOCOLS.includes(v)) throw new Error(`protocol must be one of: ${CABLE_PROTOCOLS.join(', ')}`)
    return { ...fields, protocol: v }
  }

  // A link type only applies to a cable between two storage devices or two solar panels. `existing`
  // supplies the ends a patch leaves alone.
  _checkLink (fields, existing) {
    let out = fields
    if ('link' in out) {
      const v = out.link === '' || out.link === undefined ? null : out.link
      if (v !== null && !LINKS.includes(v)) throw new Error(`link must be one of: ${LINKS.join(', ')}`)
      out = { ...out, link: v }
    }
    const merged = { ...(existing || {}), ...out }
    if (merged.link) {
      const role = (id) => {
        const r = id ? this.db.prepare('SELECT role FROM devices WHERE id = ?').get(id) : null
        return r ? r.role : null
      }
      const type = (id) => {
        const r = id ? this.db.prepare('SELECT type FROM devices WHERE id = ?').get(id) : null
        return r ? r.type : null
      }
      const batteries = role(merged.from_device_id) === 'storage' && role(merged.to_device_id) === 'storage'
      const panels = isSolarPanelType(type(merged.from_device_id)) && isSolarPanelType(type(merged.to_device_id))
      if (!batteries && !panels) {
        throw new Error('A link type only applies to a cable between two batteries or two solar panels')
      }
    }
    return out
  }

  // A device's icon must be one of its own JPEG, PNG or WebP attachments.
  _checkIcon (deviceId, fields) {
    if (!('icon_attachment_id' in fields)) return fields
    const id = fields.icon_attachment_id
    if (id === null || id === undefined || id === '') return { ...fields, icon_attachment_id: null }
    const attachment = this.getAttachment(id)
    if (!attachment || attachment.owner_type !== 'device' || attachment.owner_id !== deviceId ||
        !ICON_MIME_TYPES.includes(attachment.mime_type)) {
      throw new Error('icon must be a JPEG, PNG or WebP image attached to this device')
    }
    return fields
  }

  // Plan 0030: a device color is empty (the theme color), `#rrggbb` or `#rgb`
  // (expanded); it is stored lower case.
  _checkColors (fields) {
    let out = fields
    for (const key of ['schematic_box_color', 'schematic_icon_color']) {
      if (!(key in fields)) continue
      const v = fields[key]
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
        out = { ...out, [key]: null }
        continue
      }
      const m = typeof v === 'string' ? /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(v.trim()) : null
      if (!m) throw new Error(`${key === 'schematic_box_color' ? 'box color' : 'icon color'} must be a hex color like #1a2b3c, or empty for the theme color`)
      let hex = m[1].toLowerCase()
      if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
      out = { ...out, [key]: '#' + hex }
    }
    return out
  }

  // An absent role stays absent (the column default applies); a cleared one
  // goes back to the default; anything else must be a known role.
  _checkRole (fields) {
    if (!('role' in fields)) return fields
    if (fields.role === null || fields.role === '' || fields.role === undefined) {
      return { ...fields, role: 'consumer' }
    }
    if (!DEVICE_ROLES.includes(fields.role)) {
      throw new Error(`role must be one of: ${DEVICE_ROLES.join(', ')}`)
    }
    return fields
  }

  // Plan 0024: parent_id is the enclosure a device sits in. It must be a live
  // enclosure other than the device itself, with no loop through nested
  // enclosures. An enclosure that holds devices keeps its role.
  _checkParent (id, fields, existing) {
    let out = fields
    if ('parent_id' in out) {
      const parentId = textOrNull(out.parent_id)
      out = { ...out, parent_id: parentId }
      if (parentId) {
        const parent = this.db.prepare('SELECT id, role, status FROM devices WHERE id = ?').get(parentId)
        if (!parent) throw new Error(`device not found: ${parentId}`)
        if (parent.role !== 'enclosure') throw new Error('a device can only be put inside an enclosure')
        if (parent.status === REMOVED_STATUS && !(existing && existing.parent_id === parentId)) {
          throw new Error('a device cannot be put inside a removed enclosure')
        }
        if (parentId === id) throw new Error('a device cannot be inside itself')
        if (wouldCycle(this._enclosureDevices(), id, parentId)) throw new Error('an enclosure cannot be put inside something it holds')
      }
    }
    if (existing && 'role' in out && existing.role === 'enclosure' && out.role !== 'enclosure' &&
        childrenOf(this._enclosureDevices(), id).length > 0) {
      throw new Error('an enclosure that still holds devices cannot change its role')
    }
    return out
  }

  // The list the pure enclosure functions read.
  _enclosureDevices () {
    return this.db.prepare('SELECT id, name, role, status, parent_id FROM devices').all()
      .map((d) => ({ id: d.id, name: d.name, role: d.role, status: d.status, parentId: d.parent_id }))
  }

  // Plan 0024: enclosure_id marks a page as the inside of an enclosure. It is
  // set when the page is created, one page per enclosure, and never changed.
  _checkEnclosureId (fields, existing) {
    if (!('enclosure_id' in fields)) return fields
    const enclosureId = textOrNull(fields.enclosure_id)
    if (existing) {
      if ((existing.enclosure_id || null) !== enclosureId) throw new Error('the enclosure of a page cannot be changed')
      return { ...fields, enclosure_id: enclosureId }
    }
    if (enclosureId) {
      const device = this.db.prepare('SELECT role FROM devices WHERE id = ?').get(enclosureId)
      if (!device) throw new Error(`device not found: ${enclosureId}`)
      if (device.role !== 'enclosure') throw new Error('an inside page belongs to an enclosure')
      if (this.db.prepare('SELECT 1 FROM schematics WHERE enclosure_id = ?').get(enclosureId)) {
        throw new Error('this enclosure already has an inside page')
      }
    }
    return { ...fields, enclosure_id: enclosureId }
  }

  // The contents of an enclosure and the cables crossing its boundary.
  enclosureInfo (enclosureId) {
    const devices = this._enclosureDevices()
    const cables = this.list('wireRun').map((w) => ({
      id: w.id, fromDeviceId: w.from_device_id, toDeviceId: w.to_device_id, status: w.status, conductors: w.conductors
    }))
    return {
      contents: childrenOf(devices, enclosureId),
      allContents: contentsOf(devices, enclosureId),
      boundaryCables: boundaryCables(devices, cables, enclosureId)
    }
  }

  // Plan 0017 fields. Paths are trimmed text or null, the meter unit is A or
  // W, and the two safety flags are stored as 0/1 whatever the caller sends.
  // On creation, a device of a critical-looking type that says nothing about
  // confirm_switching starts with it on; an explicit value always wins and an
  // existing device is never flagged by a later type change.
  _checkSwitching (fields, creating) {
    let out = fields
    for (const key of ['switch_path', 'meter_path']) {
      if (key in out) out = { ...out, [key]: textOrNull(out[key]) }
    }
    if ('meter_unit' in out) {
      const unit = out.meter_unit === '' || out.meter_unit === undefined ? null : out.meter_unit
      if (unit !== null && !METER_UNITS.includes(unit)) throw new Error(`meter_unit must be one of: ${METER_UNITS.join(', ')}`)
      out = { ...out, meter_unit: unit }
    }
    if ('current' in out) {
      const c = out.current === '' || out.current === undefined ? null : out.current
      if (c !== null && !CURRENTS.includes(c)) throw new Error('current must be one of: ac, dc')
      out = { ...out, current: c }
    } else if (creating) {
      const c = typeCurrent(out.type)
      if (c) out = { ...out, current: c }
    }
    for (const key of ['confirm_switching', 'never_remote']) {
      if (key in out) out = { ...out, [key]: out[key] && out[key] !== '0' ? 1 : 0 }
    }
    if (creating && !('confirm_switching' in out)) {
      out = { ...out, confirm_switching: isCriticalType(out.type) ? 1 : 0 }
    }
    return out
  }

  // ---- Calibration runs (plan 0017). A run is a record of its own, written
  // often while it executes, so it is not part of the change log; accepting
  // or rejecting one is logged on the device it measures.
  createRun (fields) {
    if (!RUN_METHODS.includes(fields.method)) throw new Error(`method must be one of: ${RUN_METHODS.join(', ')}`)
    for (const key of ['device_id', 'switch_device_id']) {
      if (fields[key] && !this.db.prepare('SELECT 1 FROM devices WHERE id = ?').get(fields[key])) {
        throw new Error(`device not found: ${fields[key]}`)
      }
    }
    if (!fields.device_id) throw new Error('a run needs a device')
    const row = {
      status: 'running', review: 'pending', estimate: 0, started_at: new Date().toISOString(), ...fields,
      id: fields.id || crypto.randomUUID()
    }
    this._checkRunFields(row)
    this._insertRun(row)
    return this.getRun(row.id)
  }

  _checkRunFields (row) {
    if ('status' in row && !RUN_STATUSES.includes(row.status)) throw new Error(`status must be one of: ${RUN_STATUSES.join(', ')}`)
    if ('review' in row && !RUN_REVIEWS.includes(row.review)) throw new Error(`review must be one of: ${RUN_REVIEWS.join(', ')}`)
    if ('meter_unit' in row && row.meter_unit != null && !METER_UNITS.includes(row.meter_unit)) {
      throw new Error(`meter_unit must be one of: ${METER_UNITS.join(', ')}`)
    }
  }

  _insertRun (row) {
    const cols = ['id', ...RUN_COLUMNS.filter((c) => c in row)]
    const bound = Object.fromEntries(cols.map((c) => [c, this._runValue(c, row[c])]))
    this.db.prepare(`INSERT INTO calibration_runs (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`).run(bound)
  }

  _runValue (column, value) {
    if (value === undefined) return null
    if (RUN_JSON_COLUMNS.includes(column)) return value === null ? null : JSON.stringify(value)
    if (column === 'estimate') return value ? 1 : 0
    return value
  }

  getRun (id) {
    return runFromRow(this.db.prepare('SELECT * FROM calibration_runs WHERE id = ?').get(id))
  }

  listRuns ({ deviceId } = {}) {
    const rows = deviceId
      ? this.db.prepare('SELECT * FROM calibration_runs WHERE device_id = ? ORDER BY started_at DESC, rowid DESC').all(deviceId)
      : this.db.prepare('SELECT * FROM calibration_runs ORDER BY started_at DESC, rowid DESC').all()
    return rows.map(runFromRow)
  }

  updateRun (id, patch) {
    if (!this.getRun(id)) throw new Error(`run not found: ${id}`)
    this._checkRunFields(patch)
    const cols = RUN_COLUMNS.filter((c) => c in patch)
    if (cols.length === 0) return this.getRun(id)
    const bound = Object.fromEntries(cols.map((c) => [c, this._runValue(c, patch[c])]))
    this.db.prepare(`UPDATE calibration_runs SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`).run({ ...bound, id })
    return this.getRun(id)
  }

  // Accepting or rejecting a finished run. Accepted runs feed the load
  // check; the decision is logged on the device the result is about.
  reviewRun (id, review) {
    const run = this.getRun(id)
    if (!run) throw new Error(`run not found: ${id}`)
    if (!['accepted', 'rejected'].includes(review)) throw new Error('review must be accepted or rejected')
    if (run.status !== 'done') throw new Error('only a finished run can be accepted or rejected')
    this.db.prepare('UPDATE calibration_runs SET review = ? WHERE id = ?').run(review, id)
    this._logChange('device', run.device_id, `calibration ${review}`, {
      runId: id, method: run.method, avgW: run.avg_w, peakW: run.peak_w, dutyCycle: run.duty_cycle
    })
    return this.getRun(id)
  }

  // The accepted run that currently describes a device: its own, or a group
  // run on a switch that lists it among its consumers. Newest first.
  latestAcceptedRun (deviceId) {
    const rows = this.db
      .prepare("SELECT * FROM calibration_runs WHERE review = 'accepted' AND status = 'done' ORDER BY ended_at DESC, started_at DESC, rowid DESC")
      .all()
    const found = rows.map(runFromRow).find((r) => r.device_id === deviceId ||
      (Array.isArray(r.consumer_ids) && r.consumer_ids.includes(deviceId)))
    return found || null
  }

  // Every device's latest accepted run at once, for listing.
  latestAcceptedRuns () {
    const rows = this.db
      .prepare("SELECT * FROM calibration_runs WHERE review = 'accepted' AND status = 'done' ORDER BY ended_at DESC, started_at DESC, rowid DESC")
      .all().map(runFromRow)
    const byDevice = new Map()
    for (const r of rows) {
      for (const id of new Set([r.device_id, ...(r.consumer_ids || [])])) {
        if (!byDevice.has(id)) byDevice.set(id, r)
      }
    }
    return byDevice
  }

  // A run still marked running when the plugin starts was cut short by a
  // stop or a crash: it can not be resumed, so it is marked failed.
  abandonRunningRuns () {
    return this.db.prepare(
      "UPDATE calibration_runs SET status = 'failed', ended_at = ?, error = 'The plugin stopped while the run was in progress.' WHERE status = 'running'"
    ).run(new Date().toISOString()).changes
  }

  // A zone name is trimmed, required, and unique ignoring case.
  _checkZoneName (name, ownId) {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed) throw new Error('a zone needs a name')
    const clash = this.db
      .prepare('SELECT id FROM zones WHERE name = ? COLLATE NOCASE AND id != ?')
      .get(trimmed, ownId || '')
    if (clash) throw new Error(`zone already exists: ${trimmed}`)
    return trimmed
  }

  // The zone a device or wire run belongs to is set by zone_id, or by a zone
  // name (which finds the zone ignoring case and padding, or creates it).
  // zone_id wins when both are given. The `zone` text column always holds the
  // zone's name, so responses keep a readable zone.
  _resolveZone (fields) {
    if ('zone_id' in fields) {
      if (fields.zone_id === null || fields.zone_id === '' || fields.zone_id === undefined) {
        return { ...fields, zone_id: null, zone: null }
      }
      const zone = this.get('zone', fields.zone_id)
      if (!zone) throw new Error(`zone not found: ${fields.zone_id}`)
      return { ...fields, zone: zone.name }
    }
    if ('zone' in fields) {
      const name = typeof fields.zone === 'string' ? fields.zone.trim() : ''
      if (!name) return { ...fields, zone: null, zone_id: null }
      const zone = this.ensureZone(name)
      return { ...fields, zone: zone.name, zone_id: zone.id }
    }
    return fields
  }

  ensureZone (name) {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed) throw new Error('a zone needs a name')
    const found = this.db.prepare('SELECT * FROM zones WHERE name = ? COLLATE NOCASE').get(trimmed)
    return found || this.create('zone', { name: trimmed })
  }

  _syncZoneName (zoneId, name) {
    for (const table of ZONED_TABLES) {
      this.db.prepare(`UPDATE ${table} SET zone = ? WHERE zone_id = ?`).run(name, zoneId)
    }
  }

  zoneUsage (zoneId) {
    const count = (table) => this.db
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE zone_id = ? AND status != 'removed'`)
      .get(zoneId).n
    return { devices: count('devices'), wireRuns: count('wire_runs'), conduits: count('conduits') }
  }

  // Zones are a plain list, not part of the removed-but-kept lifecycle, so
  // an unused zone is really deleted (and the deletion logged). Removed
  // devices and wire runs that still point at it are detached.
  deleteZone (zoneId) {
    const zone = this.get('zone', zoneId)
    if (!zone) throw new Error(`zone not found: ${zoneId}`)
    const usage = this.zoneUsage(zoneId)
    if (usage.devices + usage.wireRuns + usage.conduits > 0) {
      throw new Error(`zone in use by ${usage.devices} devices, ${usage.wireRuns} wire runs and ${usage.conduits} conduits: ${zone.name}`)
    }
    for (const table of ZONED_TABLES) {
      this.db.prepare(`UPDATE ${table} SET zone_id = NULL, zone = NULL WHERE zone_id = ?`).run(zoneId)
    }
    this.db.prepare('DELETE FROM schematic_zones WHERE zone_id = ?').run(zoneId)
    this.db.prepare('DELETE FROM zones WHERE id = ?').run(zoneId)
    this._logChange('zone', zoneId, 'deleted', { before: zone })
  }

  // Moves every device and wire run of one zone to another, logging each
  // move, then removes the emptied zone.
  mergeZones (fromId, intoId) {
    const from = this.get('zone', fromId)
    const into = this.get('zone', intoId)
    if (!from) throw new Error(`zone not found: ${fromId}`)
    if (!into) throw new Error(`zone not found: ${intoId}`)
    if (fromId === intoId) throw new Error('cannot merge a zone into itself')

    const merge = this.db.transaction(() => {
      for (const kind of ZONED_KINDS) {
        for (const item of this.list(kind).filter((i) => i.zone_id === fromId)) {
          this.update(kind, item.id, { zone_id: intoId })
        }
      }
      // A page keeps the shape of the target zone if it has one, else the
      // shape of the merged zone moves over to it.
      this.db.prepare('DELETE FROM schematic_zones WHERE zone_id = ? AND schematic_id IN (SELECT schematic_id FROM schematic_zones WHERE zone_id = ?)').run(fromId, intoId)
      this.db.prepare('UPDATE schematic_zones SET zone_id = ? WHERE zone_id = ?').run(intoId, fromId)
      this.db.prepare('DELETE FROM zones WHERE id = ?').run(fromId)
      this._logChange('zone', fromId, 'merged', { before: from, mergedInto: into.id })
    })
    merge()
    return into
  }

  // Marks a record removed rather than deleting the row (SPEC.md §3.1/§3.2).
  remove (kind, id) {
    return this.update(kind, id, { status: REMOVED_STATUS })
  }

  // Undo of a removal: status back to active, logged once as a restore.
  // Only a removed record can be restored; anything else is left alone.
  restore (kind, id) {
    const existing = this.get(kind, id)
    if (!existing || existing.status !== REMOVED_STATUS) return existing
    return this.update(kind, id, { status: 'active' })
  }

  // Erases a cable for good, only once it has been removed (so it takes two
  // deliberate steps). Its conductors, conduit assignments, schematic bends,
  // attachments (rows only, the caller deletes the files) and change log go
  // with it. Returns the attachment rows so their files can be deleted.
  purgeCable (id) {
    const cable = this.get('wireRun', id)
    if (!cable) throw new Error(`wireRun not found: ${id}`)
    if (cable.status !== REMOVED_STATUS) throw new Error('only a removed cable can be deleted permanently')
    const attachments = this.listAttachmentsByOwner('wireRun', id)
    this.db.transaction(() => {
      for (const table of ['wire_run_conductors', 'wire_run_conduits', 'schematic_wires', 'schematic_stubs']) {
        this.db.prepare(`DELETE FROM ${table} WHERE wire_run_id = ?`).run(id)
      }
      this.db.prepare("DELETE FROM attachments WHERE owner_type = 'wireRun' AND owner_id = ?").run(id)
      this._eraseHistory('wireRun', id, cable)
      this.db.prepare('DELETE FROM wire_runs WHERE id = ?').run(id)
    })()
    this._afterWrite('wireRun')
    return attachments
  }

  // The three purges below follow purgeCable: only for a record already marked
  // removed (two deliberate steps), in one transaction, history included. They
  // return the attachment rows so the caller can delete the files.
  _purgeCheck (kind, id, label) {
    const record = this.get(kind, id)
    if (!record) throw Object.assign(new Error(`${kind} not found: ${id}`), { notFound: true })
    if (record.status !== REMOVED_STATUS) throw new Error(`only a removed ${label} can be deleted permanently`)
    return record
  }

  _purgeOwned (kind, id) {
    const attachments = this.listAttachmentsByOwner(kind, id)
    this.db.prepare('DELETE FROM attachments WHERE owner_type = ? AND owner_id = ?').run(kind, id)
    this._eraseHistory(kind, id, this.get(kind, id))
    return attachments
  }

  // The name a record goes by in the change log: a cable has no name of its
  // own, so it is its label or the two devices it joins.
  recordName (kind, record) {
    if (!record) return null
    if (kind !== 'wireRun') return record.name || null
    if (record.cable_label) return record.cable_label
    const name = (id) => (this.get('device', id) || {}).name || '?'
    return `${name(record.from_device_id)} to ${name(record.to_device_id)}`
  }

  // Erases a purged record's history and leaves one short entry in its place
  // naming it, so the Changes tab can show what disappeared.
  _eraseHistory (kind, id, record) {
    const name = this.recordName(kind, record)
    this.db.prepare('DELETE FROM change_log WHERE record_type = ? AND record_id = ?').run(kind, id)
    this._logChange(kind, id, PURGED_SUMMARY, { name, kind })
  }

  // The cables, live or removed, that end on a device: as the cable's own ends
  // or as the landing of one of its conductors.
  cablesEndingOn (deviceId) {
    return this.db.prepare(
      `SELECT DISTINCT w.id FROM wire_runs w
         LEFT JOIN wire_run_conductors c ON c.wire_run_id = w.id
        WHERE w.from_device_id = @d OR w.to_device_id = @d OR c.from_device_id = @d OR c.to_device_id = @d
        ORDER BY w.rowid`
    ).all({ d: deviceId }).map((r) => this.get('wireRun', r.id))
  }

  // Erases a removed device: refused while any cable still ends on it. Its
  // terminals, schematic placements, calibration runs, attachments and change
  // log go. A battery it monitored loses the link, logged on that battery.
  purgeDevice (id) {
    this._purgeCheck('device', id, 'device')
    const held = this.db.prepare('SELECT name FROM devices WHERE parent_id = ? ORDER BY rowid').all(id)
    if (held.length > 0) throw new Error(`Take out or delete these devices first: ${held.map((d) => d.name).join('; ')}`)
    const blocking = this.cablesEndingOn(id)
    if (blocking.length > 0) {
      const names = new Map(this.list('device').map((d) => [d.id, d.name]))
      const title = (c) => c.cable_label || `${names.get(c.from_device_id) || '?'} to ${names.get(c.to_device_id) || '?'}`
      throw new Error(`Delete these cables first: ${blocking.map(title).join('; ')}`)
    }
    const onBus = this.backbonesOfDevice(id)
    if (onBus.length > 0) throw new Error(`Take it off or delete these backbones first: ${onBus.map((b) => b.name).join('; ')}`)
    let attachments = []
    const insidePages = this.db.prepare('SELECT id FROM schematics WHERE enclosure_id = ?').all(id)
    this.db.transaction(() => {
      // The inside page of an enclosure goes with it.
      for (const page of insidePages) attachments.push(...this._eraseSchematic(page.id))
      for (const battery of this.db.prepare('SELECT id FROM devices WHERE monitor_device_id = ?').all(id)) {
        this.update('device', battery.id, { monitor_device_id: null })
      }
      this.db.prepare('DELETE FROM device_terminals WHERE device_id = ?').run(id)
      this.db.prepare('DELETE FROM schematic_devices WHERE device_id = ?').run(id)
      this.db.prepare('DELETE FROM calibration_runs WHERE device_id = ? OR switch_device_id = ?').run(id, id)
      attachments.push(...this._purgeOwned('device', id))
      this.db.prepare('DELETE FROM devices WHERE id = ?').run(id)
    })()
    this._afterWrite('device')
    return attachments
  }

  // Erases a removed conduit with its cable assignments, attachments and history.
  purgeConduit (id) {
    this._purgeCheck('conduit', id, 'conduit')
    let attachments = []
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM wire_run_conduits WHERE conduit_id = ?').run(id)
      attachments = this._purgeOwned('conduit', id)
      this.db.prepare('DELETE FROM conduits WHERE id = ?').run(id)
    })()
    return attachments
  }

  // Erases a removed backbone with its taps, attachments and history.
  purgeBackbone (id) {
    this._purgeCheck('backbone', id, 'backbone')
    let attachments = []
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM backbone_taps WHERE backbone_id = ?').run(id)
      this.db.prepare('DELETE FROM schematic_backbones WHERE backbone_id = ?').run(id)
      attachments = this._purgeOwned('backbone', id)
      this.db.prepare('DELETE FROM backbones WHERE id = ?').run(id)
    })()
    return attachments
  }

  // The backbones, live or removed, a device sits on or feeds.
  backbonesOfDevice (deviceId) {
    return this.db.prepare(
      `SELECT DISTINCT b.id, b.name FROM backbones b JOIN backbone_taps t ON t.backbone_id = b.id
        WHERE t.device_id = @d OR t.fed_from_device_id = @d ORDER BY b.rowid`
    ).all({ d: deviceId })
  }

  // Erases a removed schematic page with its devices, wires and history.
  purgeSchematic (id) {
    this._purgeCheck('schematic', id, 'schematic')
    return this.db.transaction(() => this._eraseSchematic(id))()
  }

  _eraseSchematic (id) {
    this.db.prepare('DELETE FROM schematic_devices WHERE schematic_id = ?').run(id)
    this.db.prepare('DELETE FROM schematic_wires WHERE schematic_id = ?').run(id)
    this.db.prepare('DELETE FROM schematic_stubs WHERE schematic_id = ?').run(id)
    this.db.prepare('DELETE FROM schematic_zones WHERE schematic_id = ?').run(id)
    this.db.prepare('DELETE FROM schematic_backbones WHERE schematic_id = ?').run(id)
    const attachments = this._purgeOwned('schematic', id)
    this.db.prepare('DELETE FROM schematics WHERE id = ?').run(id)
    return attachments
  }

  changeLog (kind, id) {
    return this.db
      .prepare('SELECT * FROM change_log WHERE record_type = ? AND record_id = ? ORDER BY timestamp ASC')
      .all(kind, id)
  }

  // The change log across records for the Changes tab: one group per record
  // with its entries in the range, newest first. Groups are ordered by their
  // latest entry (newest first) and paged with a cursor made of that entry's
  // time and rowid. Circuits, whose records the app keeps in step with the
  // cables by itself, are left out unless the circuit kind is asked for.
  // Options: kinds, since, until (ISO times), q, id (one record only),
  // limit (groups), cursor, entries (cap per group).
  changeGroups ({ kinds, since, until, q, id, limit = 20, cursor, entries = 5 } = {}) {
    const wanted = kinds && kinds.length > 0 ? kinds : Object.keys(TABLES).filter((k) => k !== 'circuit')
    const where = [`record_type IN (${wanted.map(() => '?').join(', ')})`]
    const args = [...wanted]
    if (since) { where.push('timestamp >= ?'); args.push(since) }
    if (until) { where.push('timestamp <= ?'); args.push(until) }
    if (id) { where.push('record_id = ?'); args.push(id) }
    const rows = this.db
      .prepare(`SELECT rowid AS seq, * FROM change_log WHERE ${where.join(' AND ')} ORDER BY timestamp DESC, rowid DESC`)
      .all(...args)
    const needle = q ? String(q).trim().toLowerCase() : ''
    const byRecord = new Map()
    for (const row of rows) {
      const key = `${row.record_type}\n${row.record_id}`
      if (!byRecord.has(key)) byRecord.set(key, { kind: row.record_type, id: row.record_id, rows: [] })
      byRecord.get(key).rows.push(row)
    }
    const groups = []
    for (const g of byRecord.values()) {
      const record = this.get(g.kind, g.id)
      const name = this.recordName(g.kind, record) || loggedName(g.rows)
      let list = g.rows
      if (needle && !(name || '').toLowerCase().includes(needle)) {
        list = list.filter((r) => r.summary.toLowerCase().includes(needle))
        if (list.length === 0) continue
      }
      groups.push({
        record,
        kind: g.kind,
        id: g.id,
        name,
        status: !record ? 'purged' : record.status === REMOVED_STATUS ? 'removed' : 'active',
        latest: list[0].timestamp,
        seq: list[0].seq,
        total: list.length,
        list
      })
    }
    groups.sort((a, b) => (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : b.seq - a.seq))
    let start = 0
    if (cursor) {
      const [time, seq] = String(cursor).split('|')
      const at = groups.findIndex((g) => g.latest < time || (g.latest === time && g.seq < Number(seq)))
      start = at < 0 ? groups.length : at
    }
    const page = groups.slice(start, start + limit)
    const last = page[page.length - 1]
    return {
      groups: page.map((g) => ({
        kind: g.kind,
        id: g.id,
        name: g.name,
        status: g.status,
        latest: g.latest,
        units: unitsOf(g.record),
        entries: g.list.slice(0, entries),
        more: Math.max(0, g.total - entries)
      })),
      nextCursor: start + limit < groups.length && last ? `${last.latest}|${last.seq}` : null
    }
  }

  // Attachments aren't part of the removed-but-kept lifecycle (SPEC.md
  // §3.1 is about wiring records, not their photos) and have no `status`
  // column, so they get their own methods instead of the TABLES-driven
  // CRUD above.
  createAttachment (fields) {
    const id = fields.id || crypto.randomUUID()
    this.db
      .prepare(
        'INSERT INTO attachments (id, owner_type, owner_id, filename, mime_type, uploaded_at) VALUES (@id, @owner_type, @owner_id, @filename, @mime_type, @uploaded_at)'
      )
      .run({ ...fields, id })
    return this.getAttachment(id)
  }

  getAttachment (id) {
    return this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) || null
  }

  listAttachmentsByOwner (ownerType, ownerId) {
    return this.db
      .prepare('SELECT * FROM attachments WHERE owner_type = ? AND owner_id = ?')
      .all(ownerType, ownerId)
  }

  // Hard delete: the file on disk is the only thing worth keeping a
  // record of, and that's the caller's job (routes.js removes it too).
  deleteAttachment (id) {
    // A device whose icon this was loses the icon, and the change is logged.
    const attachment = this.getAttachment(id)
    if (attachment && attachment.owner_type === 'device') {
      const device = this.get('device', attachment.owner_id)
      if (device && device.icon_attachment_id === id) {
        this.update('device', device.id, { icon_attachment_id: null })
      }
    }
    this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id)
  }

  _logChange (kind, id, summary, diff) {
    this.db
      .prepare(
        'INSERT INTO change_log (id, record_type, record_id, timestamp, summary, diff_json) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(crypto.randomUUID(), kind, id, new Date().toISOString(), summary, JSON.stringify(diff))
  }
}

// The newest schema version this plugin understands (its last migration).
const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

module.exports = { Store, LATEST_SCHEMA_VERSION, PURGED_SUMMARY, REMOVED_STATUS, DEVICE_ROLES, ICON_MIME_TYPES, CONDUCTOR_TYPES, METER_UNITS }
