CREATE TABLE IF NOT EXISTS zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
);

-- A circuit record is never created by hand: it follows the circuit derived
-- from the cables (src/circuits.js). `key` is protector:<device id> or
-- cable:<first cable id>; `cable_ids` is the JSON list of the cables it had
-- when last synced, used to carry a name over when the key changes. `voltage`
-- is an optional override of the derived voltage.
CREATE TABLE IF NOT EXISTS circuits (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT,
  cable_ids TEXT,
  voltage REAL,
  convention TEXT,
  meter_path TEXT,
  meter_unit TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS wire_runs (
  id TEXT PRIMARY KEY,
  from_device_id TEXT REFERENCES devices(id),
  to_device_id TEXT REFERENCES devices(id),
  gauge REAL,
  gauge_unit TEXT,
  length REAL,
  length_unit TEXT,
  zone TEXT,
  cable_label TEXT,
  switch_ref TEXT,
  link TEXT,
  route TEXT,
  zone_id TEXT REFERENCES zones(id),
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

-- The conductors inside one cable (a wire run). A conductor may land on
-- other devices than the cable's ends (for example a negative landing on a
-- negative bus bar) and optionally on named terminals.
CREATE TABLE IF NOT EXISTS wire_run_conductors (
  id TEXT PRIMARY KEY,
  wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
  position INTEGER NOT NULL,
  conductor TEXT NOT NULL,
  color TEXT,
  from_device_id TEXT REFERENCES devices(id),
  to_device_id TEXT REFERENCES devices(id),
  from_terminal TEXT,
  to_terminal TEXT
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT,
  role TEXT NOT NULL DEFAULT 'consumer',
  icon_attachment_id TEXT,
  len REAL,
  schematic_box_color TEXT,
  schematic_icon_color TEXT,
  zone TEXT,
  rated_power_w REAL,
  signalk_path TEXT,
  trip_rating_a REAL,
  rated_ac_a REAL,
  rated_ac_v REAL,
  rated_dc_a REAL,
  rated_dc_v REAL,
  nominal_voltage REAL,
  power_factor REAL,
  current TEXT,
  switch_path TEXT,
  confirm_switching INTEGER NOT NULL DEFAULT 0,
  never_remote INTEGER NOT NULL DEFAULT 0,
  meter_path TEXT,
  meter_unit TEXT,
  chemistry TEXT,
  purpose TEXT,
  bank_name TEXT,
  capacity_ah REAL,
  usable_fraction REAL,
  make_model TEXT,
  installed_on TEXT,
  monitor_device_id TEXT,
  voltage_path TEXT,
  current_path TEXT,
  soc_path TEXT,
  time_remaining_path TEXT,
  voc_v REAL,
  isc_a REAL,
  vmp_v REAL,
  imp_a REAL,
  voc_temp_coeff REAL,
  pv_max_v REAL,
  pv_max_a REAL,
  pv_max_w REAL,
  pv_voltage_path TEXT,
  pv_power_path TEXT,
  pos_x REAL,
  pos_y REAL,
  pos_z REAL,
  zone_id TEXT REFERENCES zones(id),
  parent_id TEXT REFERENCES devices(id),
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS device_terminals (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  conductor TEXT NOT NULL,
  voltage REAL,
  port TEXT,
  connector TEXT,
  size TEXT,
  gender TEXT,
  pins INTEGER
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  view TEXT NOT NULL CHECK (view IN ('top', 'side')),
  filename TEXT,
  z_min REAL,
  z_max REAL,
  calibration TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_owner ON attachments (owner_type, owner_id);

CREATE TABLE IF NOT EXISTS change_log (
  id TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  summary TEXT NOT NULL,
  diff_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_change_log_record ON change_log (record_type, record_id);

CREATE TABLE IF NOT EXISTS conduits (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT,
  inner_diameter REAL,
  diameter_unit TEXT,
  zone TEXT,
  zone_id TEXT REFERENCES zones(id),
  route TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS wire_run_conduits (
  wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
  conduit_id TEXT NOT NULL REFERENCES conduits(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (wire_run_id, conduit_id)
);

CREATE INDEX IF NOT EXISTS idx_wire_run_conduits_conduit ON wire_run_conduits (conduit_id);

-- NMEA 2000 backbones (plan 0037): one record with its taps. A tap is the
-- drop of one device (and its port) onto the backbone.
CREATE TABLE IF NOT EXISTS backbones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cable_class TEXT,
  length REAL,
  length_unit TEXT,
  route TEXT,
  terminator_a INTEGER NOT NULL DEFAULT 0,
  terminator_b INTEGER NOT NULL DEFAULT 0,
  supply_rating_a REAL,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS backbone_taps (
  id TEXT PRIMARY KEY,
  backbone_id TEXT NOT NULL REFERENCES backbones(id),
  position INTEGER NOT NULL,
  device_id TEXT NOT NULL REFERENCES devices(id),
  port TEXT,
  drop_length REAL,
  along REAL,
  power_feed INTEGER NOT NULL DEFAULT 0,
  fed_from_device_id TEXT REFERENCES devices(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_backbone_taps_device_port ON backbone_taps (backbone_id, device_id, COALESCE(port, ''));
CREATE INDEX IF NOT EXISTS idx_backbone_taps_device ON backbone_taps (device_id);

-- Schematics (plan 0016): named diagrams of the electrical system. A device
-- can sit on several pages, each with its own position. Wires are not stored:
-- the cables between two devices on a page appear there by themselves. A
-- schematic_wires row exists only for a cable the user bent; `points` is the
-- JSON list of {x, y} bend points. Plan 0024: enclosure_id marks the page as the
-- inside of that enclosure (devices.role = 'enclosure'), one page per enclosure.
CREATE TABLE IF NOT EXISTS schematics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enclosure_id TEXT REFERENCES devices(id),
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS schematic_devices (
  id TEXT PRIMARY KEY,
  schematic_id TEXT NOT NULL REFERENCES schematics(id),
  position INTEGER NOT NULL,
  device_id TEXT NOT NULL REFERENCES devices(id),
  x REAL NOT NULL,
  y REAL NOT NULL,
  -- Plan 0028: 1 when the user dragged or dropped the device on this page.
  hand_placed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS schematic_wires (
  id TEXT PRIMARY KEY,
  schematic_id TEXT NOT NULL REFERENCES schematics(id),
  position INTEGER NOT NULL,
  wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
  points TEXT
);

-- Plan 0022: where the user dragged an off-page "to" tab on a page. A row per
-- cable with one end on the page; x and y are the tab's top left corner.
CREATE TABLE IF NOT EXISTS schematic_stubs (
  id TEXT PRIMARY KEY,
  schematic_id TEXT NOT NULL REFERENCES schematics(id),
  position INTEGER NOT NULL,
  wire_run_id TEXT NOT NULL REFERENCES wire_runs(id),
  x REAL NOT NULL,
  y REAL NOT NULL
);

-- Plan 0023: a zone drawn as a background shape on a page. One shape per zone
-- per page. kind is rect, oval or polygon; x, y, width and height are the
-- shape's box in page units, and a polygon also lists its corners (points, JSON).
CREATE TABLE IF NOT EXISTS schematic_zones (
  id TEXT PRIMARY KEY,
  schematic_id TEXT NOT NULL REFERENCES schematics(id),
  position INTEGER NOT NULL,
  zone_id TEXT NOT NULL REFERENCES zones(id),
  kind TEXT NOT NULL CHECK (kind IN ('rect', 'oval', 'polygon')),
  x REAL NOT NULL,
  y REAL NOT NULL,
  width REAL NOT NULL,
  height REAL NOT NULL,
  points TEXT,
  UNIQUE (schematic_id, zone_id)
);

-- Plan 0037: a backbone placed on a page. x and y are the left end of the
-- backbone line in page units; one placement per backbone per page.
CREATE TABLE IF NOT EXISTS schematic_backbones (
  id TEXT PRIMARY KEY,
  schematic_id TEXT NOT NULL REFERENCES schematics(id),
  position INTEGER NOT NULL,
  backbone_id TEXT NOT NULL REFERENCES backbones(id),
  x REAL NOT NULL,
  y REAL NOT NULL,
  hand_placed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (schematic_id, backbone_id)
);

CREATE INDEX IF NOT EXISTS idx_schematic_devices_schematic ON schematic_devices (schematic_id);
CREATE INDEX IF NOT EXISTS idx_schematic_wires_schematic ON schematic_wires (schematic_id);
CREATE INDEX IF NOT EXISTS idx_schematic_stubs_schematic ON schematic_stubs (schematic_id);
CREATE INDEX IF NOT EXISTS idx_schematic_zones_schematic ON schematic_zones (schematic_id);

-- Plan 0017: load calibration runs. `device_id` is the device the result is
-- about: a consumer, or the switch for a group result, in which case
-- `consumer_ids` lists the consumers that share it. The result is in watts;
-- `estimate` marks one worked out from amps and a voltage.
CREATE TABLE IF NOT EXISTS calibration_runs (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  switch_device_id TEXT REFERENCES devices(id),
  consumer_ids TEXT,
  method TEXT NOT NULL CHECK (method IN ('delta', 'watch')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'cancelled')),
  review TEXT NOT NULL DEFAULT 'pending' CHECK (review IN ('pending', 'accepted', 'rejected')),
  meter_path TEXT,
  meter_unit TEXT,
  voltage REAL,
  estimate INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  params TEXT,
  samples TEXT,
  details TEXT,
  avg_w REAL,
  peak_w REAL,
  duty_cycle REAL,
  confidence TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_calibration_runs_device ON calibration_runs (device_id);
