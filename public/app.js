import { html, render, useState, useEffect } from './vendor/preact-standalone.module.js'
import { splitMore, moreLabel } from './moreList.js'
import { newId } from './ids.js'
import { PathCombobox } from './signalkPaths.js'
import { ROLES, roleLabel } from './roles.js'
import { insideOptions, insideText, matchesInside, NOT_INSIDE, pathOf, childrenOf, contentsOf, cablesTouching, removalText } from './enclosures.js'
import {
  NO_ZONE, parseTags, tagsToText, collectTags, matchesFilter, circuitMatches, matchesSearch, matchesRemoved,
  readShowRemoved, writeShowRemoved, zoneContents, removeBlockedReason
} from './zones.js'
import { duplicateDevicePayload, duplicateCablePrefill } from './duplicate.js'
import {
  CABLE_KINDS, CONDUCTOR_LABELS, kindByValue, defaultNegativeLanding, negativeLandingCandidates, needsTerminal,
  terminalOptions, terminalLabel, buildCablePayload, defaultColorFor, buildBulkPayload, cableToValues, validateCable, circuitsOfCable, cableTitle,
  LINK_CHOICES, linkApplies, linkSubject, linkKind, resolveLink, PROTOCOLS, protocolLabel
} from './cableForm.js'
import dagre from './vendor/dagre.esm.js'
import { CsvImport } from './import.js'
import { LoadSummary } from './loadSummary.js'
import { DashboardTab } from './dashboardView.js'
import { FloorplanTab } from './floorplanView.js'
import { setFloorplanShown, floorplanShown } from './floorplanSwitch.js'
import { SchematicsTab } from './schematicView.js'
import { BatteriesTab } from './batteriesView.js'
import { SolarTab } from './solarView.js'
import { solarFieldVisible } from './solar.js'
import { GaugeField } from './gaugeField.js'
import { formatGauge, runCount } from './gauge.js'
import { toast } from './canvasRemoval.js'
import { UpdateHint } from './updateHint.js'
import { cablesEndingOn, blockedText, purgeConfirmText, purgeFacts, purgeRecord } from './purge.js'
import { hashForState, parseHash } from './router.js'
import { UndoProvider, useUndo } from './undoBar.js'
import {
  BUS_CLASSES, busRows, sortBusRows, filterBuses, tapRows, busesOfDevice, isBusDevice, blankTap, cleanTaps, tapsToForm, duplicatePayload, lengthText, lenText, classLabel
} from './buses.js'
import { VerdictBadge, BusChecks } from './busesView.js'
import { deviceBox, endTerminals } from './schematic.js'
import { PortBlocks } from './ports.js'
import { useSettings, colorPlaceholder } from './settings.js'
import { useTheme } from './theme.js'
import { typeOptions, isCriticalType, typeCurrent } from './deviceTypes.js'
import { suggestKind, mismatchText, conduitCurrentMix, conduitMixText } from './current.js'
import { describeMeasured, describeGroup } from './measured.js'
import { useLive } from './live.js'
import { isStandalone } from './env.js'
import { CalibrateDialog } from './calibrate.js'
import { LiveLock, LiveReading, LiveBar } from './liveMarks.js'
import { CONNECTOR_KINDS, CONNECTOR_GENDERS, connectorOptions, hasConnectorExtras } from './connectors.js'
import { NMEA2000_PORT, deviceFieldVisible, acConsumerIds, cleanTerminals, describeTerminal, terminalPreset, ratedLine, colorFieldState, terminalPresetList, newPresetTerminals } from './deviceFields.js'
import { useSort, SortHeader, SortControl } from './sortView.js'
import { plural } from './wording.js'
import { LoadError } from './loadError.js'
import { lengthMetres, cableAreaMm2 } from './sort.js'
import { kindOptions, cableName, conduitSummary, addableCables, conduitsOfRun, moveInList, filterConduits } from './conduits.js'
import {
  CHEMISTRIES, PURPOSES, CHEMISTRY_LABELS, PURPOSE_LABELS, batteryFieldVisible, deviceToFormValues, formPayloadToDevice,
  chemistryFill, typeBatteryFill, socPathFill, installedAgeText, fractionToPercent, bankOfBattery, describeBank
} from './batteries.js'
import { ChangesTab } from './changesView.js'
import { describeEntry } from './changes.js'
import { TabBar } from './tabBar.js'
import { checkAll } from './cableChecks.js'
import { CheckBadges, CheckPopover, CheckReasoning, limitsFrom } from './cableCheckView.js'
import { cablesOfDevice, circuitsOfDevice, shownOn } from './deviceHub.js'
import { hiddenColumns } from './cableList.js'
import { preferredGaugeUnit, rememberGaugeUnit } from './gaugeUnit.js'
import { RowMenu } from './rowMenu.js'
import { StatusBadge as MarkBadge } from './statusBadge.js'
import { canBeIcon, iconChoice, attachmentKind } from './deviceIcons.js'
import { DeviceIcon, DeviceLabel, DeviceIconSvg, iconSpace } from './deviceIcon.js'

const RESOURCE_BASE = '/signalk/v2/api/resources'
const ROUTES_BASE = '/plugins/signalk-wiring'
const ALLOWED_ATTACHMENT_MIME_TYPES = 'image/jpeg,image/png,image/webp,image/heic,application/pdf'

function apiErrorMessage (status) {
  if (status === 401) {
    return 'You need to be logged into the SignalK admin UI to do this.'
  }
  return `Request failed (server responded ${status}).`
}

async function fetchResourceMap (type) {
  const res = await fetch(`${RESOURCE_BASE}/${type}`)
  if (!res.ok) throw new Error(`failed to load ${type}: ${res.status}`)
  const map = await res.json()
  return Object.values(map)
}

async function fetchResource (type, id) {
  const res = await fetch(`${RESOURCE_BASE}/${type}/${id}`)
  if (!res.ok) {
    const err = new Error(`failed to load ${type}/${id}: ${res.status}`)
    err.status = res.status
    throw err
  }
  return res.json()
}

// A refused write (400) says why in its body, for example a cable that mixes
// AC and DC; anything else keeps the generic text.
async function refusalMessage (res, fallback) {
  if (res.status !== 400 || typeof res.json !== 'function') return fallback
  try {
    const body = await res.json()
    return body && typeof body.message === 'string' && body.message ? body.message : fallback
  } catch (_) {
    return fallback
  }
}

async function putResource (type, id, value) {
  const res = await fetch(`${RESOURCE_BASE}/${type}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  })
  if (!res.ok) throw new Error(await refusalMessage(res, apiErrorMessage(res.status)))
}

// Undo of a removal: a plain write of status active, which the store logs as a restore.
async function restoreResource (type, id) {
  await putResource(type, id, { status: 'active' })
}

async function deleteResource (type, id) {
  const res = await fetch(`${RESOURCE_BASE}/${type}/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(apiErrorMessage(res.status))
}

function useResourceList (type, reloadKey = 0) {
  const [state, setState] = useState({ loading: true, error: null, items: [] })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ loading: true, error: null, items: [] })
    fetchResourceMap(type)
      .then((items) => { if (!cancelled) setState({ loading: false, error: null, items }) })
      .catch((err) => { if (!cancelled) setState({ loading: false, error: err.message, items: [] }) })
    return () => { cancelled = true }
  }, [type, reloadKey, attempt])

  return { ...state, retry: () => setAttempt((n) => n + 1) }
}

// A status that is not active keeps its badge (removed, for example). An active
// item only gets a quiet muted word, so findings stand out (plan 0041).
function StatusBadge ({ status }) {
  if (status === 'active') return html`<span class="status-quiet">active</span>`
  return html`<span class="badge ${status === 'removed' ? 'removed' : ''}">${status}</span>`
}

function ErrorBanner ({ message }) {
  if (!message) return null
  return html`<div class="error-banner">${message}</div>`
}

// Plain anchors on the hash routes, so a link can be opened in a new tab and
// the Back button returns to where the link was. Clicks do not reach the
// clickable list row around a link.
function RouteLink ({ tab, id, children }) {
  return html`<a class="route-link" href=${hashForState({ tab, id })} onClick=${(e) => e.stopPropagation()}>${children}</a>`
}

// The first few items of a long list and an "and N more ..." link that opens the
// rest (plan 0036). `render` draws the items shown; the link toggles.
function MoreList ({ items, render: draw, separator = null, limit }) {
  const [open, setOpen] = useState(false)
  const split = splitMore(items, open, limit)
  const label = moreLabel(split)
  return html`<span class="more-items">${split.shown.map((item, i) => html`<span key=${i}>${i > 0 && separator}${draw(item, i)}</span>`)}</span>${label && html` <button type="button" class="more-link" data-testid="more-link" onClick=${() => setOpen(!open)}>${label}</button>`}`
}

// A device name that links to the device, or "?" when the device is unknown.
function DeviceLink ({ id, names, devices }) {
  const name = id ? names.get(id) : null
  if (!name) return '?'
  const device = devices ? devices.get(id) : null
  return html`<${RouteLink} tab="devices" id=${id}><${DeviceLabel} device=${device} name=${name} size=${18} /><//>`
}

// The remembered "Show removed" choice of one list; off by default.
function useShowRemoved (listKey) {
  const [on, setOn] = useState(() => readShowRemoved(listKey))
  const set = (value) => { setOn(value); writeShowRemoved(listKey, value) }
  return [on, set]
}

// Search box and "Show removed" toggle, placed in the zone and tag filter bar.
function ListControls ({ query, onQuery, showRemoved, onShowRemoved, removedCount, label }) {
  return html`
    <label class="form-field compact search-field"><span>Search</span>
      <input type="search" value=${query} placeholder=${label} aria-label="Search"
        onInput=${(e) => onQuery(e.target.value)} />
    </label>
    <label class="check-inline">
      <input type="checkbox" class="checkbox-input" checked=${showRemoved} onChange=${(e) => onShowRemoved(e.target.checked)} />
      Show removed${removedCount > 0 ? ` (${removedCount})` : ''}
    </label>
  `
}

function BackLink ({ onClick, children }) {
  // HTML entities like &larr; aren't parsed here, htm builds vnodes
  // straight from the JS text content, not through an HTML parser, so
  // the literal character is needed instead.
  return html`<div class="back-link" onClick=${onClick}>← ${children}</div>`
}

function confirmRemove (label) {
  return window.confirm(`Mark "${label}" as removed? It stays in the record, but shows as removed.`)
}

const ADD_OPTION = '__add__'
const ADD_ZONE = ADD_OPTION

// Dropdown of popular device types for the chosen role, plus the types
// already used on other devices, with an "Add type..." entry for anything
// else. The type is free text underneath, so a new one needs no setup.
function TypeField ({ role, value, onChange }) {
  const { items: devices } = useResourceList('wiringDevices')
  const [adding, setAdding] = useState(false)
  const [newType, setNewType] = useState('')
  const { suggested, used } = typeOptions(role, devices.map((d) => d.type), value)

  const addType = () => {
    const name = newType.trim()
    if (!name) return
    // Reuse an existing spelling rather than creating a near-duplicate.
    const existing = [...suggested, ...used].find((t) => t.toLowerCase() === name.toLowerCase())
    onChange(existing || name)
    setAdding(false)
    setNewType('')
  }

  return html`
    <div>
      <div class="picker-with-icon">
      <${DeviceIcon} bare=${value ? { type: value, role } : null} size=${20} />
      <select value=${adding ? ADD_OPTION : value}
        onChange=${(e) => {
          if (e.target.value === ADD_OPTION) setAdding(true)
          else { setAdding(false); onChange(e.target.value) }
        }}>
        <option value="">No type recorded</option>
        <optgroup label=${`Suggested for ${roleLabel(role).toLowerCase()}`}>
          ${suggested.map((t) => html`<option value=${t} key=${t}>${t}</option>`)}
        </optgroup>
        ${used.length > 0 && html`
          <optgroup label="Already used">
            ${used.map((t) => html`<option value=${t} key=${t}>${t}</option>`)}
          </optgroup>
        `}
        <option value=${ADD_OPTION}>Add type…</option>
      </select>
      </div>
      ${adding && html`
        <div class="row-actions">
          <input type="text" value=${newType} placeholder="Type, e.g. Sonar" autofocus
            onInput=${(e) => setNewType(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addType() } }} />
          <button type="button" onClick=${addType}>Add type</button>
        </div>
      `}
    </div>
  `
}

// Dropdown of conduit kinds: the suggestions, kinds already used, and an
// "Add kind..." entry. The kind is free text underneath.
function KindField ({ value, onChange }) {
  const { items: conduits } = useResourceList('wiringConduits')
  const [adding, setAdding] = useState(false)
  const [newKind, setNewKind] = useState('')
  const { suggested, used } = kindOptions(conduits.map((c) => c.kind), value)

  const addKind = () => {
    const name = newKind.trim()
    if (!name) return
    const existing = [...suggested, ...used].find((k) => k.toLowerCase() === name.toLowerCase())
    onChange(existing || name)
    setAdding(false)
    setNewKind('')
  }

  return html`
    <div>
      <select value=${adding ? ADD_OPTION : value}
        onChange=${(e) => {
          if (e.target.value === ADD_OPTION) setAdding(true)
          else { setAdding(false); onChange(e.target.value) }
        }}>
        <option value="">No kind recorded</option>
        <optgroup label="Suggested">
          ${suggested.map((k) => html`<option value=${k} key=${k}>${k}</option>`)}
        </optgroup>
        ${used.length > 0 && html`
          <optgroup label="Already used">
            ${used.map((k) => html`<option value=${k} key=${k}>${k}</option>`)}
          </optgroup>
        `}
        <option value=${ADD_OPTION}>Add kind…</option>
      </select>
      ${adding && html`
        <div class="row-actions">
          <input type="text" value=${newKind} placeholder="Kind, e.g. Flexible duct" autofocus
            onInput=${(e) => setNewKind(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addKind() } }} />
          <button type="button" onClick=${addKind}>Add kind</button>
        </div>
      `}
    </div>
  `
}

// Dropdown of the zones with an "Add new zone..." entry that creates the
// zone on the spot and selects it. An absent zone stays valid.
function ZoneField ({ value, onChange }) {
  const [reloadKey, setReloadKey] = useState(0)
  const { items: zones } = useResourceList('wiringZones', reloadKey)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState(null)

  const addZone = async () => {
    const name = newName.trim()
    if (!name) return
    setError(null)
    const existing = zones.find((z) => z.name.toLowerCase() === name.toLowerCase())
    if (existing) { onChange(existing.id); setAdding(false); setNewName(''); return }
    try {
      const id = newId()
      await putResource('wiringZones', id, { name })
      setReloadKey((k) => k + 1)
      onChange(id)
      setAdding(false)
      setNewName('')
    } catch (err) {
      setError(err.message)
    }
  }

  return html`
    <div>
      <select value=${adding ? ADD_ZONE : value}
        onChange=${(e) => {
          if (e.target.value === ADD_ZONE) setAdding(true)
          else { setAdding(false); onChange(e.target.value) }
        }}>
        <option value="">No zone yet</option>
        ${zones.map((z) => html`<option value=${z.id} key=${z.id}>${z.name}</option>`)}
        <option value=${ADD_ZONE}>Add new zone…</option>
      </select>
      ${adding && html`
        <div class="row-actions">
          <input type="text" value=${newName} placeholder="Zone name" autofocus
            onInput=${(e) => setNewName(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addZone() } }} />
          <button type="button" onClick=${addZone}>Add zone</button>
        </div>
      `}
      ${error && html`<small class="hint">${error}</small>`}
    </div>
  `
}

// The terminals of a device: a name, what conductor lands there, an optional
// voltage and, on a converter, the port (a side of it, for example DC in).
function TerminalsEditor ({ value, role, type, onChange }) {
  const preset = terminalPreset(type)
  const update = (index, patch) => onChange(value.map((t, i) => (i === index ? { ...t, ...patch } : t)))
  const remove = (index) => onChange(value.filter((_, i) => i !== index))
  const add = () => onChange([...value, { name: '', conductor: 'positive', voltage: '', port: '', connector: '', size: '', gender: '', pins: '' }])
  const [more, setMore] = useState({})
  const options = connectorOptions(value.map((t) => t.connector), '')
  return html`
    <div class="terminals-editor">
      ${value.map((t, i) => html`
        <div class="row-actions" key=${i}>
          <input type="text" value=${t.name} placeholder="Name, e.g. DC +" onInput=${(e) => update(i, { name: e.target.value })} />
          <select value=${t.conductor} onChange=${(e) => update(i, { conductor: e.target.value })}>
            ${Object.entries(CONDUCTOR_LABELS).map(([k, label]) => html`<option value=${k} key=${k}>${label}</option>`)}
          </select>
          <input type="number" step="any" value=${t.voltage ?? ''} placeholder="Volts" onInput=${(e) => update(i, { voltage: e.target.value })} />
          ${role === 'converter' && html`
            <input type="text" value=${t.port || ''} placeholder="Port, e.g. DC in" onInput=${(e) => update(i, { port: e.target.value })} />
          `}
          <input type="text" list=${`connector-kinds-${i}`} value=${t.connector || ''} data-testid="terminal-connector" placeholder="Connector, e.g. M8 stud"
            aria-label="Connector" onInput=${(e) => update(i, { connector: e.target.value })} />
          <datalist id=${`connector-kinds-${i}`}>
            ${[...CONNECTOR_KINDS.terminal, ...CONNECTOR_KINDS.port, ...options.used].map((k) => html`<option value=${k} key=${k} />`)}
          </datalist>
          <input type="text" value=${t.size || ''} placeholder="Size, e.g. M8, 6 mm2" onInput=${(e) => update(i, { size: e.target.value })} />
          <button type="button" onClick=${() => setMore({ ...more, [i]: !more[i] })}>${more[i] || hasConnectorExtras(t) ? 'Less' : 'More'}</button>
          ${(more[i] || hasConnectorExtras(t)) && html`
            <select value=${t.gender || ''} aria-label="Socket or plug" onChange=${(e) => update(i, { gender: e.target.value })}>
              <option value="">Socket or plug…</option>
              ${CONNECTOR_GENDERS.map((g) => html`<option value=${g} key=${g}>${g}</option>`)}
            </select>
            <input type="number" min="1" step="1" value=${t.pins ?? ''} placeholder="Pins" onInput=${(e) => update(i, { pins: e.target.value })} />
          `}
          <button type="button" onClick=${() => remove(i)}>Remove</button>
        </div>
      `)}
      <div class="row-actions">
        <button type="button" onClick=${add}>+ Add terminal</button>
        ${preset && value.length === 0 && html`<button type="button" onClick=${() => onChange(preset.terminals)}>Use standard ports for ${preset.label}</button>`}
        <select value="" data-testid="terminal-preset" aria-label="Add standard ports"
          onChange=${(e) => { const p = terminalPresetList()[Number(e.target.value)]; e.target.value = ''; if (p) onChange([...value, ...newPresetTerminals(value, p.terminals)]) }}>
          <option value="">Add standard ports…</option>
          ${terminalPresetList().map((p, i) => html`<option value=${i} key=${p.label}>${p.label}</option>`)}
        </select>
      </div>
    </div>
  `
}

// A hex color with a native picker kept in sync, and a Clear button. The text
// is the source of truth; empty means the theme color (plan 0030).
function ColorField ({ value, onChange, testId }) {
  const state = colorFieldState(value)
  return html`
    <div class="color-field">
      <div class="color-field-row">
        <input type="text" class="color-text" value=${value} placeholder="Theme color" maxlength="7" spellcheck="false"
          aria-invalid=${state.valid ? 'false' : 'true'} data-testid=${testId + '-text'}
          onInput=${(e) => onChange(e.target.value)} />
        <input type="color" class="color-picker" value=${state.picker} aria-label="Pick a color" data-testid=${testId + '-picker'}
          onInput=${(e) => onChange(e.target.value)} />
        <button type="button" data-testid=${testId + '-clear'} disabled=${String(value || '') === ''}
          onClick=${() => onChange('')}>Clear</button>
      </div>
      ${state.message && html`<small class="field-error" role="alert" data-testid=${testId + '-error'}>${state.message}</small>`}
    </div>
  `
}

// A color swatch with its hex value, for the device page.
function ColorSwatch ({ label, color }) {
  return html`<div class="meta" data-testid="color-line">${label}: <span class="color-swatch" style=${'background:' + color}></span> <code>${color}</code></div>`
}

// A generic labeled-field form: circuits, wire runs, and devices are all
// "a handful of inputs, Save/Cancel, an error banner on failure" with
// different field lists, so this covers all three rather than
// duplicating the submit/error/loading handling three times.
// Whether a stored record holds a value for a field, not counting the defaults.
function holdsValue (initial, f) {
  const v = initial ? initial[f.key] : null
  if (f.key === 'len') return Number(v) > 0
  if (Array.isArray(v)) return v.length > 0
  return v !== null && v !== undefined && v !== '' && v !== false
}

function Form ({ fields, initial, onSubmit, onCancel, submitLabel = 'Save', context: given, onFieldChange, sections }) {
  const [revealPaths, setRevealPaths] = useState(false)
  const context = sections ? { ...given, initial, revealPaths } : given
  const [openSections, setOpenSections] = useState(() => new Set((sections || [])
    .filter((sec) => sec.open || fields.some((f) => f.section === sec.id && holdsValue(initial, f)))
    .map((sec) => sec.id)))
  const [openHelp, setOpenHelp] = useState(() => new Set())
  const toggled = (set, id) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }
  const [values, setValues] = useState(() => {
    const v = {}
    for (const f of fields) {
      const raw = initial ? initial[f.key] : null
      if (f.type === 'terminals') { v[f.key] = Array.isArray(raw) ? raw.map((t) => ({ ...t })) : []; continue }
      if (f.type === 'busTaps') { v[f.key] = tapsToForm(raw); continue }
      if (f.type === 'checkbox') { v[f.key] = initial ? Boolean(raw) : Boolean(f.defaultValue); continue }
      v[f.key] = f.type === 'tags' ? tagsToText(raw) : raw != null ? String(raw) : (!initial && f.newDefault !== undefined ? String(f.newDefault) : (f.defaultValue ?? ''))
    }
    return v
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const [touched, setTouched] = useState({})
  // onFieldChange(key, value, values, touched) may return more values to set,
  // for example a default that follows another field until the user sets it.
  const setField = (key, value) => {
    setTouched((t) => ({ ...t, [key]: true }))
    setValues((v) => {
      const next = { ...v, [key]: value }
      const extra = onFieldChange ? onFieldChange(key, value, next, touched) : null
      return extra ? { ...next, ...extra } : next
    })
  }

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const payload = {}
    for (const f of fields) {
      if (f.showWhen && !f.showWhen(values, context)) continue
      const raw = values[f.key]
      if (f.type === 'terminals') { payload[f.key] = cleanTerminals(raw); continue }
      if (f.type === 'busTaps') { payload[f.key] = cleanTaps(raw); continue }
      if (f.type === 'checkbox') { payload[f.key] = Boolean(raw); continue }
      // Zone and tags are always sent, so clearing them on an edit takes effect.
      if (f.type === 'zone' || f.type === 'deviceType' || f.type === 'conduitKind') { payload[f.key] = raw === '' || raw == null ? null : raw; continue }
      if (f.type === 'tags') { payload[f.key] = parseTags(raw); continue }
      if (f.type === 'color') {
        const state = colorFieldState(raw)
        if (!state.valid) { setError(`${f.label}: ${state.message}`); setSaving(false); return }
        payload[f.key] = state.value
        continue
      }
      // Emptied free-form fields are sent as null so clearing them on an edit
      // takes effect (a missing key keeps the stored value).
      const freeForm = f.type === 'text' || f.type === 'number' || f.type === 'textarea' || f.type === 'signalkPath' ||
        f.type === 'date' || f.type === 'devicePick' || f.type === 'enclosurePick'
      if ((f.clearable || (freeForm && !f.required)) && (raw === '' || raw == null)) { payload[f.key] = null; continue }
      if (raw === '' || raw == null) continue
      payload[f.key] = f.type === 'number' ? Number(raw) : raw
    }
    try {
      await onSubmit(payload)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  const drawFields = (list) => list.map((f, i) => html`
        ${f.group && (i === 0 || list[i - 1].group !== f.group) && html`<div class="form-group-title" key=${'group-' + f.group}>${f.group}</div>`}
        <label class=${'form-field' + (f.type === 'checkbox' ? ' check-row' : '')} key=${f.key}>
          <span>${f.label}${f.required ? ' *' : ''}</span>
          ${f.type === 'terminals' && html`
            <${TerminalsEditor} value=${values[f.key]} role=${values.role} type=${values.type} onChange=${(v) => setField(f.key, v)} />
          `}
          ${f.type === 'checkbox' && html`
            <input type="checkbox" class="checkbox-input" checked=${Boolean(values[f.key])}
              onChange=${(e) => setField(f.key, e.target.checked)} />
          `}
          ${f.type === 'textarea' && html`
            <textarea
              value=${values[f.key]}
              onInput=${(e) => setField(f.key, e.target.value)}
            ></textarea>
          `}
          ${f.type === 'select' && html`
            <select value=${values[f.key]} onChange=${(e) => setField(f.key, e.target.value)}>
              ${!f.noBlank && html`<option value="">${f.blankLabel || 'None'}</option>`}
              ${f.options.map((o) => {
                const option = typeof o === 'string' ? { value: o, label: o } : o
                return html`<option value=${option.value} key=${option.value}>${option.label}</option>`
              })}
            </select>
          `}
          ${f.type === 'devicePick' && html`
            <select value=${values[f.key]} onChange=${(e) => setField(f.key, e.target.value)}>
              <option value="">None</option>
              ${((context && context.devices) || [])
                .filter((d) => d.status !== 'removed' && d.id !== (context && context.deviceId))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((d) => html`<option value=${d.id} key=${d.id}>${d.name} (${roleLabel(d.role)})</option>`)}
            </select>
          `}
          ${f.type === 'enclosurePick' && html`
            <select value=${values[f.key] || ''} onChange=${(e) => setField(f.key, e.target.value)} data-testid="inside-picker">
              <option value="">Not inside anything</option>
              ${insideOptions((context && context.devices) || [], context && context.deviceId)
                .map((d) => html`<option value=${d.id} key=${d.id}>${d.name}${d.status === 'removed' ? ' (removed)' : ''}</option>`)}
            </select>
          `}
          ${f.type === 'busTaps' && html`<${TapsField} value=${values[f.key]} onChange=${(v) => setField(f.key, v)} backboneId=${context && context.backboneId} />`}
          ${f.type === 'date' && html`
            <input type="date" value=${values[f.key]} onInput=${(e) => setField(f.key, e.target.value)} />
          `}
          ${f.type === 'zone' && html`
            <${ZoneField} value=${values[f.key]} onChange=${(v) => setField(f.key, v)} />
          `}
          ${f.type === 'deviceType' && html`
            <${TypeField} role=${values.role} value=${values[f.key]} onChange=${(v) => setField(f.key, v)} />
          `}
          ${f.type === 'conduitKind' && html`
            <${KindField} value=${values[f.key]} onChange=${(v) => setField(f.key, v)} />
          `}
          ${f.type === 'tags' && html`
            <input type="text" value=${values[f.key]} placeholder="e.g. audio: main, audio: cockpit"
              onInput=${(e) => setField(f.key, e.target.value)} />
          `}
          ${f.type === 'color' && html`
            <${ColorField} value=${values[f.key]} testId=${'color-' + f.key} onChange=${(v) => setField(f.key, v)} />
          `}
          ${f.type === 'signalkPath' && html`
            <${PathCombobox}
              value=${values[f.key]}
              placeholder=${f.placeholder || ''}
              onChange=${(v) => setField(f.key, v)}
            />
          `}
          ${(f.type === 'text' || f.type === 'number') && html`
            <input
              type=${f.type}
              value=${values[f.key]}
              required=${!!f.required}
              placeholder=${f.placeholder || ''}
              step=${f.type === 'number' ? (f.step || 'any') : undefined}
              onInput=${(e) => setField(f.key, e.target.value)}
            />
          `}
          ${f.hint && html`<small class="hint">${f.hint}${f.help && html` <button type="button" class="help-btn" aria-expanded=${openHelp.has(f.key) ? 'true' : 'false'}
            aria-label=${'More about ' + f.label} onClick=${(e) => { e.preventDefault(); setOpenHelp((o) => toggled(o, f.key)) }}>?</button>`}</small>`}
          ${f.help && openHelp.has(f.key) && html`<small class="hint help-text">${f.help}</small>`}
        </label>
      `)
  const shown = fields.filter((f) => !f.showWhen || f.showWhen(values, context))
  const drawSection = (sec) => {
    const list = shown.filter((f) => f.section === sec.id)
    const role = values.role || 'consumer'
    const canReveal = sec.revealPaths && !revealPaths && role !== 'enclosure' && role !== 'ground' &&
      !(list.some((f) => f.key === 'switchPath') && list.some((f) => f.key === 'meterPath'))
    if (list.length === 0 && !canReveal) return null
    return html`
      <div class="form-section" key=${sec.id} data-testid=${'section-' + sec.id}>
        <button type="button" class="form-section-title" aria-expanded=${openSections.has(sec.id) ? 'true' : 'false'}
          onClick=${() => setOpenSections((o) => toggled(o, sec.id))}>${sec.title}</button>
        ${openSections.has(sec.id) && html`
          <div class="form-section-body">
            ${drawFields(list)}
            ${canReveal && html`<button type="button" class="link-btn" data-testid="reveal-paths" onClick=${() => setRevealPaths(true)}>${list.some((f) => f.key === 'switchPath') ? 'Add a meter path' : list.some((f) => f.key === 'meterPath') ? 'Add a switch path' : 'Add a switch or meter path'}</button>`}
          </div>
        `}
      </div>
    `
  }

  return html`
    <form class="inline-form" onSubmit=${submit}>
      <${ErrorBanner} message=${error} />
      ${sections ? sections.map(drawSection) : drawFields(shown)}
      <div class="form-actions">
        <button type="submit" disabled=${saving}>${saving ? 'Saving…' : submitLabel}</button>
        <button type="button" onClick=${onCancel} disabled=${saving}>Cancel</button>
      </div>
    </form>
  `
}

// Attachments are admin-gated (unlike the resource API reads elsewhere
// in this file), they were designed that way from plan 0002 onward,
// binary files rather than the wiring records SPEC.md §12 decided to
// keep anonymously readable. So this component's own fetches can 401
// even for a user who can otherwise browse the whole app; it shows the
// same apiErrorMessage() text as a failed save, not a broken section.
function AttachmentList ({ ownerType, ownerId, iconAttachmentId, onIconChange }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [attachments, setAttachments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`${ROUTES_BASE}/attachments?ownerType=${ownerType}&ownerId=${ownerId}`)
      .then((res) => {
        if (!res.ok) throw new Error(apiErrorMessage(res.status))
        return res.json()
      })
      .then((data) => { if (!cancelled) { setAttachments(data); setError(null) } })
      .catch((err) => { if (!cancelled) setError(err.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [ownerType, ownerId, reloadKey])

  const upload = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const url = `${ROUTES_BASE}/attachments?ownerType=${ownerType}&ownerId=${ownerId}&filename=${encodeURIComponent(file.name)}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file
      })
      if (!res.ok) throw new Error(apiErrorMessage(res.status))
      setReloadKey((k) => k + 1)
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
    }
  }

  const remove = async (attachment) => {
    if (!window.confirm(`Delete "${attachment.filename}"? This cannot be undone.`)) return
    try {
      const res = await fetch(`${ROUTES_BASE}/attachments/${attachment.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error(apiErrorMessage(res.status))
      setReloadKey((k) => k + 1)
    } catch (err) {
      setError(err.message)
    }
  }

  return html`
    <div class="attachments">
      <${ErrorBanner} message=${error} />
      ${loading && html`<div class="empty-state">Loading attachments…</div>`}
      ${!loading && attachments.length === 0 && !error && html`
        <div class="empty-state">No attachments yet.</div>
      `}
      ${attachments.length > 0 && html`
        <div class="attachments-grid">
          ${attachments.map((a) => html`
            <div class="attachment" key=${a.id}>
              ${a.mimeType.startsWith('image/')
                ? html`
                  <a href="${ROUTES_BASE}/attachments/${a.id}" target="_blank" rel="noreferrer" title="Open full size">
                    <img src="${ROUTES_BASE}/attachments/${a.id}" alt=${a.filename} />
                  </a>
                `
                : html`
                  <a class="attachment-file" href="${ROUTES_BASE}/attachments/${a.id}" target="_blank" rel="noreferrer">
                    <span><strong>${attachmentKind(a.mimeType)}</strong><br />${a.filename}</span>
                  </a>
                `}
              <div class="attachment-meta">
                <span title=${a.filename}>${a.filename}</span>
                <button onClick=${() => remove(a)}>Delete</button>
              </div>
              ${ownerType === 'device' && onIconChange && canBeIcon(a.mimeType) && html`
                <div class="attachment-meta">
                  ${iconAttachmentId === a.id
                    ? html`<span class="badge ok">Icon</span><button onClick=${() => onIconChange(null)}>Clear icon</button>`
                    : html`<button onClick=${() => onIconChange(a.id)}>Use as icon</button>`}
                </div>
              `}
            </div>
          `)}
        </div>
      `}
      <div class="upload-row">
        <label class="upload-button">
          ${uploading ? 'Uploading…' : '+ Add photo, schematic or file'}
          <input
            type="file"
            accept=${ALLOWED_ATTACHMENT_MIME_TYPES}
            onChange=${upload}
            disabled=${uploading}
            hidden
          />
        </label>
        <label class="upload-button">
          Take photo
          <input
            type="file"
            accept="image/*"
            capture="environment"
            data-testid="take-photo"
            onChange=${upload}
            disabled=${uploading}
            hidden
          />
        </label>
      </div>
    </div>
  `
}

function formatTimestamp (iso) {
  return new Date(iso).toLocaleString()
}

// Same admin-gated pattern as AttachmentList (plan 0006): the
// changelog route lives under the same /plugins/signalk-wiring/ prefix
// as attachments, so this can 401 for a logged-out visitor too.
function ChangeLog ({ kind, id }) {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const { items: allDevices } = useResourceList('wiringDevices')
  const names = new Map(allDevices.map((d) => [d.id, d.name]))

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`${ROUTES_BASE}/changelog/${kind}/${id}`)
      .then((res) => {
        if (!res.ok) throw new Error(apiErrorMessage(res.status))
        return res.json()
      })
      .then((data) => { if (!cancelled) { setEntries(data); setError(null) } })
      .catch((err) => { if (!cancelled) setError(err.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [kind, id])

  // store.js logs creation as { after: <full row> }, one key, not a
  // per-field {before,after} pair like updates/removes, so it can't go
  // through the same diff-row loop below; showing "created" alone is
  // enough, since the diff there is just "everything," not informative
  // to enumerate.
  const entriesNewestFirst = entries.slice().reverse()

  return html`
    <div class="changelog">
      <${ErrorBanner} message=${error} />
      ${loading && html`<div class="empty-state">Loading history…</div>`}
      ${!loading && entriesNewestFirst.length === 0 && !error && html`
        <div class="empty-state">No history yet.</div>
      `}
      ${entriesNewestFirst.length > 0 && html`
        <ul class="changelog-list">
          ${entriesNewestFirst.map((entry) => {
            // The same words as the Changes tab (plan 0041).
            const d = describeEntry(kind, entry, { names })
            return html`
              <li key=${entry.id}>
                <div class="changelog-entry-head">
                  <span class="changelog-summary">${d.title}</span>
                  <span class="changelog-time">${formatTimestamp(entry.timestamp)}</span>
                </div>
                ${d.lines.length > 0 && html`
                  <ul class="changelog-diff">
                    ${d.lines.map((line, i) => html`<li key=${i}>${line}</li>`)}
                  </ul>
                `}
              </li>
            `
          })}
        </ul>
      `}
    </div>
  `
}

// A new device of a critical-looking type starts with confirm-before-switching
// on, until the user sets the box themselves.
// A type with standard ports (a DC-DC converter, a MultiPlus) fills in its
// terminals while the list is still empty.
function criticalDefault (key, value, values, touched) {
  if (key !== 'type') return null
  const extra = {}
  if (!touched.confirmSwitching) extra.confirmSwitching = isCriticalType(value)
  const preset = terminalPreset(value)
  if (preset && !(values.terminals || []).some((t) => t.name)) extra.terminals = preset.terminals
  return extra
}

// For a new device the Current select follows the type until the user sets it.
function newDeviceDefaults (key, value, values, touched) {
  const extra = criticalDefault(key, value, values, touched) || {}
  if (key === 'type' && !touched.current) extra.current = typeCurrent(value) || ''
  if (key === 'type') Object.assign(extra, typeBatteryFill(value, values, touched))
  return { ...extra, ...(batteryDefaults(key, value, values, touched) || {}) }
}

// The battery form follows: the chemistry fills voltage and usable, the state
// of charge path suggests the time remaining path. Used when adding and editing.
function batteryDefaults (key, value, values, touched) {
  if (key === 'chemistry') return chemistryFill(value, values, touched)
  if (key === 'socPath') return socPathFill(value, values, touched)
  return null
}

const DEVICE_FIELDS = [
  { key: 'name', section: 'basics', label: 'Name', type: 'text', required: true },
  {
    key: 'role', section: 'basics',
    label: 'Role',
    type: 'select',
    options: ROLES.map((r) => ({ value: r.value, label: r.label })),
    defaultValue: 'consumer',
    noBlank: true,
    hint: 'What the device does in the wiring.',
    help: 'Consumer uses power. Source supplies it (solar, shore power, generator, hydro, wind, alternator). Storage is batteries. Distribution is switches, breakers, bus bars and panels. Converter is inverters, chargers and DC-DC. Enclosure is a breaker box, panel or cabinet that holds other devices. Put the specific kind in Type.'
  },
  {
    key: 'type', section: 'basics',
    label: 'Type',
    type: 'deviceType',
    hint: 'The kind of device, such as Solar panel or Bilge pump.',
    help: 'The kind of device, for example Solar panel or Bilge pump. Pick one, or choose Add type for anything not listed.'
  },
  {
    key: 'parentId', section: 'basics',
    label: 'Inside',
    type: 'enclosurePick',
    hint: 'The box, panel or cabinet it sits in, if any.',
    help: 'The breaker box, panel or cabinet this device sits in. A device inside an enclosure is not placed on the floorplan, and its cables show on the enclosure\'s inside schematic. Leave it empty for a device that stands on its own.'
  },
  {
    key: 'zoneId', section: 'basics',
    label: 'Zone',
    type: 'zone',
    hint: 'Where it is, such as salon or aft cabin.',
    help: 'Where it is: an area such as salon or aft cabin. Used for filtering. Put access hints in Notes.'
  },
  {
    key: 'tags', section: 'basics',
    label: 'Tags',
    type: 'tags',
    hint: 'Anything else to group by, comma separated.',
    help: 'Anything else you want to group by, such as an audio zone. Free text, several allowed, separated by commas.'
  },
  {
    key: 'current', section: 'electrical',
    label: 'Current',
    type: 'select',
    options: [{ value: 'ac', label: 'AC' }, { value: 'dc', label: 'DC' }],
    blankLabel: 'Either',
    clearable: true,
    showWhen: (values, ctx) => deviceFieldVisible('current', values, ctx),
    hint: 'AC or DC. Leave on Either for converters.',
    help: 'Whether this device is AC or DC. Cables drawn to it get the matching cable type, and a warning appears when the two ends disagree. Starts from the type (a battery is DC, a shore power inlet AC). Leave it on Either for converters and for devices whose terminals say it already.'
  },
  { key: 'ratedPowerW', section: 'electrical', label: 'Rated power (W)', type: 'number', showWhen: (values, ctx) => deviceFieldVisible('ratedPowerW', values, ctx) },
  {
    key: 'len', section: 'nmea',
    label: 'LEN (load equivalency number)',
    type: 'number',
    clearable: true,
    newDefault: 0,
    showWhen: (values, ctx) => deviceFieldVisible('len', values, ctx),
    hint: 'NMEA 2000 load: 1 LEN is 50 mA.',
    help: 'For an NMEA 2000 device, printed on it or in its manual. 1 LEN is 50 mA. A new device starts at 0. Empty means unknown; the bus checks then say they cannot check.'
  },
  {
    key: 'tripRatingA', section: 'electrical',
    label: 'Trip rating (A)',
    type: 'number',
    clearable: true,
    showWhen: (values, ctx) => deviceFieldVisible('tripRatingA', values, ctx),
    hint: 'Read it off the fuse or breaker.',
    help: 'Read it off the fuse or breaker. A device with a rating protects the circuit it feeds; a switch or bus bar has none and only passes it through.'
  },
  ...[
    ['ratedAcA', 'AC rated current (A)', 'Printed on the device, AC side.', 'Printed on the device, for the AC side. Leave empty for a DC device.'],
    ['ratedAcV', 'AC rated voltage (V)', null],
    ['ratedDcA', 'DC rated current (A)', 'Printed on the device, DC side.', 'Printed on the device, for the DC side. Leave empty for an AC device. The trip rating above is separate: it is what makes a device protect a circuit.'],
    ['ratedDcV', 'DC rated voltage (V)', null]
  ].map(([key, label, hint, help]) => ({
    key,
    label,
    type: 'number',
    clearable: true,
    group: 'Ratings',
    help,
    section: 'electrical',
    showWhen: (values, ctx) => deviceFieldVisible(key, values, ctx),
    ...(hint ? { hint } : {})
  })),
  {
    key: 'chemistry', section: 'electrical',
    label: 'Chemistry',
    type: 'select',
    options: CHEMISTRIES.map((c) => ({ value: c, label: CHEMISTRY_LABELS[c] })),
    blankLabel: 'Either',
    clearable: true,
    showWhen: (values) => batteryFieldVisible('chemistry', values),
    hint: 'Fills in usual voltage and usable share.',
    help: 'Choosing one fills Nominal voltage and Usable (%) with usual values until you set them yourself.'
  },
  {
    key: 'purpose', section: 'electrical',
    label: 'Purpose',
    type: 'select',
    options: PURPOSES.map((p) => ({ value: p, label: PURPOSE_LABELS[p] })),
    blankLabel: 'Not set',
    clearable: true,
    showWhen: (values) => batteryFieldVisible('purpose', values)
  },
  {
    key: 'bankName', section: 'electrical',
    label: 'Bank',
    type: 'text',
    showWhen: (values) => batteryFieldVisible('bankName', values),
    hint: 'Only needed when the wiring does not show the bank.',
    help: 'Batteries with the same bank name are one bank. Left empty, batteries are grouped by their links, and by wiring that joins both their positive and negative sides through fuses, switches or bus bars.'
  },
  {
    key: 'capacityAh', section: 'electrical',
    label: 'Capacity (Ah)',
    type: 'number',
    clearable: true,
    showWhen: (values) => batteryFieldVisible('capacityAh', values),
    hint: 'The amp-hours of this one battery.'
  },
  {
    key: 'usablePercent', section: 'electrical',
    label: 'Usable (%)',
    type: 'number',
    clearable: true,
    showWhen: (values) => batteryFieldVisible('usablePercent', values),
    hint: 'Share of the capacity you plan to use.',
    help: 'How much of the capacity you plan to use, for example 50 for lead-acid and 80 for LiFePO4.'
  },
  {
    key: 'nominalVoltage', section: 'electrical',
    label: 'Nominal voltage (V)',
    type: 'number',
    clearable: true,
    showWhen: (values, ctx) => deviceFieldVisible('nominalVoltage', values, ctx),
    hint: 'The voltage this battery or source supplies. Circuits fed from it take this voltage.'
  },
  {
    key: 'makeModel', section: 'electrical',
    label: 'Make and model',
    type: 'text',
    showWhen: (values) => batteryFieldVisible('makeModel', values)
  },
  {
    key: 'installedOn', section: 'electrical',
    label: 'Installed on',
    type: 'date',
    showWhen: (values) => batteryFieldVisible('installedOn', values)
  },
  {
    key: 'monitorDeviceId', section: 'signalk',
    label: 'Monitored by',
    type: 'devicePick',
    showWhen: (values) => batteryFieldVisible('monitorDeviceId', values),
    hint: 'The shunt or monitor that measures it.',
    help: 'The shunt or battery monitor that measures this battery. Its paths are used when this battery has none of its own.'
  },
  {
    key: 'voltagePath', section: 'signalk',
    label: 'Voltage path',
    type: 'signalkPath',
    placeholder: 'e.g. electrical.batteries.house.voltage',
    showWhen: (values) => batteryFieldVisible('voltagePath', values)
  },
  {
    key: 'currentPath', section: 'signalk',
    label: 'Current path',
    type: 'signalkPath',
    placeholder: 'e.g. electrical.batteries.house.current',
    showWhen: (values) => batteryFieldVisible('currentPath', values)
  },
  {
    key: 'socPath', section: 'signalk',
    label: 'State of charge path',
    type: 'signalkPath',
    placeholder: 'e.g. electrical.batteries.house.capacity.stateOfCharge',
    showWhen: (values) => batteryFieldVisible('socPath', values)
  },
  {
    key: 'timeRemainingPath', section: 'signalk',
    label: 'Time remaining path',
    type: 'signalkPath',
    placeholder: 'e.g. electrical.batteries.house.capacity.timeRemaining',
    showWhen: (values) => batteryFieldVisible('timeRemainingPath', values),
    hint: 'Leave empty if the monitor does not report it.',
    help: 'Suggested from the state of charge path. Leave empty when the monitor does not report it.'
  },
  {
    key: 'powerFactor', section: 'electrical',
    label: 'Power factor',
    type: 'number',
    clearable: true,
    showWhen: (values, ctx) => deviceFieldVisible('powerFactor', values, ctx),
    hint: '0 to 1, for AC load checks.',
    help: 'Between 0 and 1. Applied to the load check on AC circuits; left blank it counts as 1.'
  },
  {
    key: 'terminals', section: 'electrical',
    label: 'Terminals',
    type: 'terminals',
    showWhen: (values, ctx) => deviceFieldVisible('terminals', values, ctx),
    hint: 'Only where they remove ambiguity.',
    help: 'Only needed where they remove ambiguity: a converter (give each terminal the port it belongs to, for example DC in or AC out, or PV in and Battery on an MPPT charger), a battery with several posts, a fuse block.'
  },
  {
    key: 'signalkPath', section: 'signalk',
    label: 'SignalK path',
    type: 'signalkPath',
    placeholder: 'e.g. electrical.switches.anchorLight',
    hint: 'The SignalK data of this device.',
    help: 'For a Shunt, this is where its current readings come from, unless a Meter path is set below.'
  },
  {
    key: 'switchPath', section: 'signalk',
    showWhen: (values, ctx) => deviceFieldVisible('switchPath', values, ctx),
    label: 'Switch path',
    type: 'signalkPath',
    clearable: true,
    placeholder: 'e.g. electrical.switches.bank.0.3.state',
    hint: 'The on or off state the plugin may switch.',
    help: 'Only for a relay, switch or breaker module the plugin may turn on and off, or a device that switches itself. The SignalK path that holds its on or off state. Every consumer fed through it can then be switched from the Live view.'
  },
  {
    key: 'confirmSwitching', section: 'signalk',
    label: 'Confirm before switching',
    type: 'checkbox',
    hint: 'Ask before switching from the app.',
    help: 'Ask "are you sure" before this device (or anything on the same switch) is turned on or off from the app. Starts on for devices that look critical, such as a bilge pump, refrigerator, autopilot, navigation light or windlass. The type is free text, so check it for your own critical devices.'
  },
  {
    key: 'neverRemote', section: 'signalk',
    label: 'Never switch remotely',
    type: 'checkbox',
    hint: 'The app will not switch it.',
    help: 'The app and the calibration refuse to switch this device, and the Live view shows it with a lock. A switch shared with a locked device is locked too, since turning it off would turn the locked device off.'
  },
  {
    key: 'meterPath', section: 'signalk',
    showWhen: (values, ctx) => deviceFieldVisible('meterPath', values, ctx),
    label: 'Meter path',
    type: 'signalkPath',
    clearable: true,
    placeholder: 'e.g. electrical.batteries.shunt.current',
    hint: 'Measures current or power through it.',
    help: 'A SignalK path that measures the current or power through this device: a shunt, a relay channel with a current reading, a battery. Consumers downstream are measured by the nearest meter upstream. A whole-battery meter works but is less accurate, since every other load adds noise.'
  },
  {
    key: 'meterUnit', section: 'signalk',
    showWhen: (values, ctx) => deviceFieldVisible('meterUnit', values, ctx),
    label: 'Meter unit',
    type: 'select',
    options: [{ value: 'A', label: 'Amps (A)' }, { value: 'W', label: 'Watts (W)' }],
    clearable: true,
    hint: 'Watts are better than amps.',
    help: 'Watts are better. With amps the plugin multiplies by the circuit voltage and assumes a power factor of 1, and marks the result as an estimate. Blank counts as amps.'
  },
  ...[
    ['vocV', 'Open-circuit voltage, Voc (V)', 'From the panel label or datasheet, at 25 C.'],
    ['iscA', 'Short-circuit current, Isc (A)', null],
    ['vmpV', 'Voltage at max power, Vmp (V)', null],
    ['impA', 'Current at max power, Imp (A)', null],
    ['vocTempCoeff', 'Voc temperature coefficient (%/C)', 'Negative, typically -0.3.', 'Negative, typically -0.3. Used for the cold voltage of the array. Left empty, -0.30 is assumed.']
  ].map(([key, label, hint, help]) => ({
    key,
    label,
    type: 'number',
    clearable: true,
    group: 'Solar panel',
    help,
    section: 'electrical',
    showWhen: (values) => solarFieldVisible(key, values),
    ...(hint ? { hint } : {})
  })),
  ...[
    ['pvMaxV', 'Maximum PV voltage (V)', 'Printed on the controller.', 'The highest open-circuit voltage the controller accepts, printed on it (for example 150 on a 150/35). The array check compares the cold string voltage with it.'],
    ['pvMaxA', 'Maximum PV input current (A)', 'The PV input current limit from the datasheet.'],
    ['pvMaxW', 'Maximum PV input power (W)', 'Optional. The array check only notes when the panels exceed it.']
  ].map(([key, label, hint, help]) => ({
    key,
    label,
    type: 'number',
    clearable: true,
    section: 'electrical',
    group: 'Solar charge controller',
    showWhen: (values) => solarFieldVisible(key, values),
    hint,
    help
  })),
  ...[
    ['pvVoltagePath', 'PV voltage path', 'e.g. electrical.solar.mppt.panelVoltage'],
    ['pvPowerPath', 'PV power path', 'e.g. electrical.solar.mppt.panelPower']
  ].map(([key, label, placeholder]) => ({
    key,
    label,
    type: 'signalkPath',
    placeholder,
    section: 'signalk',
    group: 'PV paths',
    showWhen: (values) => solarFieldVisible(key, values)
  })),
  {
    key: 'schematicBoxColor', section: 'appearance',
    label: 'Schematic box color',
    type: 'color',
    hint: 'Outline and tint on the schematic.',
    help: 'A hex color such as #2a7fff, or pick one. The box gets this outline and a light tint of it as fill on the schematic. Empty uses the theme color.'
  },
  {
    key: 'schematicIconColor', section: 'appearance',
    label: 'Schematic icon color',
    type: 'color',
    hint: 'Not used yet.',
    help: 'Kept for when icons are drawn in the schematic boxes; nothing uses it yet. Empty uses the theme color.'
  },
  { key: 'posX', section: 'position', label: 'Position x (m, from the transom toward the bow)', type: 'number', step: '0.01' },
  { key: 'posY', section: 'position', label: 'Position y (m, athwartships)', type: 'number', step: '0.01' },
  { key: 'posZ', section: 'position', label: 'Position z (m, height)', type: 'number', step: '0.01' },
  { key: 'notes', section: 'basics', label: 'Notes', type: 'textarea' }
]

// The sections of the device form (plan 0054). Basics and Electrical start open,
// the others only when they hold a value.
const DEVICE_SECTIONS = [
  { id: 'basics', title: 'Basics', open: true },
  { id: 'electrical', title: 'Electrical', open: true },
  { id: 'signalk', title: 'SignalK and switching', revealPaths: true },
  { id: 'nmea', title: 'NMEA 2000' },
  { id: 'appearance', title: 'Appearance' },
  { id: 'position', title: 'Position' }
]

const CONDUIT_FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Galley conduit' },
  {
    key: 'kind',
    label: 'Kind',
    type: 'conduitKind',
    hint: 'What it is: conduit, hose, loom, trunking or cable tray. Pick one, or choose Add kind for anything not listed.'
  },
  { key: 'innerDiameter', label: 'Inner diameter', type: 'number', hint: 'Optional, as a note for now.' },
  { key: 'diameterUnit', label: 'Diameter unit', type: 'select', options: ['mm', 'in'] },
  {
    key: 'zoneId',
    label: 'Zone',
    type: 'zone',
    hint: 'Where it is: an area such as salon or aft cabin. Used for filtering.'
  },
  { key: 'notes', label: 'Notes', type: 'textarea' }
]

// Zone and tag filter for a list. `items` supplies the tags in use.
function ZoneTagFilter ({ items, filter, onChange, withRole = false, children }) {
  const { items: zones } = useResourceList('wiringZones')
  const tags = collectTags(items)
  return html`
    <div class="filter-bar">
      <label class="form-field compact"><span>Zone</span>
        <select value=${filter.zoneId || ''} onChange=${(e) => onChange({ ...filter, zoneId: e.target.value || null })}>
          <option value="">All zones</option>
          <option value=${NO_ZONE}>No zone</option>
          ${zones.map((z) => html`<option value=${z.id} key=${z.id}>${z.name}</option>`)}
        </select>
      </label>
      ${withRole && html`
        <label class="form-field compact"><span>Role</span>
          <select value=${filter.role || ''} onChange=${(e) => onChange({ ...filter, role: e.target.value || null })}>
            <option value="">All roles</option>
            ${ROLES.map((r) => html`<option value=${r.value} key=${r.value}>${r.label}</option>`)}
          </select>
        </label>
      `}
      ${tags.length > 0 && html`
        <label class="form-field compact"><span>Tag</span>
          <select value=${filter.tag || ''} onChange=${(e) => onChange({ ...filter, tag: e.target.value || null })}>
            <option value="">All tags</option>
            ${tags.map((t) => html`<option value=${t} key=${t}>${t}</option>`)}
          </select>
        </label>
      `}
      ${children}
    </div>
  `
}

// Rename, merge and remove zones. A zone in use cannot be removed: merge it
// into another zone or move its items first.
function ZonesManager () {
  const [reloadKey, setReloadKey] = useState(0)
  const [error, setError] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [newName, setNewName] = useState('')
  const [open, setOpen] = useState(() => new Set())
  const toggle = (id) => setOpen((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const { loading, items: zones } = useResourceList('wiringZones', reloadKey)
  const { items: devices } = useResourceList('wiringDevices', reloadKey)
  const { items: wireRuns } = useResourceList('wiringWireRuns', reloadKey)
  const { items: conduits } = useResourceList('wiringConduits', reloadKey)

  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const contentsOf = (zoneId) => zoneContents(zoneId, { devices, wireRuns, conduits })
  const usage = (zoneId) => {
    const c = contentsOf(zoneId)
    return { conduits: c.conduits.length, devices: c.devices.length, wireRuns: c.wireRuns.length }
  }
  const [sort, setSort, sorted] = useSort('zones', {
    name: (z) => z.name,
    devices: (z) => usage(z.id).devices,
    wireRuns: (z) => usage(z.id).wireRuns,
    conduits: (z) => usage(z.id).conduits
  })

  const run = async (fn) => {
    setError(null)
    try { await fn(); setReloadKey((k) => k + 1) } catch (err) { setError(err.message) }
  }

  const clash = (name, ownId) => zones.some((z) => z.id !== ownId && z.name.toLowerCase() === name.trim().toLowerCase())

  const add = () => run(async () => {
    if (!newName.trim()) return
    if (clash(newName)) throw new Error('A zone with that name already exists.')
    await putResource('wiringZones', newId(), { name: newName.trim() })
    setNewName('')
  })

  const rename = (zone) => run(async () => {
    if (!editName.trim()) return
    if (clash(editName, zone.id)) throw new Error('A zone with that name already exists. Merge them instead.')
    await putResource('wiringZones', zone.id, { name: editName.trim() })
    setEditingId(null)
  })

  const merge = (zone, intoId) => run(async () => {
    const into = zones.find((z) => z.id === intoId)
    if (!window.confirm(`Move everything in "${zone.name}" to "${into.name}" and delete "${zone.name}"?`)) return
    const res = await fetch(`${ROUTES_BASE}/zones/${zone.id}/merge?into=${intoId}`, { method: 'POST' })
    if (!res.ok) throw new Error(apiErrorMessage(res.status))
  })

  const remove = (zone) => run(async () => {
    if (!window.confirm(`Delete the zone "${zone.name}"?`)) return
    await deleteResource('wiringZones', zone.id)
  })

  return html`
    <div>
      <p class="meta">
        A zone is the area something is in, such as salon or aft cabin. Each device, cable and conduit has at most one.
        Renaming a zone renames it everywhere.
      </p>
      <${ErrorBanner} message=${error} />
      ${loading && html`<div class="empty-state">Loading zones…</div>`}
      ${!loading && zones.length === 0 && html`<div class="empty-state">No zones yet. Add one below, or from a device form.</div>`}
      ${zones.length > 1 && html`
        <div class="filter-bar">
          <${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'name', label: 'Name' }, { key: 'devices', label: 'Devices' }, { key: 'wireRuns', label: 'Cables' }, { key: 'conduits', label: 'Conduits' }]} />
        </div>
      `}
      ${sorted(zones).map((zone) => {
        const contents = contentsOf(zone.id)
        const u = usage(zone.id)
        const blocked = removeBlockedReason(u, zones.length > 1)
        const expanded = open.has(zone.id)
        const renaming = editingId === zone.id
        const headToggle = () => { if (!renaming) toggle(zone.id) }
        return html`
          <div class="list-item zone-item" key=${zone.id}>
            <div class="zone-main">
              <div class="zone-header" role="button" tabindex="0" aria-expanded=${expanded}
                aria-label=${`${zone.name}, ${expanded ? 'hide' : 'show'} what is in it`}
                onClick=${headToggle}
                onKeyDown=${(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); headToggle() } }}>
                <div class="zone-head">
                  <span class="zone-caret" aria-hidden="true">${expanded ? '▾' : '▸'}</span>
                  <div class="zone-name">${zone.name}</div>
                </div>
                <div class="meta">${plural(u.devices, 'device')}, ${plural(u.wireRuns, 'cable')}, ${plural(u.conduits, 'conduit')}</div>
              </div>
              ${expanded && html`
                <div class="zone-body">
                  ${u.devices + u.wireRuns + u.conduits === 0 && html`<div class="meta">Nothing in this zone yet.</div>`}
                  ${u.devices > 0 && html`
                    <div class="zone-section"><div class="zone-section-title">Devices</div>
                      <ul class="zone-devices">
                        ${contents.devices.map((d) => html`<li key=${d.id}><${DeviceLink} id=${d.id} names=${deviceNameById} devices=${deviceById} /></li>`)}
                      </ul></div>`}
                  ${u.wireRuns > 0 && html`
                    <div class="zone-section"><div class="zone-section-title">Cables</div>
                      <ul class="zone-devices">
                        ${contents.wireRuns.map((w) => html`<li key=${w.id}><${RouteLink} tab="cables" id=${w.id}>${cableTitle(w, deviceNameById)}<//></li>`)}
                      </ul></div>`}
                  ${u.conduits > 0 && html`
                    <div class="zone-section"><div class="zone-section-title">Conduits</div>
                      <ul class="zone-devices">
                        ${contents.conduits.map((c) => html`<li key=${c.id}><${RouteLink} tab="conduits" id=${c.id}>${c.name}<//></li>`)}
                      </ul></div>`}
                  <div class="zone-actions">
                    ${renaming && html`
                      <input type="text" value=${editName} aria-label="Zone name" autofocus
                        onInput=${(e) => setEditName(e.target.value)}
                        onKeyDown=${(e) => { if (e.key === 'Enter') rename(zone); if (e.key === 'Escape') setEditingId(null) }} />
                      <button onClick=${() => rename(zone)}>Save</button>
                      <button onClick=${() => setEditingId(null)}>Cancel</button>`}
                    ${!renaming && html`
                      <button onClick=${() => { setEditingId(zone.id); setEditName(zone.name) }}>Rename</button>
                      ${zones.length > 1 && html`
                        <select value="" aria-label=${`Merge ${zone.name} into another zone`} onChange=${(e) => e.target.value && merge(zone, e.target.value)}>
                          <option value="">Merge into…</option>
                          ${zones.filter((z) => z.id !== zone.id).map((z) => html`<option value=${z.id} key=${z.id}>${z.name}</option>`)}
                        </select>
                      `}
                      <button disabled=${!!blocked} title=${blocked || ''} onClick=${() => remove(zone)}>Remove</button>`}
                  </div>
                  ${!renaming && blocked && html`<div class="meta zone-reason" data-testid="zone-remove-reason">${blocked}</div>`}
                </div>
              `}
            </div>
          </div>
        `
      })}
      <div class="row-actions">
        <input type="text" value=${newName} placeholder="New zone name"
          onInput=${(e) => setNewName(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') add() }} />
        <button onClick=${add}>Add zone</button>
      </div>
    </div>
  `
}

// A device chooser for the ends of a cable: the existing devices, and
// "New device..." to create one on the spot (name and role only; the rest
// can be filled in on the Devices tab).
const NEW_DEVICE = '__new_device__'

function DevicePicker ({ label, hint, value, onChange, devices, onCreated, defaultRole, only, required }) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [role, setRole] = useState(defaultRole || 'consumer')
  const [created, setCreated] = useState([])
  const [error, setError] = useState(null)

  const known = new Map([...created, ...devices].map((d) => [d.id, d]))
  const options = [...known.values()]
    // Cables go to what is inside an enclosure, never to the enclosure.
    .filter((d) => d.status !== 'removed' && (d.role !== 'enclosure' || d.id === value) && (!only || only(d) || d.id === value))
    .sort((a, b) => a.name.localeCompare(b.name))

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setError(null)
    const clash = options.find((d) => d.name.toLowerCase() === trimmed.toLowerCase())
    if (clash) { onChange(clash.id); setAdding(false); setName(''); return }
    try {
      const id = newId()
      await putResource('wiringDevices', id, { name: trimmed, role })
      setCreated((list) => [...list, { id, name: trimmed, role, status: 'active' }])
      if (onCreated) onCreated()
      onChange(id)
      setAdding(false)
      setName('')
    } catch (err) {
      setError(err.message)
    }
  }

  return html`
    <label class="form-field">
      <span>${label}${required ? ' *' : ''}</span>
      <div class="picker-with-icon">
      <${DeviceIcon} device=${!adding && value ? known.get(value) : null} bare=${adding ? { role } : null} size=${20} />
      <select value=${adding ? NEW_DEVICE : value || ''}
        onChange=${(e) => {
          if (e.target.value === NEW_DEVICE) setAdding(true)
          else { setAdding(false); onChange(e.target.value) }
        }}>
        <option value="">Choose a device…</option>
        ${options.map((d) => html`<option value=${d.id} key=${d.id}>${d.name} (${roleLabel(d.role)})</option>`)}
        <option value=${NEW_DEVICE}>New device…</option>
      </select>
      </div>
      ${adding && html`
        <div class="row-actions">
          <input type="text" value=${name} placeholder="Device name" autofocus
            onInput=${(e) => setName(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); create() } }} />
          <select value=${role} onChange=${(e) => setRole(e.target.value)}>
            ${ROLES.filter((r) => r.value !== 'enclosure').map((r) => html`<option value=${r.value} key=${r.value}>${r.label}</option>`)}
          </select>
          <button type="button" onClick=${create}>Create device</button>
        </div>
      `}
      ${error && html`<small class="hint">${error}</small>`}
      ${hint && html`<small class="hint">${hint}</small>`}
    </label>
  `
}

// The cable form (a wire run): DC first, two devices, and the circuit it
// belongs to is worked out from the cables, never entered.
function CableForm ({ cable, prefill, devices, cables, circuits, onDevicesChanged, onSaved, onCancel }) {
  const settings = useSettings()
  const [values, setValues] = useState(() => cable
    ? cableToValues(cable)
    : {
        fromDeviceId: '',
        toDeviceId: '',
        kind: 'both',
        colors: {},
        terminals: {},
        negativeLandingId: defaultNegativeLanding(cables) || '',
        existingConductors: [],
        gauge: '',
        gaugeUnit: preferredGaugeUnit(settings.defaultGaugeUnit),
        quantity: '',
        length: '',
        lengthUnit: settings.defaultLengthUnit,
        cableLabel: '',
        protocol: '',
        zoneId: '',
        tags: [],
        notes: '',
        ...(prefill || {})
      })
  const [tagsText, setTagsText] = useState(() => tagsToText(cable ? cable.tags : (prefill && prefill.tags) || []))
  const [more, setMore] = useState(() => (cable || prefill) ? kindByValue(values.kind).more : false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // Until the user picks a kind themselves, the kind follows the two ends. A
  // cable being edited, or one that arrives with a kind chosen elsewhere
  // (the quick popover), keeps its kind.
  const [kindTouched, setKindTouched] = useState(Boolean(cable || (prefill && prefill.kind)))
  const set = (key, value) => setValues((v) => ({ ...v, [key]: value }))
  const setKind = (kind) => { setKindTouched(true); set('kind', kind) }
  const setLink = (link) => setValues((v) => ({ ...v, link, kind: v.kind === 'custom' ? v.kind : linkKind(link) }))
  const setEnd = (key, id) => {
    const next = { ...values, [key]: id }
    if (!kindTouched && !cable) {
      const from = devices.find((d) => d.id === next.fromDeviceId)
      const to = devices.find((d) => d.id === next.toDeviceId)
      if (from && to) {
        const { kind } = suggestKind(from, '', to, '')
        if (kindByValue(kind).more) setMore(true)
        next.kind = kind
      }
    }
    // Between two batteries a new cable is a parallel link until chosen otherwise.
    const fromEnd = devices.find((d) => d.id === next.fromDeviceId)
    const toEnd = devices.find((d) => d.id === next.toDeviceId)
    if (!cable && linkApplies(fromEnd, toEnd) && !next.link) {
      next.link = 'parallel'
      if (!kindTouched) next.kind = linkKind('parallel')
    }
    setValues(next)
  }
  const setColor = (conductor, value) => setValues((v) => ({ ...v, colors: { ...v.colors, [conductor]: value } }))
  const setTerminal = (conductor, end, value) => setValues((v) => ({
    ...v,
    terminals: { ...v.terminals, [conductor]: { ...(v.terminals[conductor] || {}), [end]: value } }
  }))

  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const fromDevice = deviceById.get(values.fromDeviceId)
  const toDevice = deviceById.get(values.toDeviceId)
  const conductors = values.kind === 'custom'
    ? values.existingConductors.map((c) => c.conductor)
    : kindByValue(values.kind).conductors
  const askTerminals = needsTerminal(fromDevice) || needsTerminal(toDevice)
  const showLink = linkApplies(fromDevice, toDevice)
  const linkWhat = linkSubject(fromDevice, toDevice) === 'panel' ? 'panels' : 'batteries'
  const mismatch = !cable && fromDevice && toDevice ? suggestKind(fromDevice, '', toDevice, '').mismatch : null
  const kinds = CABLE_KINDS.filter((k) => !k.more || more || k.value === values.kind)

  const submit = async (e) => {
    e.preventDefault()
    const message = validateCable(values) ||
      (values.kind === 'both' && !values.negativeLandingId ? 'Choose where the negative lands at the supply end.' : null)
    if (message) { setError(message); return }
    setSaving(true)
    setError(null)
    try {
      const link = resolveLink(values, fromDevice, toDevice, cable && cable.link)
      await onSaved(buildCablePayload({ ...values, tags: parseTags(tagsText), link }, { defaults: !cable }), cable ? cable.id : newId())
      rememberGaugeUnit(values.gaugeUnit)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  const here = cable ? circuitsOfCable(cable.id, circuits) : []

  return html`
    <form class="inline-form cable-form" onSubmit=${submit}>
      <${ErrorBanner} message=${error} />
      <${DevicePicker} label="From (supply side)" required=${true} value=${values.fromDeviceId}
        onChange=${(v) => setEnd('fromDeviceId', v)} devices=${devices} onCreated=${onDevicesChanged}
        defaultRole="distribution"
        hint="The side the power comes from: a fuse, breaker, bus bar, battery or source." />
      <${DevicePicker} label="To (load side)" required=${true} value=${values.toDeviceId}
        onChange=${(v) => setEnd('toDeviceId', v)} devices=${devices} onCreated=${onDevicesChanged}
        defaultRole="consumer" />

      ${showLink && html`
        <div class="form-field" data-testid="link-choice">
          <span>Link between the ${linkWhat}</span>
          <div class="kind-choice">
            ${LINK_CHOICES.map((l) => html`
              <label key=${l.value} class="radio-chip">
                <input type="radio" name="cable-link" value=${l.value} checked=${(values.link || 'parallel') === l.value}
                  onChange=${() => setLink(l.value)} />
                ${l.label}
              </label>
            `)}
          </div>
          <small class="hint">${linkWhat === 'panels' ? 'Parallel joins positive and negative and makes strings side by side, adding their currents. Series is a single positive conductor between two panels and adds their voltages.' : 'Parallel joins positive and negative and makes one bigger bank. Series is a single positive conductor between two batteries and adds their voltages.'}</small>
        </div>
      `}
      <div class="form-field">
        <span>Conductors</span>
        ${mismatch && html`<div class="warning-banner" data-testid="current-mismatch">${mismatchText(mismatch, fromDevice, toDevice)}</div>`}
        <div class="kind-choice">
          ${kinds.map((k) => html`
            <label key=${k.value} class="radio-chip">
              <input type="radio" name="cable-kind" value=${k.value} checked=${values.kind === k.value}
                onChange=${() => setKind(k.value)} />
              ${k.label}
            </label>
          `)}
          ${values.kind === 'custom' && html`<span class="meta">Custom: ${conductors.join(', ')}</span>`}
          ${!more && html`<button type="button" class="link-btn" onClick=${() => setMore(true)}>More (AC, earth)…</button>`}
        </div>
      </div>

      ${values.kind === 'both' && html`
        <${DevicePicker} label="Negative lands on at the supply end" required=${true}
          value=${values.negativeLandingId} onChange=${(v) => set('negativeLandingId', v)}
          devices=${devices} onCreated=${onDevicesChanged} defaultRole="distribution"
          only=${(d) => negativeLandingCandidates([d]).length > 0}
          hint="A negative bus bar or a battery post. It starts as the last one you used." />
      `}

      ${conductors.map((conductor) => html`
        <label class="form-field" key=${conductor}>
          <span>Colour: ${CONDUCTOR_LABELS[conductor]}</span>
          <input type="text" value=${values.colors[conductor] ?? (cable ? '' : defaultColorFor(conductor))}
            placeholder=${colorPlaceholder(settings.convention)}
            onInput=${(e) => setColor(conductor, e.target.value)} />
        </label>
      `)}

      ${askTerminals && conductors.map((conductor) => html`
        <div class="form-field" key=${'t-' + conductor}>
          <span>Terminals: ${CONDUCTOR_LABELS[conductor]}</span>
          <div class="row-actions">
            ${needsTerminal(fromDevice) && html`
              <select value=${(values.terminals[conductor] || {}).from || ''}
                onChange=${(e) => setTerminal(conductor, 'from', e.target.value)}>
                <option value="">${fromDevice.name}: terminal…</option>
                ${terminalOptions(fromDevice, conductor).map((t) => html`<option value=${t.name} key=${t.name}>${terminalLabel(t)}</option>`)}
              </select>
            `}
            ${needsTerminal(toDevice) && html`
              <select value=${(values.terminals[conductor] || {}).to || ''}
                onChange=${(e) => setTerminal(conductor, 'to', e.target.value)}>
                <option value="">${toDevice.name}: terminal…</option>
                ${terminalOptions(toDevice, conductor).map((t) => html`<option value=${t.name} key=${t.name}>${terminalLabel(t)}</option>`)}
              </select>
            `}
          </div>
          <small class="hint">Needed on a converter, so the circuit on each side is known, and on a device with several terminals.</small>
        </div>
      `)}

      <div class="form-field">
        <span>Gauge</span>
        <div class="row-actions">
          <${GaugeField} value=${values.gauge} unit=${values.gaugeUnit}
            onValue=${(v) => set('gauge', v)} onUnit=${(u) => set('gaugeUnit', u)} />
        </div>
      </div>
      <label class="form-field"><span>Quantity</span>
        <input type="number" min="1" max="99" step="1" placeholder="1" value=${values.quantity ?? ''} data-testid="cable-quantity" onInput=${(e) => set('quantity', e.target.value)} />
        <small class="hint">Parallel runs of this gauge and length, for each conductor: 2 for a positive made of two cables.</small>
      </label>
      <div class="form-field">
        <span>Length</span>
        <div class="row-actions">
          <input type="number" step="any" value=${values.length} onInput=${(e) => set('length', e.target.value)} />
          <select value=${values.lengthUnit} onChange=${(e) => set('lengthUnit', e.target.value)}>
            <option value="">-</option><option value="m">m</option><option value="ft">ft</option>
          </select>
        </div>
      </div>
      <label class="form-field"><span>Cable label</span>
        <input type="text" value=${values.cableLabel} onInput=${(e) => set('cableLabel', e.target.value)} />
      </label>
      <label class="form-field"><span>Protocol</span>
        <select value=${values.protocol || ''} data-testid="cable-protocol" onChange=${(e) => set('protocol', e.target.value)}>
          <option value="">None</option>
          ${PROTOCOLS.map((p) => html`<option value=${p.value} key=${p.value}>${p.label}</option>`)}
        </select>
        <small class="hint">A label for signal cables: it colours the cable on schematics${floorplanShown() ? ' and the floorplan' : ''}. A bus with taps is better recorded on the Buses tab.</small>
      </label>
      <label class="form-field"><span>Zone</span>
        <${ZoneField} value=${values.zoneId} onChange=${(v) => set('zoneId', v)} />
        <small class="hint">Where it is: an area such as salon or aft cabin. Used for filtering.</small>
      </label>
      <label class="form-field"><span>Tags</span>
        <input type="text" value=${tagsText} placeholder="e.g. audio: main, audio: cockpit"
          onInput=${(e) => setTagsText(e.target.value)} />
      </label>
      <label class="form-field"><span>Notes</span>
        <textarea value=${values.notes} onInput=${(e) => set('notes', e.target.value)}></textarea>
      </label>

      <div class="derived-circuit">
        <strong>Circuit</strong>
        ${!cable && html`<div class="meta">Worked out from the cables when you save. It needs no setup.</div>`}
        ${cable && here.length === 0 && html`<div class="meta">This cable is not part of a circuit yet (check both ends are set).</div>`}
        ${here.length > 0 && html`<${CircuitLines} here=${here} />`}
      </div>

      <div class="form-actions">
        <button type="submit" disabled=${saving}>${saving ? 'Saving…' : cable ? 'Save' : 'Add cable'}</button>
        <button type="button" onClick=${onCancel} disabled=${saving}>Cancel</button>
      </div>
    </form>
  `
}

// Change the same properties on several cables at once. Blank fields leave
// each cable as it is; tags are added to each cable's own.
function BulkCableForm ({ cables, deviceNameById, onDone, onCancel }) {
  const [values, setValues] = useState({ gauge: '', gaugeUnit: '', quantity: '', length: '', lengthUnit: '', cableLabel: '', zoneId: '', clearZone: false })
  const [tagsText, setTagsText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const set = (key, value) => setValues((v) => ({ ...v, [key]: value }))
  const addTags = parseTags(tagsText)
  const anything = Object.keys(buildBulkPayload({ ...values, addTags }, {})).length > 0

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const failed = []
    for (const cable of cables) {
      const payload = buildBulkPayload({ ...values, addTags }, cable)
      if (Object.keys(payload).length === 0) continue
      try {
        await putResource('wiringWireRuns', cable.id, payload)
      } catch (err) {
        failed.push(`${cableTitle(cable, deviceNameById)}: ${err.message}`)
      }
    }
    setSaving(false)
    if (failed.length > 0) setError(`${failed.length} of ${cables.length} cables could not be saved. ${failed.join('; ')}`)
    else onDone(`Changed ${cables.length} cable${cables.length === 1 ? '' : 's'}.`)
  }

  return html`
    <form class="inline-form" onSubmit=${submit}>
      <strong>Change ${cables.length} selected cable${cables.length === 1 ? '' : 's'}</strong>
      <p class="meta">Only the fields you fill in are changed. Empty fields leave every cable as it is.</p>
      <${ErrorBanner} message=${error} />
      <div class="form-field">
        <span>Gauge</span>
        <div class="row-actions">
          <${GaugeField} value=${values.gauge} unit=${values.gaugeUnit} noneLabel="(unchanged)"
            onValue=${(v) => set('gauge', v)} onUnit=${(u) => set('gaugeUnit', u)} />
        </div>
      </div>
      <label class="form-field"><span>Quantity</span>
        <input type="number" min="1" max="99" step="1" placeholder="(unchanged)" value=${values.quantity} onInput=${(e) => set('quantity', e.target.value)} />
      </label>
      <div class="form-field">
        <span>Length</span>
        <div class="row-actions">
          <input type="number" step="any" value=${values.length} onInput=${(e) => set('length', e.target.value)} />
          <select value=${values.lengthUnit} onChange=${(e) => set('lengthUnit', e.target.value)}>
            <option value="">(unchanged)</option><option value="m">m</option><option value="ft">ft</option>
          </select>
        </div>
      </div>
      <label class="form-field"><span>Cable label</span>
        <input type="text" value=${values.cableLabel} onInput=${(e) => set('cableLabel', e.target.value)} />
      </label>
      <label class="form-field"><span>Zone</span>
        <${ZoneField} value=${values.zoneId} onChange=${(v) => { set('zoneId', v); if (v) set('clearZone', false) }} />
        <small class="hint">Leave empty to keep each cable's zone.</small>
      </label>
      <label class="form-field"><span>Clear the zone</span>
        <input type="checkbox" class="checkbox-input" checked=${values.clearZone}
          onChange=${(e) => setValues((v) => ({ ...v, clearZone: e.target.checked, zoneId: e.target.checked ? '' : v.zoneId }))} />
      </label>
      <label class="form-field"><span>Add tags</span>
        <input type="text" value=${tagsText} placeholder="e.g. audio: main"
          onInput=${(e) => setTagsText(e.target.value)} />
        <small class="hint">Added to each cable's tags; existing tags stay.</small>
      </label>
      <div class="form-actions">
        <button type="submit" disabled=${saving || !anything}>${saving ? 'Saving…' : `Change ${cables.length} cable${cables.length === 1 ? '' : 's'}`}</button>
        <button type="button" onClick=${onCancel} disabled=${saving}>Cancel</button>
      </div>
    </form>
  `
}

// Small line icon for the row's Edit button (24x24, drawn with the current text colour).
const ROW_ICONS = {
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>'
}

function IconButton ({ icon, label, onClick, active, disabled }) {
  return html`
    <button class=${active ? 'icon-btn active' : 'icon-btn'} title=${label} aria-label=${label}
      onClick=${onClick} disabled=${disabled}
      dangerouslySetInnerHTML=${{ __html: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ROW_ICONS[icon]}</svg>` }}></button>
  `
}

// Whether a CSS media query matches, following changes.
function useMedia (query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

function CablesList () {
  const phone = useMedia('(max-width: 699px)')
  const undo = useUndo()
  const settings = useSettings()
  const [reloadKey, setReloadKey] = useState(0)
  const [devKey, setDevKey] = useState(0)
  const [form, setForm] = useState(null) // null | 'create' | cable being edited
  const [showImport, setShowImport] = useState(false)
  const [notice, setNotice] = useState(null)
  const [attachmentsId, setAttachmentsId] = useState(null)
  const [historyId, setHistoryId] = useState(null)
  const [filter, setFilter] = useState({})
  const [query, setQuery] = useState('')
  const [showRemoved, setShowRemoved] = useShowRemoved('cables')
  const [picked, setPicked] = useState(() => new Set())
  const [bulk, setBulk] = useState(false)
  const { loading, error, retry, items: cables } = useResourceList('wiringWireRuns', reloadKey)
  const { items: devices } = useResourceList('wiringDevices', devKey)
  const { items: circuits } = useResourceList('wiringCircuits', reloadKey)
  const { items: conduits } = useResourceList('wiringConduits')
  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const conduitNameById = new Map(conduits.map((c) => [c.id, c.name]))
  // The cable checks (plan 0034), rated values only: this tab has no live data.
  const checks = checkAll({ cables, circuits, devices, conduits, limits: limitsFrom(settings) })
  const [checkOpen, setCheckOpen] = useState(null) // { id, anchor }
  const endNames = (c) => [deviceNameById.get(c.fromDeviceId), deviceNameById.get(c.toDeviceId)]
  const VERDICT_RANK = { fail: 0, warning: 1, cannot: 2, ok: 3, exempt: 4 }
  const [sort, setSort, sorted] = useSort('cables', {
    from: (c) => deviceNameById.get(c.fromDeviceId),
    to: (c) => deviceNameById.get(c.toDeviceId),
    cable: (c) => c.cableLabel,
    conduits: (c) => (c.conduitIds || []).map((id) => conduitNameById.get(id) || '').join(' > '),
    gauge: (c) => { const area = cableAreaMm2(c.gauge, c.gaugeUnit); return area === null ? null : area * runCount(c.quantity) },
    length: (c) => lengthMetres(c.length, c.lengthUnit),
    zone: (c) => c.zone,
    checks: (c) => { const r = checks.get(c.id); return r ? VERDICT_RANK[r.verdict] : undefined },
    status: (c) => c.status
  })
  const visible = sorted(cables.filter((c) =>
    matchesFilter(c, filter) && matchesRemoved(c, showRemoved) && matchesSearch(c, query, endNames(c))))
  const removedCount = cables.filter((c) => c.status === 'removed').length
  const hidden = hiddenColumns(visible, { circuitsOf: (c) => circuitsOfCable(c.id, circuits), resultOf: (c) => checks.get(c.id) })
  const show = (key) => !hidden.has(key)
  const pickedCables = cables.filter((c) => picked.has(c.id))
  const allVisiblePicked = visible.length > 0 && visible.every((c) => picked.has(c.id))
  const togglePicked = (id) => setPicked((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAllVisible = () => setPicked((prev) => {
    const next = new Set(prev)
    for (const c of visible) {
      if (allVisiblePicked) next.delete(c.id)
      else next.add(c.id)
    }
    return next
  })

  const save = async (payload, id) => {
    await putResource('wiringWireRuns', id, payload)
    const fresh = await fetchResourceMap('wiringCircuits')
    const mine = circuitsOfCable(id, Object.values(fresh))
    setNotice(mine.length === 0
      ? 'Saved. The cable is not part of a circuit yet.'
      : `Saved. ${mine.map(({ circuit }) => circuitSummaryLine(circuit)).join('; ')}`)
    setForm(null)
    setReloadKey((k) => k + 1)
  }

  const purgeCable = async (cable) => {
    const name = cableTitle(cable, deviceNameById)
    if (!window.confirm(`Delete "${name}" permanently? Its history and attachments are erased too, and this cannot be undone.`)) return
    try {
      const res = await fetch(`${ROUTES_BASE}/cables/${cable.id}/purge`, { method: 'DELETE' })
      if (!res.ok) throw new Error(apiErrorMessage(res.status))
      setPicked((prev) => { const next = new Set(prev); next.delete(cable.id); return next })
      setNotice(`Deleted "${name}" permanently.`)
      setReloadKey((k) => k + 1)
    } catch (err) {
      setNotice(`Could not delete the cable: ${err.message}`)
    }
  }

  const removeCable = async (cable) => {
    if (!confirmRemove(cableTitle(cable, deviceNameById))) return
    const title = cableTitle(cable, deviceNameById)
    await deleteResource('wiringWireRuns', cable.id)
    setReloadKey((k) => k + 1)
    undo.offer({
      message: `Cable "${title}" removed.`,
      onUndo: async () => { await restoreResource('wiringWireRuns', cable.id); setReloadKey((k) => k + 1) }
    })
  }

  const editCable = (cable) => { setNotice(null); setForm(cable) }
  const menuItems = (cable) => [
    { label: 'Duplicate', onClick: () => { setNotice(null); setForm({ duplicateOf: cable }) } },
    cable.status !== 'removed'
      ? { label: 'Remove', onClick: () => removeCable(cable) }
      : { label: 'Delete permanently', onClick: () => purgeCable(cable) },
    { label: attachmentsId === cable.id ? 'Hide attachments' : 'Attachments', onClick: () => setAttachmentsId(attachmentsId === cable.id ? null : cable.id) },
    { label: historyId === cable.id ? 'Hide history' : 'History', onClick: () => setHistoryId(historyId === cable.id ? null : cable.id) }
  ]
  const pickBox = (cable) => html`<input type="checkbox" class="checkbox-input" aria-label="Select cable" checked=${picked.has(cable.id)} onChange=${() => togglePicked(cable.id)} />`
  const protocolBadge = (cable) => cable.protocol && html` <span class=${`badge proto-badge p-${cable.protocol}`} data-testid="protocol-badge">${protocolLabel(cable.protocol)}</span>`
  const circuitNames = (here) => html`<${MoreList} items=${here} separator=${', '} render=${({ circuit }) => circuit.name} />`
  const checkBadges = (cable) => html`<${CheckBadges} result=${checks.get(cable.id)} onOpen=${(anchor) => setCheckOpen({ id: cable.id, anchor })} />`

  if (showImport) {
    return html`
      <${CsvImport}
        onDone=${() => { setShowImport(false); setReloadKey((k) => k + 1); setDevKey((k) => k + 1) }}
        onCancel=${() => setShowImport(false)}
      />
    `
  }

  return html`
    <div>
      <p class="meta">
        A cable runs from the supply side to the load side. Circuits are worked out from the cables
        and listed on the Circuits tab.
      </p>
      <div class="list-header">
        <button onClick=${() => { setNotice(null); setForm(form ? null : 'create') }}>${form ? 'Cancel' : '+ New cable'}</button>
        <button onClick=${() => setShowImport(true)}>Import CSV</button>
      </div>
      ${notice && html`<div class="notice">${notice}</div>`}
      ${pickedCables.length > 0 && !bulk && html`
        <div class="list-header">
          <span>${pickedCables.length} selected</span>
          <button onClick=${() => { setNotice(null); setForm(null); setBulk(true) }}>Change selected…</button>
          <button onClick=${() => setPicked(new Set())}>Clear selection</button>
        </div>
      `}
      ${bulk && pickedCables.length > 0 && html`
        <${BulkCableForm}
          cables=${pickedCables}
          deviceNameById=${deviceNameById}
          onDone=${(msg) => { setBulk(false); setPicked(new Set()); setNotice(msg); setReloadKey((k) => k + 1) }}
          onCancel=${() => setBulk(false)}
        />
      `}
      ${form && html`
        <${CableForm}
          key=${`${settings.defaultGaugeUnit}/${settings.defaultLengthUnit}/${form === 'create' ? 'new' : form.duplicateOf ? 'copy-' + form.duplicateOf.id : form.id}`}
          cable=${form === 'create' || form.duplicateOf ? null : form}
          prefill=${form !== 'create' && form.duplicateOf ? duplicateCablePrefill(cableToValues(form.duplicateOf)) : null}
          devices=${devices}
          cables=${cables}
          circuits=${circuits}
          onDevicesChanged=${() => setDevKey((k) => k + 1)}
          onSaved=${save}
          onCancel=${() => setForm(null)}
        />
      `}
      ${loading && html`<div class="empty-state">Loading cables…</div>`}
      <${LoadError} message=${error} what="cables" onRetry=${retry} />
      ${!loading && !error && cables.length === 0 && html`<div class="empty-state">No cables recorded yet.</div>`}
      ${cables.length > 0 && html`
        <${ZoneTagFilter} items=${cables} filter=${filter} onChange=${setFilter}>
          <${ListControls} query=${query} onQuery=${setQuery} showRemoved=${showRemoved} onShowRemoved=${setShowRemoved}
            removedCount=${removedCount} label="Name, label, zone, tag" />
          ${phone && html`<${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'from', label: 'From' }, { key: 'to', label: 'To' }, { key: 'cable', label: 'Cable' }, { key: 'conduits', label: 'Conduits' }, { key: 'gauge', label: 'Gauge' }, { key: 'length', label: 'Length' }, { key: 'zone', label: 'Zone' }, { key: 'checks', label: 'Checks' }, { key: 'status', label: 'Status' }]} />`}
        <//>
      `}
      ${cables.length > 0 && visible.length === 0 && html`<div class="empty-state">No cables match.</div>`}
      ${visible.length > 0 && !phone && html`
        <div class="table-scroll">
        <table class="cables-table">
          <thead>
            <tr><th><input type="checkbox" class="checkbox-input" title="Select all shown" checked=${allVisiblePicked} onChange=${toggleAllVisible} /></th><${SortHeader} label="From" k="from" sort=${sort} onSort=${setSort} /><${SortHeader} label="To" k="to" sort=${sort} onSort=${setSort} /><th>Conductors</th><${SortHeader} label="Cable" k="cable" sort=${sort} onSort=${setSort} />${show('conduits') && html`<${SortHeader} label="Conduits" k="conduits" sort=${sort} onSort=${setSort} />`}${show('gauge') && html`<${SortHeader} label="Gauge" k="gauge" sort=${sort} onSort=${setSort} />`}${show('length') && html`<${SortHeader} label="Length" k="length" sort=${sort} onSort=${setSort} />`}${show('zone') && html`<${SortHeader} label="Zone" k="zone" sort=${sort} onSort=${setSort} />`}${show('circuit') && html`<th>Circuit</th>`}${show('checks') && html`<${SortHeader} label="Checks" k="checks" sort=${sort} onSort=${setSort} />`}${show('status') && html`<${SortHeader} label="Status" k="status" sort=${sort} onSort=${setSort} />`}<th></th></tr>
          </thead>
          <tbody>
            ${visible.flatMap((cable) => {
              const here = circuitsOfCable(cable.id, circuits)
              const rows = [html`
                <tr key=${cable.id}>
                  <td>${pickBox(cable)}</td>
                  <td><${DeviceLink} id=${cable.fromDeviceId} names=${deviceNameById} devices=${deviceById} /></td>
                  <td><${DeviceLink} id=${cable.toDeviceId} names=${deviceNameById} devices=${deviceById} /></td>
                  <td>${(cable.conductors || []).length === 0 ? 'Positive' : cable.conductors.map((c) => CONDUCTOR_LABELS[c.conductor] + (c.color ? ` (${c.color})` : '')).join(', ')}${cable.link ? html` <span class="badge link-badge" data-testid="link-badge">${cable.link}</span>` : ''}</td>
                  <td><${RouteLink} tab="cables" id=${cable.id}>${cable.cableLabel || 'Open'}<//>${protocolBadge(cable)}</td>
                  ${show('conduits') && html`<td>${(cable.conduitIds || []).map((id) => conduitNameById.get(id) || '?').join(' > ') || '-'}</td>`}
                  ${show('gauge') && html`<td>${formatGauge(cable.gauge, cable.gaugeUnit, cable.quantity)}</td>`}
                  ${show('length') && html`<td>${cable.length ? `${cable.length} ${cable.lengthUnit || ''}` : '-'}</td>`}
                  ${show('zone') && html`<td>${cable.zone || '-'}${(cable.tags || []).length ? html`<div class="meta">${cable.tags.join(', ')}</div>` : ''}</td>`}
                  ${show('circuit') && html`<td>${here.length ? circuitNames(here) : '-'}</td>`}
                  ${show('checks') && html`<td class="check-cell">${checkBadges(cable)}</td>`}
                  ${show('status') && html`<td><${StatusBadge} status=${cable.status} /></td>`}
                  <td class="actions-cell"><div class="row-actions">
                    <${IconButton} icon="edit" label="Edit" onClick=${() => editCable(cable)} />
                    <${RowMenu} label="More actions" items=${menuItems(cable)} />
                  </div></td>
                </tr>
              `]
              const span = 6 + ['conduits', 'gauge', 'length', 'zone', 'circuit', 'checks', 'status'].filter(show).length
              if (attachmentsId === cable.id) {
                rows.push(html`<tr key="${cable.id}-attachments"><td colspan=${span}><${AttachmentList} ownerType="wireRun" ownerId=${cable.id} /></td></tr>`)
              }
              if (historyId === cable.id) {
                rows.push(html`<tr key="${cable.id}-history"><td colspan=${span}><${ChangeLog} kind="wireRun" id=${cable.id} /></td></tr>`)
              }
              return rows
            })}
          </tbody>
        </table>
        </div>
      `}
      ${visible.length > 0 && phone && html`
        <div class="cable-cards">
          <label class="check-inline cable-select-all">
            <input type="checkbox" class="checkbox-input" checked=${allVisiblePicked} onChange=${toggleAllVisible} />
            Select all shown
          </label>
          ${visible.map((cable) => {
            const here = circuitsOfCable(cable.id, circuits)
            const facts = [
              cable.gauge || cable.quantity > 1 ? formatGauge(cable.gauge, cable.gaugeUnit, cable.quantity) : null,
              cable.length ? `${cable.length} ${cable.lengthUnit || ''}` : null,
              cable.zone, (cable.tags || []).join(', ')
            ].filter(Boolean)
            return html`
              <div class="card cable-card" key=${cable.id} data-testid="cable-card">
                <div class="cable-card-head">
                  ${pickBox(cable)}
                  <div class="cable-card-title">
                    <${RouteLink} tab="cables" id=${cable.id}>${cableTitle(cable, deviceNameById)}<//>${protocolBadge(cable)}
                    ${cable.link && html` <span class="badge link-badge" data-testid="link-badge">${cable.link}</span>`}
                    ${cable.status !== 'active' && html` <${StatusBadge} status=${cable.status} />`}
                  </div>
                  <${RowMenu} label="Actions" items=${[{ label: 'Edit', onClick: () => editCable(cable) }, ...menuItems(cable)]} />
                </div>
                <div class="cable-card-ends">
                  <${DeviceLink} id=${cable.fromDeviceId} names=${deviceNameById} devices=${deviceById} />
                  <span class="meta">to</span>
                  <${DeviceLink} id=${cable.toDeviceId} names=${deviceNameById} devices=${deviceById} />
                </div>
                <div class="cable-card-facts meta">
                  ${facts.join(' | ')}${here.length ? html`${facts.length ? ' | ' : ''}${circuitNames(here)}` : ''}
                </div>
                ${checkBadges(cable)}
                ${attachmentsId === cable.id && html`<${AttachmentList} ownerType="wireRun" ownerId=${cable.id} />`}
                ${historyId === cable.id && html`<${ChangeLog} kind="wireRun" id=${cable.id} />`}
              </div>
            `
          })}
        </div>
      `}
      ${checkOpen && checks.get(checkOpen.id) && html`
        <${CheckPopover} result=${checks.get(checkOpen.id)} anchor=${checkOpen.anchor}
          title=${cableTitle(cables.find((c) => c.id === checkOpen.id) || {}, deviceNameById)}
          onClose=${() => setCheckOpen(null)} />
      `}
    </div>
  `
}

// Labelled facts of a record, in a grid; a row without a value is left out.
function Facts ({ rows }) {
  return html`
    <dl class="facts">
      ${rows.filter(([, value]) => value).map(([label, value, testId]) => html`
        <div class="fact" key=${label} data-testid=${testId}><dt>${label}</dt><dd>${value}</dd></div>
      `)}
    </dl>
  `
}

// History behind a button at the foot of a page.
function HistorySection ({ kind, id }) {
  const [show, setShow] = useState(false)
  return html`
    <h3>History</h3>
    <div class="row-actions"><button onClick=${() => setShow((v) => !v)}>${show ? 'Hide history' : 'Show history'}</button></div>
    ${show && html`<${ChangeLog} kind=${kind} id=${id} />`}
  `
}

// The page of one cable (plan 0052).
function CableDetail ({ cableId, onBack, onNotFound = () => {} }) {
  const undo = useUndo()
  const settings = useSettings()
  const [cable, setCable] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [devKey, setDevKey] = useState(0)
  const [form, setForm] = useState(null) // null | 'edit' | 'duplicate'
  const { items: cables } = useResourceList('wiringWireRuns', reloadKey)
  const { items: devices } = useResourceList('wiringDevices', devKey)
  const { items: circuits } = useResourceList('wiringCircuits', reloadKey)
  const { items: conduits } = useResourceList('wiringConduits')
  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const deviceById = new Map(devices.map((d) => [d.id, d]))

  useEffect(() => {
    let cancelled = false
    fetchResource('wiringWireRuns', cableId)
      .then((data) => { if (!cancelled) setCable(data) })
      .catch((err) => { if (cancelled) return; if (err.status) onNotFound(); else setError(err.message) })
    return () => { cancelled = true }
  }, [cableId, reloadKey])

  const save = async (payload, id) => {
    await putResource('wiringWireRuns', id, payload)
    setForm(null)
    if (id === cableId) setReloadKey((k) => k + 1)
    else window.location.hash = hashForState({ tab: 'cables', id })
  }
  const remove = async () => {
    const title = cableTitle(cable, deviceNameById)
    if (!confirmRemove(title)) return
    await deleteResource('wiringWireRuns', cableId)
    onBack() // leaving the page first: it would otherwise finish the message below
    undo.offer({ message: `Cable "${title}" removed.`, onUndo: () => restoreResource('wiringWireRuns', cableId) })
  }
  const purge = async () => {
    const title = cableTitle(cable, deviceNameById)
    if (!window.confirm(`Delete "${title}" permanently? Its history and attachments are erased too, and this cannot be undone.`)) return
    try {
      const res = await fetch(`${ROUTES_BASE}/cables/${cableId}/purge`, { method: 'DELETE' })
      if (!res.ok) throw new Error(apiErrorMessage(res.status))
      onBack()
      toast(`Deleted "${title}" permanently.`)
    } catch (err) {
      setError(`Could not delete the cable: ${err.message}`)
    }
  }

  const end = (deviceId, terminalKey) => {
    const names = [...new Set((cable.conductors || []).map((c) => c[terminalKey]).filter(Boolean))]
    return html`<${DeviceLink} id=${deviceId} names=${deviceNameById} devices=${deviceById} />${names.length ? ` (${names.join(', ')})` : ''}`
  }
  const here = cable ? circuitsOfCable(cable.id, circuits) : []
  const result = cable ? checkAll({ cables, circuits, devices, conduits, limits: limitsFrom(settings) }).get(cable.id) : null
  const conduitById = new Map(conduits.map((c) => [c.id, c]))
  const loaded = cable && devices.length > 0

  return html`
    <div data-testid="cable-page">
      <${BackLink} onClick=${onBack}>Back to cables<//>
      <${ErrorBanner} message=${error} />
      ${loaded && !form && html`
        <div class="card">
          <h2>${cableTitle(cable, deviceNameById)} <${StatusBadge} status=${cable.status} /></h2>
          <${Facts} rows=${[
            ['From', end(cable.fromDeviceId, 'fromTerminal')],
            ['To', end(cable.toDeviceId, 'toTerminal')],
            ['Conductors', (cable.conductors || []).length === 0 ? 'Positive' : cable.conductors.map((c) => CONDUCTOR_LABELS[c.conductor] + (c.color ? ` (${c.color})` : '')).join(', ')],
            ['Protocol', cable.protocol && protocolLabel(cable.protocol)],
            ['Link', cable.link],
            ['Gauge', cable.gauge || cable.quantity > 1 ? formatGauge(cable.gauge, cable.gaugeUnit, cable.quantity) : 'not recorded'],
            ['Length', cable.length ? `${cable.length} ${cable.lengthUnit || ''}` : 'not recorded'],
            ['Conduits', (cable.conduitIds || []).length > 0 && html`${cable.conduitIds.map((id, i) => html`${i > 0 ? ' > ' : ''}${conduitById.has(id) ? html`<${RouteLink} tab="conduits" id=${id}>${conduitById.get(id).name}<//>` : '?'}`)}`],
            ['Circuit', here.length ? html`${here.map(({ circuit, via }, i) => html`<div key=${circuit.id}><${RouteLink} tab="circuits" id=${circuit.id}>${circuit.name}<//>: ${circuitFacts(circuit)}${via === 'return' ? ' (negative return)' : ''}</div>`)}` : 'not part of a circuit'],
            ['Zone', cable.zone],
            ['Tags', (cable.tags || []).join(', ')],
            ['Notes', cable.notes]
          ]} />
          <div class="row-actions">
            <button onClick=${() => setForm('edit')}>Edit</button>
            <button onClick=${() => setForm('duplicate')}>Duplicate</button>
            ${cable.status !== 'removed' && html`<button onClick=${remove}>Remove</button>`}
            ${cable.status === 'removed' && html`<button onClick=${purge}>Delete permanently</button>`}
          </div>
        </div>
      `}
      ${loaded && form && html`
        <${CableForm}
          key=${form}
          cable=${form === 'edit' ? cable : null}
          prefill=${form === 'duplicate' ? duplicateCablePrefill(cableToValues(cable)) : null}
          devices=${devices}
          cables=${cables}
          circuits=${circuits}
          onDevicesChanged=${() => setDevKey((k) => k + 1)}
          onSaved=${save}
          onCancel=${() => setForm(null)}
        />
      `}
      ${loaded && html`
        <h3>Check</h3>
        <div class="card cable-check" data-testid="cable-check">
          ${result && result.verdict !== 'exempt'
            ? html`<${CheckReasoning} result=${result} />`
            : html`<div class="meta">No electrical check applies to this cable.</div>`}
        </div>
        <h3>Attachments</h3>
        <${AttachmentList} ownerType="wireRun" ownerId=${cableId} />
        <${HistorySection} kind="wireRun" id=${cableId} />
      `}
    </div>
  `
}

// "Lamp fuse: 10 A, 12 V DC" for a circuit resource.
// The circuits of a cable, one line each; more than three are cut to "and N more ...".
function CircuitLines ({ here }) {
  const [open, setOpen] = useState(false)
  const split = splitMore(here, open)
  const label = moreLabel(split)
  return html`<div class="circuit-lines">${split.shown.map(({ circuit, via }) => html`
    <div key=${circuit.id} class="meta">
      ${circuitSummaryLine(circuit)}${via === 'return' ? ' (this cable is its negative return)' : ''}
    </div>
  `)}</div>${label && html`<div class="meta"><button type="button" class="more-link" data-testid="more-link" onClick=${() => setOpen(!open)}>${label}</button></div>`}`
}

function circuitSummaryLine (circuit) {
  return `${circuit.name}: ${circuitFacts(circuit)}`
}

function circuitFacts (circuit) {
  const d = circuit.derived
  if (!d) return 'no longer exists'
  const parts = [
    d.ratingA ? `${d.ratingA} A` : null,
    d.voltage ? `${d.voltage} V` : null,
    d.ac ? 'AC' : 'DC',
    d.unprotected ? 'no protection' : null
  ].filter(Boolean)
  return parts.join(', ')
}

const CIRCUIT_FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  {
    key: 'voltage',
    label: 'Voltage override (V)',
    type: 'number',
    clearable: true,
    hint: 'Leave empty to use the voltage of the supply: the battery or source that feeds the circuit.'
  },
  { key: 'notes', label: 'Notes', type: 'textarea', clearable: true }
]

// Circuits are worked out from the cables (plan 0014), so this is an
// overview: you can name a circuit and add notes, nothing else.
function CircuitsList ({ onSelect }) {
  const { loading, error, retry, items } = useResourceList('wiringCircuits')
  const { items: cables } = useResourceList('wiringWireRuns')
  const { items: devices } = useResourceList('wiringDevices')
  const [filter, setFilter] = useState({})
  const [query, setQuery] = useState('')
  const [showRemoved, setShowRemoved] = useShowRemoved('circuits')
  const nameById = new Map(devices.map((d) => [d.id, d.name]))
  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const labels = (ids) => ids.map((id, i) => html`${i > 0 ? ', ' : ''}<${DeviceLink} id=${id} names=${nameById} devices=${deviceById} />`)
  const endNames = (c) => c.derived ? [...c.derived.supplyDeviceIds, ...c.derived.endDeviceIds].map((id) => nameById.get(id)) : []
  const removedCount = items.filter((c) => c.status === 'removed').length
  const [sort, setSort, sorted] = useSort('circuits', {
    name: (c) => c.name,
    rating: (c) => c.derived && c.derived.ratingA,
    voltage: (c) => c.derived && c.derived.voltage,
    cables: (c) => (c.cableIds || []).length,
    status: (c) => c.status
  })
  const visible = sorted(items
    .filter((c) => circuitMatches(c, cables, filter) && matchesRemoved(c, showRemoved) && matchesSearch(c, query, endNames(c)))
    .sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'removed' ? 1 : -1)))

  return html`
    <div>
      <p class="meta">
        Circuits are worked out from the cables: what one fuse or breaker protects, from the supply
        to the loads. Add or change cables on the Cables tab. Here you can name a circuit and add notes.
      </p>
      ${loading && html`<div class="empty-state">Loading circuits…</div>`}
      <${LoadError} message=${error} what="circuits" onRetry=${retry} />
      ${!loading && !error && items.length === 0 && html`
        <div class="empty-state">No circuits yet. Add cables between devices and they appear here.</div>
      `}
      ${items.length > 0 && html`
        <${ZoneTagFilter} items=${cables} filter=${filter} onChange=${setFilter}>
          <${ListControls} query=${query} onQuery=${setQuery} showRemoved=${showRemoved} onShowRemoved=${setShowRemoved}
            removedCount=${removedCount} label="Name, device" />
          <${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'name', label: 'Name' }, { key: 'rating', label: 'Protection rating' }, { key: 'voltage', label: 'Voltage' }, { key: 'cables', label: 'Cables' }, { key: 'status', label: 'Status' }]} />
        <//>
      `}
      ${items.length > 0 && visible.length === 0 && html`<div class="empty-state">No circuits match.</div>`}
      ${visible.map((circuit) => {
        const d = circuit.derived
        return html`
          <div
            key=${circuit.id}
            class="list-item ${circuit.status === 'removed' ? 'removed' : ''}"
            onClick=${() => onSelect(circuit.id)}
          >
            <div>
              <div>${circuit.name}</div>
              <div class="meta">${circuitFacts(circuit)}${d && d.supplyDeviceIds.length ? html` | from ${labels(d.supplyDeviceIds)}` : ''}${d && d.endDeviceIds.length ? html` | to ${labels(d.endDeviceIds)}` : ''}</div>
            </div>
            <div>
              ${d && d.unprotected && html`<${MarkBadge} kind="fail" text="no protection" /> `}
              ${d && d.warnings.length > 0 && html`<${MarkBadge} kind="warning" text=${`${d.warnings.length} warning${d.warnings.length === 1 ? '' : 's'}`} /> `}
              <${StatusBadge} status=${circuit.status} />
            </div>
          </div>
        `
      })}
    </div>
  `
}

// Built from data already fetched through the resource API: the derived
// circuit says which cables belong to it, and the cables say which devices
// they join. Return (negative) cables are drawn dotted.
function DiagramView ({ cables, deviceNameById, deviceById = new Map(), live, onLiveError }) {
  if (cables.length === 0) return null

  const nodes = []
  const seenNodeIds = new Set()
  const addNode = (id) => {
    if (!id || seenNodeIds.has(id)) return
    seenNodeIds.add(id)
    const deviceName = deviceNameById.get(id)
    nodes.push({ id, label: deviceName || '?', kind: deviceName ? 'device' : 'label', icon: iconChoice(deviceById.get(id)) })
  }
  for (const wr of cables) {
    addNode(wr.fromDeviceId)
    addNode(wr.toDeviceId)
  }

  const g = new dagre.graphlib.Graph({ multigraph: true })
  g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 56, marginx: 16, marginy: 16 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) {
    // A live battery reading is drawn inside the box, so the box grows to fit it.
    const liveReadingW = live && live.info(n.id) && live.info(n.id).reading ? live.info(n.id).reading.length * 5.4 + 16 : 0
    const labelW = Math.max(90, n.label.length * 7 + 28, liveReadingW) + iconSpace(n.icon)
    // A box for the device's terminals and ports (relative to the node's corner),
    // as wide as the label needs.
    const hasPorts = ((deviceById.get(n.id) || {}).terminals || []).some((t) => t.port)
    // With ports, the name sits in a header row and the port labels need room beside it.
    n.box = deviceBox(deviceById.get(n.id) || { id: n.id, terminals: [] }, { x: 0, y: 0 }, { w: hasPorts ? Math.max(labelW, n.label.length * 7 + 120) : labelW })
    const portless = n.box.terminals.length === 0
    const minH = n.icon && n.icon.kind === 'image' ? 48 : 40
    const height = portless ? minH : Math.max(minH, n.box.h)
    const width = portless ? labelW : n.box.w
    n.terminals = n.box.terminals
    g.setNode(n.id, { width, height })
  }
  for (const wr of cables) {
    if (wr.fromDeviceId && wr.toDeviceId) g.setEdge(wr.fromDeviceId, wr.toDeviceId, { wireRun: wr }, wr.id)
  }
  dagre.layout(g)

  const { width, height } = g.graph()

  return html`
    <div class="diagram-wrap">
      <svg viewBox="0 0 ${width} ${height}" width="100%" height=${Math.max(160, height)}>
        ${g.edges().map((e) => {
          const edgeData = g.edge(e)
          const wr = edgeData.wireRun
          const removed = wr.status === 'removed'
          // A cable that names a terminal ends on that dot, not on the node's edge.
          const route = edgeData.points.map((p) => ({ x: p.x, y: p.y }))
          const named = endTerminals(wr)
          for (const [end, nodeId, index] of [['from', wr.fromDeviceId, 0], ['to', wr.toDeviceId, route.length - 1]]) {
            const node = nodes.find((n) => n.id === nodeId)
            const dot = node && named[end] ? node.terminals.find((t) => t.name === named[end]) : null
            const pos = node ? g.node(nodeId) : null
            if (dot && pos && route.length > 0) {
              route[index] = { x: pos.x - pos.width / 2 + dot.x, y: pos.y - pos.height / 2 + dot.y }
            }
          }
          const points = route.map((p) => `${p.x},${p.y}`).join(' ')
          const feed = (wr.conductors || []).find((c) => c.conductor !== 'negative')
          const ret = wr.isReturn
          return html`
            <polyline
              key=${wr.id}
              points=${points}
              class="diagram-edge"
              stroke=${(ret ? (wr.conductors || []).find((c) => c.conductor === 'negative')?.color : feed && feed.color) || '#94a3b8'}
              stroke-dasharray=${removed ? '4 3' : ret ? '2 4' : undefined}
              opacity=${removed ? 0.45 : 1}
            />
          `
        })}
        ${nodes.map((n) => {
          const pos = g.node(n.id)
          const liveState = live ? live.info(n.id) : null
          const toggle = async () => {
            if (!liveState || !liveState.clickable) return
            try { await live.toggle(n.id) } catch (err) { onLiveError(err.message) }
          }
          return html`
            <g key=${n.id} transform="translate(${pos.x - pos.width / 2}, ${pos.y - pos.height / 2})"
              class=${live ? (liveState ? 'live-' + liveState.look + (liveState.clickable ? ' live-clickable' : '') : 'live-none') : ''}
              data-live=${liveState ? liveState.look : undefined} data-name=${n.label}
              onClick=${live ? toggle : undefined}>
              ${liveState && html`<title>${liveState.title}</title>`}
              <rect width=${pos.width} height=${pos.height} rx="6" class="diagram-node diagram-node-${n.kind}" />
              <${DeviceIconSvg} choice=${n.icon} height=${pos.height} headerRow=${n.box.ports.length > 0} />
              <text x=${(pos.width + iconSpace(n.icon)) / 2} y=${n.box.ports.length > 0 ? 18 : pos.height / 2 + 4} text-anchor="middle" class="diagram-label">
                ${n.label}
              </text>
              <${PortBlocks} box=${n.box} originX=${0} originY=${0} />
              ${liveState && liveState.look === 'locked' && html`<${LiveLock} x=${pos.width - 12} y=${12} size=${14} />`}
              ${liveState && html`<${LiveReading} x=${pos.width / 2} y=${n.box.bottomPorts ? 24 : pos.height - 4} size=${10} text=${liveState.reading} stale=${liveState.stale} />`}
            </g>
          `
        })}
      </svg>
    </div>
  `
}

function CircuitDetail ({ circuitId, onBack, onNotFound = () => {} }) {
  const [circuit, setCircuit] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const { items: cables } = useResourceList('wiringWireRuns')
  const { items: devices } = useResourceList('wiringDevices')
  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const [liveOn, setLiveOn] = useState(false)
  const [liveError, setLiveError] = useState(null)
  const live = useLive(liveOn, 0, (id) => deviceNameById.get(id) || id)

  useEffect(() => {
    let cancelled = false
    fetchResource('wiringCircuits', circuitId)
      .then((data) => { if (!cancelled) setCircuit(data) })
      .catch((err) => { if (cancelled) return; if (err.status) onNotFound(); else setError(err.message) })
    return () => { cancelled = true }
  }, [circuitId, reloadKey])

  const save = async (payload) => {
    await putResource('wiringCircuits', circuitId, payload)
    setEditing(false)
    setReloadKey((k) => k + 1)
  }

  const d = circuit && circuit.derived
  const cableById = new Map(cables.map((c) => [c.id, c]))
  const feedCables = d ? d.cableIds.map((id) => cableById.get(id)).filter(Boolean) : []
  const returnCables = d ? d.returnCableIds.map((id) => ({ ...cableById.get(id), isReturn: true })).filter((c) => c.id) : []
  const names = (ids) => ids.length === 0 ? '-' : ids.map((id, i) => html`${i > 0 ? ', ' : ''}<${DeviceLink} id=${id} names=${deviceNameById} devices=${deviceById} />`)

  return html`
    <div>
      <${BackLink} onClick=${onBack}>Back to circuits<//>
      <${ErrorBanner} message=${error} />
      ${circuit && !editing && html`
        <div class="card">
          <h2>${circuit.name} <${StatusBadge} status=${circuit.status} /></h2>
          <div class="meta">${circuitFacts(circuit)}</div>
          ${d && html`
            <div class="meta">Protected by: ${d.protectorId ? html`<${DeviceLink} id=${d.protectorId} names=${deviceNameById} devices=${deviceById} />` : 'nothing (no fuse or breaker)'}</div>
            <div class="meta">Supply: ${names(d.supplyDeviceIds)}</div>
            <div class="meta">Ends at: ${names(d.endDeviceIds)}</div>
            ${d.implicitReturnDeviceIds.length > 0 && html`<div class="meta">Return (negative or neutral) assumed alongside the feed for: ${names(d.implicitReturnDeviceIds)}</div>`}
            ${(d.noEarthDeviceIds || []).length > 0 && html`<div class="meta" data-testid="no-earth">No earth path to a ground point found for: ${names(d.noEarthDeviceIds)}</div>`}
          `}
          ${d && d.warnings.map((w, i) => html`<div key=${i} class="error-banner">${w.message}</div>`)}
          ${circuit.notes && html`<p>${circuit.notes}</p>`}
          <div class="row-actions">
            <button onClick=${() => setEditing(true)}>Edit name and notes</button>
            <button onClick=${() => setShowHistory((v) => !v)}>${showHistory ? 'Hide history' : 'History'}</button>
          </div>
        </div>
      `}
      ${circuit && editing && html`
        <div class="card">
          <${Form} fields=${CIRCUIT_FIELDS} initial=${circuit} onSubmit=${save} onCancel=${() => setEditing(false)} />
        </div>
      `}
      ${showHistory && html`<${ChangeLog} kind="circuit" id=${circuitId} />`}

      ${feedCables.length > 0 && html`
        <h3>Diagram</h3>
        ${!isStandalone() && html`<div class="row-actions">
          <button class=${liveOn ? 'active' : ''} data-testid="diagram-live" onClick=${() => { setLiveOn((v) => !v); setLiveError(null) }}>
            ${liveOn ? 'Live: on' : 'Live'}
          </button>
        </div>`}
        ${liveOn && html`<${LiveBar} live=${live} error=${live.error} />`}
        ${liveError && html`<div class="error-banner">${liveError}</div>`}
        <${DiagramView} cables=${[...feedCables, ...returnCables]} deviceNameById=${deviceNameById} deviceById=${deviceById}
          live=${liveOn ? live : null} onLiveError=${setLiveError} />
      `}

      <h3>Cables</h3>
      ${d && feedCables.length + returnCables.length === 0 && html`<div class="empty-state">No cables.</div>`}
      ${feedCables.length + returnCables.length > 0 && html`
        <div class="table-scroll"><table>
          <thead><tr><th>From</th><th>To</th><th>Role</th><th>Cable</th><th>Gauge</th><th>Length</th></tr></thead>
          <tbody>
            ${[...feedCables, ...returnCables].map((c) => html`
              <tr key=${(c.isReturn ? 'r-' : 'f-') + c.id}>
                <td><${DeviceLink} id=${c.fromDeviceId} names=${deviceNameById} devices=${deviceById} /></td>
                <td><${DeviceLink} id=${c.toDeviceId} names=${deviceNameById} devices=${deviceById} /></td>
                <td>${c.isReturn ? 'Negative return' : 'Feed'}</td>
                <td><${RouteLink} tab="cables" id=${c.id}>${cableName(c, deviceNameById)}<//></td>
                <td>${formatGauge(c.gauge, c.gaugeUnit, c.quantity)}</td>
                <td>${c.length ? `${c.length} ${c.lengthUnit || ''}` : '-'}</td>
              </tr>
            `)}
          </tbody>
        </table></div>
      `}
    </div>
  `
}

function DevicesList ({ onSelect }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const { loading, error, retry, items } = useResourceList('wiringDevices', reloadKey)
  const [filter, setFilter] = useState({})
  const [query, setQuery] = useState('')
  const [showRemoved, setShowRemoved] = useShowRemoved('devices')
  const removedCount = items.filter((d) => d.status === 'removed').length
  const enclosures = items.filter((d) => d.role === 'enclosure' && d.status !== 'removed')
  const names = new Map(items.map((d) => [d.id, d.name]))
  const byId = new Map(items.map((d) => [d.id, d]))
  const [openEnclosures, setOpenEnclosures] = useState(() => new Set())
  const toggleEnclosure = (id) => setOpenEnclosures((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  // What an enclosure holds, direct and nested, each with its depth.
  const heldBy = (enclosureId) => {
    const rows = []
    const walk = (id, depth, seen) => {
      for (const childId of childrenOf(items, id)) {
        if (seen.has(childId)) continue
        rows.push({ id: childId, depth })
        walk(childId, depth + 1, new Set([...seen, childId]))
      }
    }
    walk(enclosureId, 0, new Set([enclosureId]))
    return rows
  }
  const [sort, setSort, sorted] = useSort('devices', {
    name: (d) => d.name,
    role: (d) => roleLabel(d.role),
    type: (d) => d.type,
    zone: (d) => d.zone,
    status: (d) => d.status
  })
  const visible = sorted(items.filter((d) =>
    matchesFilter(d, filter) && (!filter.role || (d.role || 'consumer') === filter.role) &&
    matchesInside(items, d, filter.inside) &&
    matchesRemoved(d, showRemoved) && matchesSearch(d, query, [insideText(items, d.id)])))
  // Bulk "Inside": tick several devices and put them in one enclosure (or take them out).
  const [picking, setPicking] = useState(false)
  const [ticked, setTicked] = useState(new Set())
  const [target, setTarget] = useState('')
  const [bulkMessage, setBulkMessage] = useState(null)
  const tick = (id) => setTicked((set) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const applyInside = async (parentId) => {
    setBulkMessage(null)
    const failed = []
    for (const id of ticked) {
      try { await putResource('wiringDevices', id, { parentId }) } catch (err) { failed.push(`${names.get(id) || id}: ${err.message}`) }
    }
    setReloadKey((k) => k + 1)
    setTicked(new Set(failed.length ? [...ticked].filter((id) => failed.some((f) => f.startsWith((names.get(id) || id) + ':'))) : []))
    setBulkMessage(failed.length ? failed.join('; ') : `${ticked.size} ${ticked.size === 1 ? 'device' : 'devices'} updated.`)
  }

  const createDevice = async (payload) => {
    await putResource('wiringDevices', newId(), formPayloadToDevice(payload))
    setShowForm(false)
    setReloadKey((k) => k + 1)
  }

  return html`
    <div>
      <p class="meta">
        A device is one piece of equipment: a battery, a fuse, a switch, a load. Fill in its ratings so the
        circuits and checks can use them.
      </p>
      <div class="list-header">
        <button onClick=${() => setShowForm((v) => !v)}>${showForm ? 'Cancel' : '+ New device'}</button>
      </div>
      ${showForm && html`
        <${Form}
          fields=${DEVICE_FIELDS}
          sections=${DEVICE_SECTIONS}
          context=${{ devices: items }}
          onFieldChange=${newDeviceDefaults}
          onSubmit=${createDevice}
          onCancel=${() => setShowForm(false)}
          submitLabel="Create device"
        />
      `}
      ${loading && html`<div class="empty-state">Loading devices…</div>`}
      <${LoadError} message=${error} what="devices" onRetry=${retry} />
      ${!loading && !error && items.length === 0 && html`
        <div class="empty-state">No devices recorded yet.</div>
      `}
      ${items.length > 0 && html`
        <${ZoneTagFilter} items=${items} filter=${filter} onChange=${setFilter} withRole=${true}>
          ${enclosures.length > 0 && html`
            <label class="form-field compact"><span>Inside</span>
              <select value=${filter.inside || ''} onChange=${(e) => setFilter({ ...filter, inside: e.target.value || null })} data-testid="inside-filter">
                <option value="">Anywhere</option>
                <option value=${NOT_INSIDE}>Not in an enclosure</option>
                ${enclosures.map((d) => html`<option value=${d.id} key=${d.id}>${d.name}</option>`)}
              </select>
            </label>
          `}
          <button type="button" class=${picking ? 'active' : ''} data-testid="bulk-inside-toggle"
            onClick=${() => { setPicking((v) => !v); setTicked(new Set()); setBulkMessage(null) }}>${picking ? 'Done selecting' : 'Select devices'}</button>
          <${ListControls} query=${query} onQuery=${setQuery} showRemoved=${showRemoved} onShowRemoved=${setShowRemoved}
            removedCount=${removedCount} label="Name, type, zone, tag" />
          <${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'type', label: 'Type' }, { key: 'zone', label: 'Zone' }, { key: 'status', label: 'Status' }]} />
        <//>
      `}
      ${picking && html`
        <div class="bulk-bar" data-testid="bulk-bar">
          <span>${ticked.size} selected</span>
          <select value=${target} onChange=${(e) => setTarget(e.target.value)} data-testid="bulk-target" aria-label="Enclosure">
            <option value="">Choose an enclosure</option>
            ${enclosures.map((d) => html`<option value=${d.id} key=${d.id}>${d.name}</option>`)}
          </select>
          <button type="button" disabled=${ticked.size === 0 || !target} data-testid="bulk-put-inside" onClick=${() => applyInside(target)}>Put inside</button>
          <button type="button" disabled=${ticked.size === 0} data-testid="bulk-take-out" onClick=${() => applyInside(null)}>Take out</button>
          ${bulkMessage && html`<span class="meta" data-testid="bulk-message">${bulkMessage}</span>`}
        </div>
      `}
      ${items.length > 0 && visible.length === 0 && html`<div class="empty-state">No devices match.</div>`}
      ${visible.map((device) => html`
        <div
          key=${device.id}
          class="list-item ${device.status === 'removed' ? 'removed' : ''}"
          onClick=${() => (picking ? tick(device.id) : onSelect(device.id))}
        >
          <div class="list-item-main ${device.role === 'enclosure' && openEnclosures.has(device.id) ? 'top' : ''}">
            ${picking && html`<input type="checkbox" class="checkbox-input" checked=${ticked.has(device.id)} data-testid="bulk-check"
              aria-label=${'Select ' + device.name} onClick=${(e) => e.stopPropagation()} onChange=${() => tick(device.id)} />`}
            ${device.role === 'enclosure' && (() => {
              const held = heldBy(device.id).length
              const expanded = openEnclosures.has(device.id) && held > 0
              return html`<button type="button" class="zone-toggle" disabled=${held === 0}
                aria-expanded=${expanded}
                aria-label=${expanded ? `Hide what ${device.name} holds` : `Show what ${device.name} holds`}
                title=${held === 0 ? 'Holds nothing' : ''}
                onClick=${(e) => { e.stopPropagation(); toggleEnclosure(device.id) }}>${expanded ? '▾' : '▸'}</button>`
            })()}
            <${DeviceIcon} device=${device} size=${18} imageSize=${32} />
            <div>
            <div>${device.name}</div>
            <div class="meta">${roleLabel(device.role)} | ${device.type || 'no type recorded'}${device.zone ? ` | ${device.zone}` : ''}${(device.tags || []).length ? ` | ${device.tags.join(', ')}` : ''}${insideText(items, device.id) ? ` | in ${insideText(items, device.id)}` : ''}${device.role === 'enclosure' ? ` | holds ${(device.contents || []).length}` : ''}</div>
            ${device.role === 'enclosure' && openEnclosures.has(device.id) && html`
              <ul class="zone-devices" data-testid="enclosure-list" style=${{ marginLeft: 0 }}>
                ${heldBy(device.id).map((r) => html`
                  <li key=${r.id} style=${{ marginLeft: (r.depth * 1.2) + 'em' }}><${DeviceLink} id=${r.id} names=${names} devices=${byId} />${byId.get(r.id) && byId.get(r.id).role === 'enclosure' ? ' (enclosure)' : ''}</li>
                `)}
              </ul>
            `}
            </div>
          </div>
          <${StatusBadge} status=${device.status} />
        </div>
      `)}
    </div>
  `
}

// Ids of freshly duplicated devices: their page opens in the edit form, so the
// name can be changed at once. Not in the URL (forms stay out of it).
const editOnOpen = new Set()

// The battery details on the device page: the fields, the monitor, the paths
// and the bank the battery belongs to (from /derived).
function BatteryDetails ({ device, deviceNames }) {
  const [banks, setBanks] = useState(null)
  const [liveOn, setLiveOn] = useState(false)
  const live = useLive(liveOn, 0, (id) => deviceNames.get(id) || id)
  const isBattery = (device.role || 'consumer') === 'storage'
  useEffect(() => {
    if (!isBattery) return undefined
    let cancelled = false
    fetch(`${ROUTES_BASE}/derived`)
      .then((res) => (res.ok ? res.json() : { banks: [] }))
      .then((data) => { if (!cancelled) setBanks(data.banks || []) })
      .catch(() => { if (!cancelled) setBanks([]) })
    return () => { cancelled = true }
  }, [device.id, device.updatedAt, isBattery])
  const paths = [
    ['Voltage path', device.voltagePath], ['Current path', device.currentPath],
    ['State of charge path', device.socPath], ['Time remaining path', device.timeRemainingPath]
  ].filter(([, p]) => p)
  const age = installedAgeText(device.installedOn)
  const bank = banks && bankOfBattery(banks, device.id)
  const bankLines = describeBank(bank)
  const hasDetails = device.chemistry || device.purpose || device.capacityAh != null || device.usableFraction != null ||
    device.makeModel || device.installedOn || device.bankName
  if (!isBattery && paths.length === 0) return null
  return html`
    <div class="battery-details" data-testid="battery-details">
      ${hasDetails && html`
        <div class="meta">
          ${[
            device.chemistry && (CHEMISTRY_LABELS[device.chemistry] || device.chemistry),
            device.purpose && (PURPOSE_LABELS[device.purpose] || device.purpose),
            device.capacityAh != null && `${device.capacityAh} Ah`,
            device.usableFraction != null && `${fractionToPercent(device.usableFraction)} % usable`
          ].filter(Boolean).join(', ')}
        </div>
      `}
      ${device.bankName && html`<div class="meta">Bank: ${device.bankName}</div>`}
      ${device.makeModel && html`<div class="meta">Make and model: ${device.makeModel}</div>`}
      ${device.installedOn && html`<div class="meta">Installed on ${device.installedOn}${age ? ` (${age})` : ''}</div>`}
      ${device.monitorDeviceId && html`
        <div class="meta">Monitored by: <${DeviceLink} id=${device.monitorDeviceId} names=${deviceNames} /></div>
      `}
      ${paths.map(([label, p]) => html`<div class="meta" key=${label}>${label}: <code>${p}</code></div>`)}
      ${isBattery && html`
        <div class="battery-live">
          ${!isStandalone() && html`<button type="button" class=${liveOn ? 'active' : ''} data-testid="battery-live-toggle" onClick=${() => setLiveOn((v) => !v)}>${liveOn ? 'Live: on' : 'Live'}</button>`}
          ${liveOn && (() => {
            const info = live.info(device.id)
            const text = info && info.reading
            return html`<span class=${'meta' + (info && info.stale ? ' live-stale' : '')} data-testid="battery-live">${live.error ? live.error : !live.live ? 'Loading…' : text || 'no values yet (set a voltage, state of charge or time remaining path, or a monitor)'}</span>`
          })()}
        </div>
      `}
      ${isBattery && bank && html`
        <div class="meta bank-summary" data-testid="battery-bank">
          ${bankLines.map((line, i) => html`<div key=${i}>${i === 0 ? html`<strong>${line}</strong>` : line}</div>`)}
          ${(bank.warnings || []).map((w, i) => html`<div class="warning-banner" key=${i}>${w.message || w}</div>`)}
        </div>
      `}
    </div>
  `
}

// The enclosures a device is in, innermost first, as device records.
function pathChain (devices, deviceId) {
  const byId = new Map(devices.map((d) => [d.id, d]))
  return pathOf(devices, deviceId).reverse().map((id) => byId.get(id)).filter(Boolean)
}

// What an enclosure holds: the direct contents as links, each with what is inside it in turn.
function EnclosureContents ({ device, devices }) {
  const names = new Map(devices.map((d) => [d.id, d.name]))
  const byId = new Map(devices.map((d) => [d.id, d]))
  const rows = []
  const walk = (id, depth) => {
    for (const childId of childrenOf(devices, id)) {
      rows.push({ id: childId, depth })
      walk(childId, depth + 1)
    }
  }
  walk(device.id, 0)
  return html`
    <div class="meta enclosure-contents" data-testid="enclosure-contents">
      ${rows.length === 0 ? 'Holds nothing yet. Put devices inside it with the Inside field on their page, or select several on the Devices tab.' : `Holds ${rows.length} ${rows.length === 1 ? 'device' : 'devices'}:`}
      ${rows.length > 0 && html`
        <ul>${rows.map((r) => html`
          <li key=${r.id} style=${{ marginLeft: (r.depth * 1.2) + 'em' }}><${DeviceLink} id=${r.id} names=${names} />${byId.get(r.id) && byId.get(r.id).role === 'enclosure' ? ' (enclosure)' : ''}</li>
        `)}</ul>
      `}
    </div>
  `
}

function DeviceDetail ({ deviceId, onBack, onNotFound = () => {} }) {
  const undo = useUndo()
  const [device, setDevice] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(() => editOnOpen.delete(deviceId))
  const [checkOpen, setCheckOpen] = useState(null) // { id, anchor }
  const settings = useSettings()
  const [calibrating, setCalibrating] = useState(false)
  const { items: circuits } = useResourceList('wiringCircuits')
  const { items: allDevices } = useResourceList('wiringDevices', reloadKey)
  const deviceNames = new Map(allDevices.map((d) => [d.id, d.name]))
  const deviceById = new Map(allDevices.map((d) => [d.id, d]))
  const { items: cables } = useResourceList('wiringWireRuns', reloadKey)
  const { items: conduits } = useResourceList('wiringConduits')
  const { items: schematics } = useResourceList('wiringSchematics')
  const { items: plans } = useResourceList('wiringPlans')
  const { items: backbones } = useResourceList('wiringBackbones')

  useEffect(() => {
    let cancelled = false
    fetchResource('wiringDevices', deviceId)
      .then((data) => { if (!cancelled) setDevice(data) })
      .catch((err) => { if (cancelled) return; if (err.status) onNotFound(); else setError(err.message) })
    return () => { cancelled = true }
  }, [deviceId, reloadKey])

  const saveDevice = async (payload) => {
    await putResource('wiringDevices', deviceId, formPayloadToDevice(payload))
    setEditing(false)
    setReloadKey((k) => k + 1)
  }

  const setIcon = async (attachmentId) => {
    setError(null)
    try {
      await putResource('wiringDevices', deviceId, { ...device, iconAttachmentId: attachmentId })
      setReloadKey((k) => k + 1)
    } catch (err) {
      setError(err.message)
    }
  }

  const duplicateDevice = async () => {
    setError(null)
    try {
      const names = Object.values(await fetchResourceMap('wiringDevices')).map((d) => d.name)
      const copyId = newId()
      await putResource('wiringDevices', copyId, duplicateDevicePayload(device, names))
      editOnOpen.add(copyId)
      window.location.hash = hashForState({ tab: 'devices', id: copyId })
    } catch (err) {
      setError(err.message)
    }
  }

  // Erases a removed device for good: refused, with the cables named, while a
  // cable still ends on it.
  const purgeDevice = async () => {
    setError(null)
    try {
      const cables = cablesEndingOn(deviceId, await fetchResourceMap('wiringWireRuns'))
      if (cables.length > 0) {
        setError(blockedText(device.name, cables.map((c) => cableTitle(c, deviceNames))))
        return
      }
      if (!window.confirm(purgeConfirmText('device', device.name, await purgeFacts('device', deviceId)))) return
      const failure = await purgeRecord('device', deviceId, device.name)
      if (failure) { setError(failure); return }
      onBack()
      toast(`Deleted "${device.name}" permanently.`)
    } catch (err) {
      setError(err.message)
    }
  }

  const removeDevice = async () => {
    if (!device) return
    const name = device.name
    // An enclosure takes what it holds with it: say what, before asking.
    const inside = device.role === 'enclosure' ? contentsOf(allDevices, deviceId) : []
    let facts = null
    if (inside.length > 0) {
      const cables = Object.values(await fetchResourceMap('wiringWireRuns'))
      const cableIds = cablesTouching(cables, inside)
      facts = {
        names: inside.map((id) => deviceNames.get(id) || id),
        cableTitles: cableIds.map((id) => cableTitle(cables.find((c) => c.id === id), deviceNames))
      }
      if (!window.confirm(removalText(name, facts))) return
    } else if (!confirmRemove(name)) return
    await deleteResource('wiringDevices', deviceId)
    onBack() // leaving the page first: it would otherwise finish the message below
    undo.offer({
      message: facts
        ? `Enclosure "${name}" removed with ${facts.names.length} ${facts.names.length === 1 ? 'device' : 'devices'} and ${facts.cableTitles.length} ${facts.cableTitles.length === 1 ? 'cable' : 'cables'}. Undo puts them all back.`
        : `Device "${name}" removed.`,
      onUndo: () => restoreResource('wiringDevices', deviceId)
    })
  }

  const removed = device && device.status === 'removed'
  const ends = device ? cablesOfDevice(deviceId, cables, { includeRemoved: removed }) : []
  ends.sort((x, y) => String(deviceNames.get(x.otherId)).localeCompare(String(deviceNames.get(y.otherId))))
  const myCircuits = circuitsOfDevice(deviceId, circuits, cables)
  const shown = shownOn(deviceId, allDevices, schematics, floorplanShown() ? plans : [])
  const checks = checkAll({ cables, circuits, devices: allDevices, conduits, limits: limitsFrom(settings) })
  const through = (via) => via ? ` (through ${deviceNames.get(via) || 'its enclosure'})` : ''
  const isBattery = device && (device.role || 'consumer') === 'storage'
  const hasPaths = device && [device.voltagePath, device.currentPath, device.socPath, device.timeRemainingPath].some(Boolean)
  const measured = device ? describeMeasured(device.measured, device.ratedPowerW) : []

  return html`
    <div>
      <${BackLink} onClick=${onBack}>Back to devices<//>
      <${ErrorBanner} message=${error} />
      ${device && !editing && html`
        <div class="card">
          <h2>
            <${DeviceLabel} device=${device} size=${28} imageSize=${44} tone="text" />${' '}
            <${StatusBadge} status=${device.status} />
          </h2>
          <${Facts} rows=${[
            ['Role', roleLabel(device.role)],
            ['Type', device.type || 'not recorded'],
            ['Zone', device.zone],
            ['Tags', (device.tags || []).join(', ')],
            ['Inside', insideText(allDevices, deviceId) && html`${pathChain(allDevices, deviceId).map((d, i) => html`${i > 0 ? ', ' : ''}<${DeviceLink} id=${d.id} names=${deviceNames} key=${d.id} />`)}`, 'device-inside'],
            ['Rated power', device.ratedPowerW && `${device.ratedPowerW} W`],
            ['Trip rating', device.tripRatingA && `${device.tripRatingA} A`],
            ['Ratings', ratedLine(device), 'rated-line'],
            ['Nominal voltage', device.nominalVoltage && `${device.nominalVoltage} V`],
            ['Current', device.current && (device.current === 'ac' ? 'AC' : 'DC')],
            ['Power factor', device.powerFactor],
            ['SignalK path', device.signalkPath && html`<code>${device.signalkPath}</code>`],
            ['Meter', device.meterPath && html`<code>${device.meterPath}</code> (${device.meterUnit === 'W' ? 'watts' : 'amps'})`],
            ['Measured', (measured.length > 0 || (device.measured && device.measured.group)) && html`
              ${measured.map((line, i) => html`<div class=${i === 0 ? 'measured' : ''} key=${i}>${line}</div>`)}
              ${device.measured && device.measured.group && html`<div>${describeGroup(device.measured, (id) => (deviceNames.get(id) || id))}</div>`}
            `],
            ['Terminals', (device.terminals || []).length > 0 && html`<ul>${device.terminals.map((t, i) => html`<li key=${i}>${describeTerminal(t)}</li>`)}</ul>`],
            ['Schematic box color', device.schematicBoxColor && html`<span data-testid="color-line"><span class="color-swatch" style=${'background:' + device.schematicBoxColor}></span> <code>${device.schematicBoxColor}</code></span>`],
            ['Schematic icon color', device.schematicIconColor && html`<span data-testid="color-line"><span class="color-swatch" style=${'background:' + device.schematicIconColor}></span> <code>${device.schematicIconColor}</code></span>`],
            ['Notes', device.notes]
          ]} />
          <div class="row-actions">
            <button onClick=${() => setEditing(true)}>Edit</button>
            <button onClick=${duplicateDevice} data-testid="device-duplicate">Duplicate</button>
            ${!isStandalone() && (device.role || 'consumer') === 'consumer' && device.status !== 'removed' && html`
              <button onClick=${() => setCalibrating((v) => !v)} data-testid="calibrate-open">Calibrate load</button>
            `}
            ${device.status !== 'removed' && html`<button onClick=${removeDevice}>Remove</button>`}
            ${device.status === 'removed' && html`<button onClick=${purgeDevice} data-testid="device-purge">Delete permanently</button>`}
          </div>
        </div>
      `}
      ${device && calibrating && html`
        <${CalibrateDialog} device=${device} nameOf=${(id) => deviceNames.get(id) || id}
          onChanged=${() => setReloadKey((k) => k + 1)} onClose=${() => setCalibrating(false)} />
      `}
      ${device && editing && html`
        <div class="card">
          <${Form}
            fields=${DEVICE_FIELDS}
            sections=${DEVICE_SECTIONS}
            initial=${deviceToFormValues(device)}
            context=${{ deviceId, acDeviceIds: acConsumerIds(circuits), devices: allDevices, onBus: busesOfDevice(deviceId, backbones).length > 0 }}
            onFieldChange=${batteryDefaults}
            onSubmit=${saveDevice}
            onCancel=${() => setEditing(false)}
          />
        </div>
      `}
      ${device && html`
        ${device.role === 'enclosure' && html`
          <h3>Holds</h3>
          <${EnclosureContents} device=${device} devices=${allDevices} />
        `}

        <h3>Cables</h3>
        ${ends.length === 0 && html`<div class="empty-state">No cable ends on this device.</div>`}
        ${ends.length > 0 && html`
          <div class="table-scroll">
          <table class="stack-table" data-testid="device-cables">
            <thead><tr><th>Connects</th><th>Cable</th><th>Gauge</th><th>Length</th><th>Check</th></tr></thead>
            <tbody>
              ${ends.map(({ cable, direction, otherId }) => html`
                <tr key=${cable.id}>
                  <td data-label="Connects">${direction} <${DeviceLink} id=${otherId} names=${deviceNames} devices=${deviceById} /></td>
                  <td data-label="Cable"><${RouteLink} tab="cables" id=${cable.id}>${cable.cableLabel || 'Open'}<//>${cable.status === 'removed' ? html` <${StatusBadge} status="removed" />` : ''}</td>
                  <td data-label="Gauge">${formatGauge(cable.gauge, cable.gaugeUnit, cable.quantity)}</td>
                  <td data-label="Length">${cable.length ? `${cable.length} ${cable.lengthUnit || ''}` : '-'}</td>
                  <td data-label="Check" class="check-cell"><${CheckBadges} result=${checks.get(cable.id)} onOpen=${(anchor) => setCheckOpen({ id: cable.id, anchor })} /></td>
                </tr>
              `)}
            </tbody>
          </table>
          </div>
        `}

        <h3>Circuits</h3>
        ${myCircuits.length === 0 && html`<div class="empty-state">Not on any circuit.</div>`}
        ${myCircuits.length > 0 && html`
          <ul class="hub-list" data-testid="device-circuits">
            ${myCircuits.map((c) => html`
              <li key=${c.id}>
                <${RouteLink} tab="circuits" id=${c.id}>${c.name}<//>
                <span class="meta">${circuitFacts(c)}</span>
                <span class="meta">${c.derived.protectorId === deviceId ? 'Protected by this device' : c.derived.protectorId ? html`Protected by <${DeviceLink} id=${c.derived.protectorId} names=${deviceNames} />` : 'No fuse or breaker'}</span>
              </li>
            `)}
          </ul>
        `}

        <h3>Shown on</h3>
        ${shown.schematics.length + shown.plans.length === 0 && html`<div class="empty-state">${floorplanShown() ? 'Not on any schematic page or floorplan.' : 'Not on any schematic page.'}</div>`}
        ${shown.schematics.length + shown.plans.length > 0 && html`
          <ul class="hub-list" data-testid="device-shown-on">
            ${shown.schematics.map((s) => html`<li key=${s.id}><span class="meta">Schematic</span> <${RouteLink} tab="schematics" id=${s.id}>${s.name}<//><span class="meta">${through(s.via)}</span></li>`)}
            ${shown.plans.map((p) => html`<li key=${p.id}><span class="meta">Floorplan</span> <${RouteLink} tab="floorplan" id=${p.id}>${p.name}<//><span class="meta">${through(p.via)}</span></li>`)}
          </ul>
        `}

        ${(isBattery || hasPaths) && html`
          <h3>${isBattery ? 'Battery' : 'Monitoring'}</h3>
          <${BatteryDetails} device=${device} deviceNames=${deviceNames} />
        `}
        <${OnTheBus} device=${device} />
        ${(device.switchPath || device.confirmSwitching || device.neverRemote) && html`
          <div class="device-block" data-testid="switching-block">
            <h3>Switching</h3>
            ${device.switchPath && html`<div class="meta">Switch path: <code>${device.switchPath}</code></div>`}
            ${(device.confirmSwitching || device.neverRemote) && html`
              <div class="meta">
                ${device.neverRemote ? '\u{1F512} Never switched remotely' : 'Asks for confirmation before switching'}
              </div>
            `}
          </div>
        `}

        <h3>Attachments</h3>
        <${AttachmentList} ownerType="device" ownerId=${deviceId}
          iconAttachmentId=${device.iconAttachmentId} onIconChange=${setIcon} />
        <${HistorySection} kind="device" id=${deviceId} />
      `}
      ${checkOpen && checks.get(checkOpen.id) && html`
        <${CheckPopover} result=${checks.get(checkOpen.id)} anchor=${checkOpen.anchor}
          title=${cableTitle(cables.find((c) => c.id === checkOpen.id) || {}, deviceNames)}
          onClose=${() => setCheckOpen(null)} />
      `}
    </div>
  `
}

function ConduitsList ({ onSelect }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const { loading, error, retry, items } = useResourceList('wiringConduits', reloadKey)
  const { items: allRuns } = useResourceList('wiringWireRuns', reloadKey)
  const { items: allDevices } = useResourceList('wiringDevices', reloadKey)
  const deviceNameById = new Map(allDevices.map((d) => [d.id, d.name]))
  const runById = new Map(allRuns.map((r) => [r.id, r]))
  const [open, setOpen] = useState(() => new Set())
  const toggle = (id) => setOpen((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const cablesIn = (conduit) => (conduit.cableIds || []).map((id) => runById.get(id)).filter((r) => r && r.status !== 'removed')
  const mixesOf = (conduit) => conduitCurrentMix((conduit.cableIds || []).map((id) => runById.get(id)).filter(Boolean)).mixed
  const [filter, setFilter] = useState({})
  const [showRemoved, setShowRemoved] = useShowRemoved('conduits')
  const removedCount = items.filter((c) => c.status === 'removed').length
  const { suggested, used } = kindOptions(items.map((c) => c.kind), '')
  const [sort, setSort, sorted] = useSort('conduits', {
    name: (c) => c.name,
    kind: (c) => c.kind,
    zone: (c) => c.zone,
    cables: (c) => (c.cableIds || []).length,
    status: (c) => c.status
  })
  const visible = sorted(filterConduits(items, filter).filter((c) => matchesRemoved(c, showRemoved)))

  const createConduit = async (payload) => {
    await putResource('wiringConduits', newId(), payload)
    setShowForm(false)
    setReloadKey((k) => k + 1)
  }

  return html`
    <div>
      <p class="meta">
        A conduit is a conduit, hose, loom, trunking or cable tray that several cables run through.
        Add the cables on its page${floorplanShown() ? '; draw its route on the Floorplan tab' : ''}.
      </p>
      <div class="list-header">
        <button onClick=${() => setShowForm((v) => !v)}>${showForm ? 'Cancel' : '+ New conduit'}</button>
      </div>
      ${showForm && html`
        <${Form}
          fields=${CONDUIT_FIELDS}
          onSubmit=${createConduit}
          onCancel=${() => setShowForm(false)}
          submitLabel="Create conduit"
        />
      `}
      ${loading && html`<div class="empty-state">Loading conduits…</div>`}
      <${LoadError} message=${error} what="conduits" onRetry=${retry} />
      ${!loading && !error && items.length === 0 && html`
        <div class="empty-state">No conduits recorded yet.</div>
      `}
      ${items.length > 0 && visible.length === 0 && html`<div class="empty-state">No conduits match.</div>`}
      ${items.length > 0 && html`
        <${ZoneTagFilter} items=${[]} filter=${filter} onChange=${setFilter}>
          <label class="form-field compact"><span>Kind</span>
            <select value=${filter.kind || ''} onChange=${(e) => setFilter({ ...filter, kind: e.target.value || null })}>
              <option value="">All kinds</option>
              ${[...suggested, ...used].map((k) => html`<option value=${k} key=${k}>${k}</option>`)}
            </select>
          </label>
          <label class="check-inline">
            <input type="checkbox" class="checkbox-input" checked=${showRemoved} onChange=${(e) => setShowRemoved(e.target.checked)} />
            Show removed${removedCount > 0 ? ` (${removedCount})` : ''}
          </label>
          <${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'name', label: 'Name' }, { key: 'kind', label: 'Kind' }, { key: 'zone', label: 'Zone' }, { key: 'cables', label: 'Cables' }, { key: 'status', label: 'Status' }]} />
        <//>
      `}
      ${visible.map((conduit) => html`
        <div
          key=${conduit.id}
          class="list-item ${conduit.status === 'removed' ? 'removed' : ''}"
          onClick=${() => onSelect(conduit.id)}
        >
          <div>
            <div class="zone-head">
              <button type="button" class="zone-toggle" disabled=${cablesIn(conduit).length === 0}
                aria-expanded=${open.has(conduit.id) && cablesIn(conduit).length > 0}
                aria-label=${open.has(conduit.id) ? `Hide the cables in ${conduit.name}` : `Show the cables in ${conduit.name}`}
                title=${cablesIn(conduit).length === 0 ? 'No cables in this conduit' : ''}
                onClick=${(e) => { e.stopPropagation(); toggle(conduit.id) }}>${open.has(conduit.id) && cablesIn(conduit).length > 0 ? '▾' : '▸'}</button>
              <div>${conduit.name}</div>
            </div>
            <div class="meta">${conduitSummary(conduit)}${conduit.zone ? ` | ${conduit.zone}` : ''} | ${plural((conduit.cableIds || []).length, 'cable')}</div>
            ${mixesOf(conduit) && html`<div class="meta" style="color: var(--warn)" data-testid="conduit-mix-line">Mixes AC and DC</div>`}
            ${open.has(conduit.id) && cablesIn(conduit).length > 0 && html`
              <ul class="zone-devices">
                ${cablesIn(conduit).map((run) => html`<li key=${run.id}><${RouteLink} tab="cables" id=${run.id}>${cableName(run, deviceNameById)}<//></li>`)}
              </ul>
            `}
          </div>
          <${StatusBadge} status=${conduit.status} />
        </div>
      `)}
    </div>
  `
}

function ConduitDetail ({ conduitId, onBack, onNotFound = () => {} }) {
  const undo = useUndo()
  const [conduit, setConduit] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [toAdd, setToAdd] = useState('')
  const [mixNotice, setMixNotice] = useState(null)
  const { items: runs } = useResourceList('wiringWireRuns', reloadKey)
  const { items: devices } = useResourceList('wiringDevices')
  const { items: conduits } = useResourceList('wiringConduits', reloadKey)

  useEffect(() => {
    let cancelled = false
    fetchResource('wiringConduits', conduitId)
      .then((data) => { if (!cancelled) setConduit(data) })
      .catch((err) => { if (cancelled) return; if (err.status) onNotFound(); else setError(err.message) })
    return () => { cancelled = true }
  }, [conduitId, reloadKey])

  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const runById = new Map(runs.map((r) => [r.id, r]))
  const reload = () => setReloadKey((k) => k + 1)
  const guard = async (fn) => {
    setError(null)
    try { await fn(); reload() } catch (err) { setError(err.message) }
  }

  const saveConduit = async (payload) => {
    await putResource('wiringConduits', conduitId, payload)
    setEditing(false)
    reload()
  }
  const removeConduit = async () => {
    if (!conduit || !confirmRemove(conduit.name)) return
    const name = conduit.name
    await deleteResource('wiringConduits', conduitId)
    onBack() // leaving the page first: it would otherwise finish the message below
    undo.offer({ message: `Conduit "${name}" removed.`, onUndo: () => restoreResource('wiringConduits', conduitId) })
  }
  const purgeConduit = async () => {
    setError(null)
    try {
      if (!window.confirm(purgeConfirmText('conduit', conduit.name, await purgeFacts('conduit', conduitId)))) return
      const failure = await purgeRecord('conduit', conduitId, conduit.name)
      if (failure) { setError(failure); return }
      onBack()
      toast(`Deleted "${conduit.name}" permanently.`)
    } catch (err) {
      setError(err.message)
    }
  }
  const setCables = (cableIds) => { setMixNotice(null); return guard(() => putResource('wiringConduits', conduitId, { cableIds })) }
  const addCable = () => {
    if (!toAdd) return
    const id = toAdd
    setToAdd('')
    const cableIds = [...(conduit.cableIds || []), id]
    const mix = conduitCurrentMix(cableIds.map((cid) => runById.get(cid)).filter(Boolean))
    // Never blocks: the cable is added, and the warning is shown after.
    const done = setCables(cableIds)
    setMixNotice(mix.mixed ? conduitMixText(mix, (r) => cableName(r, deviceNameById)) : null)
    return done
  }
  // Moves this conduit one place earlier or later in the cable's own list.
  const moveForCable = (run, delta) =>
    guard(() => putResource('wiringWireRuns', run.id, { conduitIds: moveInList(run.conduitIds || [], conduitId, delta) }))

  const cables = conduit ? (conduit.cableIds || []).map((id) => runById.get(id)).filter(Boolean) : []
  const candidates = conduit ? addableCables(runs, conduit) : []
  const mixText = conduitMixText(conduitCurrentMix(cables), (r) => cableName(r, deviceNameById))

  return html`
    <div>
      <${BackLink} onClick=${onBack}>Back to conduits<//>
      <${ErrorBanner} message=${error} />
      ${conduit && !editing && html`
        <div class="card">
          <h2>${conduit.name} <${StatusBadge} status=${conduit.status} /></h2>
          <div class="meta">${conduitSummary(conduit)}${conduit.zone ? ` | ${conduit.zone}` : ''}</div>
          <div class="meta">${Array.isArray(conduit.route) && conduit.route.length > 1
            ? `Route drawn: ${conduit.route.length} points`
            : floorplanShown() ? 'No route drawn yet. Draw it on the Floorplan tab.' : 'No route drawn.'}</div>
          ${conduit.notes && html`<p>${conduit.notes}</p>`}
          <div class="row-actions">
            <button onClick=${() => setEditing(true)}>Edit</button>
            ${conduit.status !== 'removed' && html`<button onClick=${removeConduit}>Remove</button>`}
            ${conduit.status === 'removed' && html`<button onClick=${purgeConduit} data-testid="conduit-purge">Delete permanently</button>`}
            <button onClick=${() => setShowHistory((v) => !v)}>
              ${showHistory ? 'Hide history' : 'History'}
            </button>
          </div>
        </div>
      `}
      ${conduit && editing && html`
        <div class="card">
          <${Form}
            fields=${CONDUIT_FIELDS}
            initial=${conduit}
            onSubmit=${saveConduit}
            onCancel=${() => setEditing(false)}
          />
        </div>
      `}
      ${showHistory && html`<${ChangeLog} kind="conduit" id=${conduitId} />`}
      ${mixNotice && html`<div class="warning-banner" style="white-space: pre-line" data-testid="conduit-mix-notice"><strong>Added, but check this:</strong> ${mixNotice}</div>`}
      ${conduit && html`
        ${mixText && !mixNotice && html`<div class="warning-banner" style="white-space: pre-line" data-testid="conduit-mix-warning">${mixText}</div>`}
        <h3>Cables in this conduit (${cables.length})</h3>
        ${cables.length === 0 && html`<div class="empty-state">No cables assigned yet.</div>`}
        ${cables.map((run) => {
          const others = conduitsOfRun(run, conduits)
          const position = (run.conduitIds || []).indexOf(conduitId)
          return html`
            <div class="list-item ${run.status === 'removed' ? 'removed' : ''}" key=${run.id}>
              <div>
                <div><${RouteLink} tab="cables" id=${run.id}>${cableName(run, deviceNameById)}<//></div>
                ${run.cableLabel && html`<div class="meta">${deviceNameById.get(run.fromDeviceId) || '?'} to ${deviceNameById.get(run.toDeviceId) || '?'}</div>`}
                <div class="meta">
                  ${others.length > 1
                    ? `Passes through ${others.map((c) => c.name).join(', then ')}`
                    : 'Only in this conduit'}
                  ${run.status === 'removed' ? ' | removed' : ''}
                </div>
              </div>
              <div class="row-actions">
                ${others.length > 1 && html`
                  <button title="Pass through this conduit earlier" disabled=${position <= 0}
                    onClick=${() => moveForCable(run, -1)}>Earlier</button>
                  <button title="Pass through this conduit later" disabled=${position >= others.length - 1}
                    onClick=${() => moveForCable(run, 1)}>Later</button>
                `}
                <button onClick=${() => setCables((conduit.cableIds || []).filter((id) => id !== run.id))}>Take out</button>
              </div>
            </div>
          `
        })}
        ${conduit.status !== 'removed' && html`
          <div class="row-actions">
            <select value=${toAdd} onChange=${(e) => setToAdd(e.target.value)} aria-label="Cable to add">
              <option value="">Add a cable…</option>
              ${candidates.map((r) => html`<option value=${r.id} key=${r.id}>${cableName(r, deviceNameById)}</option>`)}
            </select>
            <button disabled=${!toAdd} onClick=${addCable}>Add cable</button>
          </div>
        `}
        <h3>Attachments</h3>
        <${AttachmentList} ownerType="conduit" ownerId=${conduitId} />
      `}
    </div>
  `
}

const BUS_FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'e.g. Main NMEA 2000 backbone' },
  {
    key: 'cableClass',
    label: 'Cable class',
    type: 'select',
    options: BUS_CLASSES,
    blankLabel: 'Not set',
    clearable: true,
    hint: 'Micro or mini (light cable) or maxi (heavy cable). It sets the length limit the check uses.'
  },
  { key: 'length', label: 'Backbone length', type: 'number', clearable: true, hint: 'Cable length between the two ends.' },
  { key: 'lengthUnit', label: 'Length unit', type: 'select', options: ['m', 'ft', 'in', 'cm', 'mm'], blankLabel: 'Not set', clearable: true },
  { key: 'terminatorA', label: 'Terminator at the first end', type: 'checkbox' },
  { key: 'terminatorB', label: 'Terminator at the second end', type: 'checkbox' },
  { key: 'supplyRatingA', label: 'Supply rating (A)', type: 'number', clearable: true, hint: 'The fuse or supply device the bus is rated for. The bus current is checked against it.' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
  { key: 'taps', label: 'Taps', type: 'busTaps', hint: 'Each device on the bus: its port, the drop length from the backbone (m), where it sits along the backbone, and whether it feeds power in (and from which fuse, breaker or source).' }
]

// The rows of the taps of a backbone in the form: device, port, drop length,
// place along the backbone and the power feed.
function TapsField ({ value, onChange }) {
  const { items: devices } = useResourceList('wiringDevices')
  const options = devices.filter((d) => d.status !== 'removed' && d.role !== 'enclosure').sort((a, b) => a.name.localeCompare(b.name))
  const byId = new Map(devices.map((d) => [d.id, d]))
  const setRow = (i, patch) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const portsOf = (id) => ((byId.get(id) || {}).terminals || []).filter((t) => t.conductor === 'signal' && t.name).map((t) => t.name)
  const add = () => onChange([...value, { ...blankTap(), port: NMEA2000_PORT }])
  return html`
    <div class="tap-rows" data-testid="tap-rows">
      ${value.map((row, i) => html`
        <div class="tap-row" key=${i} data-testid="tap-row">
          <select value=${row.deviceId} aria-label="Device" onChange=${(e) => setRow(i, { deviceId: e.target.value })}>
            <option value="">Choose a device...</option>
            ${options.map((d) => html`<option value=${d.id} key=${d.id}>${d.name}</option>`)}
          </select>
          <input type="text" value=${row.port} placeholder="Port" aria-label="Port" list=${'tap-ports-' + i}
            onInput=${(e) => setRow(i, { port: e.target.value })} />
          <datalist id=${'tap-ports-' + i}>${[...new Set([NMEA2000_PORT, ...portsOf(row.deviceId)])].map((p) => html`<option value=${p} key=${p} />`)}</datalist>
          <input type="number" step="any" min="0" value=${row.dropLength} placeholder="Drop (m)" aria-label="Drop length in meters"
            onInput=${(e) => setRow(i, { dropLength: e.target.value })} />
          <input type="number" step="any" min="0" value=${row.along} placeholder="Along" aria-label="Position along the backbone"
            onInput=${(e) => setRow(i, { along: e.target.value })} />
          <label class="check-inline"><input type="checkbox" class="checkbox-input" checked=${row.powerFeed} aria-label="Power feed"
            onChange=${(e) => setRow(i, { powerFeed: e.target.checked })} /> Power feed</label>
          ${row.powerFeed && html`
            <select value=${row.fedFromDeviceId} aria-label="Fed from" onChange=${(e) => setRow(i, { fedFromDeviceId: e.target.value })}>
              <option value="">Fed from...</option>
              ${options.map((d) => html`<option value=${d.id} key=${d.id}>${d.name}</option>`)}
            </select>
          `}
          <button type="button" onClick=${() => onChange(value.filter((_, j) => j !== i))}>Remove</button>
        </div>
      `)}
      <button type="button" onClick=${add} data-testid="tap-add">+ Add tap</button>
    </div>
  `
}

// GET /buses: the derived data and checks of every live backbone.
function useBuses (reloadKey = 0) {
  const [state, setState] = useState({ loading: true, error: null, data: null })
  useEffect(() => {
    let cancelled = false
    fetch(`${ROUTES_BASE}/buses`)
      .then((res) => { if (!res.ok) throw new Error(`buses: ${res.status}`); return res.json() })
      .then((data) => { if (!cancelled) setState({ loading: false, error: null, data }) })
      .catch((err) => { if (!cancelled) setState({ loading: false, error: err.message, data: null }) })
    return () => { cancelled = true }
  }, [reloadKey])
  return state
}

function BusesList ({ onSelect }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const [text, setText] = useState('')
  const { loading, error, retry, items } = useResourceList('wiringBackbones', reloadKey)
  const { data } = useBuses(reloadKey)
  const [showRemoved, setShowRemoved] = useShowRemoved('buses')
  const rows = sortBusRows(busRows(items, data))
  const removedCount = rows.filter((r) => r.removed).length
  const BUS_VERDICT_RANK = { fail: 0, warning: 1, cannot: 2, ok: 3 }
  const [sort, setSort, sorted] = useSort('buses', {
    name: (r) => r.name,
    devices: (r) => r.deviceCount,
    check: (r) => (r.verdict ? BUS_VERDICT_RANK[r.verdict] : null)
  })
  const visible = sorted(filterBuses(rows, text).filter((r) => matchesRemoved({ status: r.removed ? 'removed' : 'active' }, showRemoved)))
  const create = async (payload) => {
    const id = newId()
    await putResource('wiringBackbones', id, payload)
    setShowForm(false)
    onSelect(id)
  }
  return html`
    <div>
      <p class="meta">
        A bus is an NMEA 2000 backbone with the devices tapped onto it. Its length, drops, terminators and load are checked
        (advisory). ${floorplanShown() ? 'Draw its route on the Floorplan tab and place it on a schematic page.' : 'Place it on a schematic page.'}
      </p>
      <div class="list-header">
        <button onClick=${() => setShowForm((v) => !v)}>${showForm ? 'Cancel' : '+ New bus'}</button>
      </div>
      ${showForm && html`
        <${Form} fields=${BUS_FIELDS} initial=${{ terminatorA: true, terminatorB: true }} onSubmit=${create}
          onCancel=${() => setShowForm(false)} submitLabel="Create bus" />
      `}
      ${loading && html`<div class="empty-state">Loading buses…</div>`}
      <${LoadError} message=${error} what="buses" onRetry=${retry} />
      ${!loading && !error && items.length === 0 && html`<div class="empty-state">No buses recorded yet.</div>`}
      ${items.length > 0 && html`
        <div class="filter-bar">
          <label class="form-field compact"><span>Name</span>
            <input type="text" value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Filter" />
          </label>
          <label class="check-inline">
            <input type="checkbox" class="checkbox-input" checked=${showRemoved} onChange=${(e) => setShowRemoved(e.target.checked)} />
            Show removed${removedCount > 0 ? ` (${removedCount})` : ''}
          </label>
          <${SortControl} sort=${sort} onChange=${setSort}
            options=${[{ key: 'name', label: 'Name' }, { key: 'devices', label: 'Devices' }, { key: 'check', label: 'Check result' }]} />
        </div>
      `}
      ${items.length > 0 && visible.length === 0 && html`<div class="empty-state">No buses match.</div>`}
      ${visible.map((row) => html`
        <div key=${row.id} class="list-item ${row.removed ? 'removed' : ''}" data-testid="bus-row" onClick=${() => onSelect(row.id)}>
          <div>
            <div>${row.name}</div>
            <div class="meta">${row.classText} | ${row.lengthText} | ${plural(row.deviceCount, 'device')} | ${row.lenText}</div>
          </div>
          ${row.removed ? html`<${StatusBadge} status="removed" />` : html`<${VerdictBadge} verdict=${row.verdict} />`}
        </div>
      `)}
    </div>
  `
}

function BusDetail ({ busId, onBack, onNotFound = () => {} }) {
  const undo = useUndo()
  const [bus, setBus] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const { items: devices } = useResourceList('wiringDevices')
  const { data } = useBuses(reloadKey)
  const reload = () => setReloadKey((k) => k + 1)

  useEffect(() => {
    let cancelled = false
    fetchResource('wiringBackbones', busId)
      .then((value) => { if (!cancelled) setBus(value) })
      .catch((err) => { if (cancelled) return; if (err.status) onNotFound(); else setError(err.message) })
    return () => { cancelled = true }
  }, [busId, reloadKey])

  const deviceById = new Map(devices.map((d) => [d.id, d]))
  const deviceNames = new Map(devices.map((d) => [d.id, d.name]))
  const entry = data && data.buses.find((b) => b.id === busId)
  const taps = bus ? tapRows(bus, deviceById) : []

  const save = async (payload) => { await putResource('wiringBackbones', busId, payload); setEditing(false); reload() }
  const remove = async () => {
    if (!bus || !confirmRemove(bus.name)) return
    const name = bus.name
    await deleteResource('wiringBackbones', busId)
    onBack()
    undo.offer({ message: `Bus "${name}" removed.`, onUndo: () => restoreResource('wiringBackbones', busId) })
  }
  const duplicate = async () => {
    setError(null)
    try {
      const id = newId()
      await putResource('wiringBackbones', id, duplicatePayload(bus))
      window.location.hash = hashForState({ tab: 'buses', id })
    } catch (err) { setError(err.message) }
  }
  const purge = async () => {
    setError(null)
    try {
      if (!window.confirm(purgeConfirmText('backbone', bus.name, await purgeFacts('backbone', busId)))) return
      const failure = await purgeRecord('backbone', busId, bus.name)
      if (failure) { setError(failure); return }
      onBack()
      toast(`Deleted "${bus.name}" permanently.`)
    } catch (err) { setError(err.message) }
  }

  return html`
    <div>
      <${BackLink} onClick=${onBack}>Back to buses<//>
      <${ErrorBanner} message=${error} />
      ${bus && !editing && html`
        <div class="card" data-testid="bus-detail">
          <h2>${bus.name} <${StatusBadge} status=${bus.status} /> ${bus.status !== 'removed' && html`<${VerdictBadge} verdict=${entry && entry.verdict} />`}</h2>
          <div class="meta">${classLabel(bus.cableClass)}, ${lengthText(bus)}, terminators: ${bus.terminatorA ? 'first end' : 'no first end'}, ${bus.terminatorB ? 'second end' : 'no second end'}${bus.supplyRatingA != null ? `, supply ${bus.supplyRatingA} A` : ''}</div>
          ${entry && html`<div class="meta">${entry.derived.deviceCount} devices, ${lenText(entry.derived)}, drops ${Math.round(entry.derived.totalDropM * 100) / 100} m in total${entry.derived.circuit ? `, fed from circuit ${entry.derived.circuit.name || entry.derived.circuit.id}` : ''}</div>`}
          <div class="meta">${Array.isArray(bus.route) && bus.route.length > 1 ? `Route drawn: ${bus.route.length} points` : floorplanShown() ? 'No route drawn yet. Draw it on the Floorplan tab.' : 'No route drawn.'}</div>
          ${bus.notes && html`<p>${bus.notes}</p>`}
          <div class="row-actions">
            <button onClick=${() => setEditing(true)}>Edit</button>
            <button onClick=${duplicate} data-testid="bus-duplicate">Duplicate</button>
            ${bus.status !== 'removed' && html`<button onClick=${remove}>Remove</button>`}
            ${bus.status === 'removed' && html`<button onClick=${purge} data-testid="bus-purge">Delete permanently</button>`}
            <button onClick=${() => setShowHistory((v) => !v)}>${showHistory ? 'Hide history' : 'History'}</button>
          </div>
        </div>
      `}
      ${bus && editing && html`
        <div class="card">
          <${Form} fields=${BUS_FIELDS} initial=${bus} context=${{ backboneId: busId }} onSubmit=${save} onCancel=${() => setEditing(false)} />
        </div>
      `}
      ${showHistory && html`<${ChangeLog} kind="backbone" id=${busId} />`}
      ${bus && html`
        <h3>Taps (${taps.length})</h3>
        ${taps.length === 0 && html`<div class="empty-state">No devices on this bus yet. Edit the bus to add taps.</div>`}
        ${taps.length > 0 && html`
          <table class="cables-table bus-taps" data-testid="bus-taps">
            <thead><tr><th>Device</th><th>Port</th><th>Drop</th><th>Along</th><th>LEN</th><th>Power feed</th></tr></thead>
            <tbody>
              ${taps.map((t) => html`
                <tr key=${t.key}>
                  <td><${DeviceLink} id=${t.deviceId} names=${deviceNames} devices=${deviceById} /></td>
                  <td>${t.port || '-'}</td>
                  <td>${t.dropText}</td>
                  <td>${t.alongText || '-'}</td>
                  <td>${t.lenText}</td>
                  <td>${t.powerFeed ? html`yes${t.fedFromId ? html`, from <${DeviceLink} id=${t.fedFromId} names=${deviceNames} devices=${deviceById} />` : ' (source not set)'}` : ''}</td>
                </tr>
              `)}
            </tbody>
          </table>
        `}
        <h3>Checks</h3>
        <${BusChecks} entry=${bus.status === 'removed' ? null : entry} />
        <h3>Attachments</h3>
        <${AttachmentList} ownerType="backbone" ownerId=${busId} />
      `}
    </div>
  `
}

// The "On the bus" section of the device page: every live backbone this
// device is a tap on.
function OnTheBus ({ device }) {
  const { items } = useResourceList('wiringBackbones')
  const deviceId = device.id
  const len = device.len
  const on = busesOfDevice(deviceId, items)
  if (!isBusDevice(device, items)) return null
  return html`
    <div class="on-the-bus device-block" data-testid="on-the-bus">
      <h3>On the bus</h3>
      ${len != null && html`<div class="meta" data-testid="device-len">LEN ${len} (${Math.round(len * 50)} mA)</div>`}
      ${on.length === 0 && html`<div class="meta">LEN ${len}, not on a bus yet.</div>`}
      ${on.map(({ backbone, taps }) => html`
        <div class="meta" key=${backbone.id} data-testid="on-the-bus-row">
          <${RouteLink} tab="buses" id=${backbone.id}>${backbone.name}<//>:
          ${taps.map((t, i) => html`<span key=${i}>${i > 0 ? '; ' : ' '}${t.port ? `port ${t.port}, ` : ''}drop ${t.dropLength != null ? `${t.dropLength} m` : 'length not set'}${t.along != null ? `, ${t.along} ${backbone.lengthUnit || 'm'} along` : ''}${t.powerFeed ? ', power feed' : ''}</span>`)}
          ${len != null ? `, LEN ${len}` : ', no LEN'}
        </div>
      `)}
    </div>
  `
}

const ICON_MOON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
const ICON_SUN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>'

function ThemeToggle ({ theme, onToggle }) {
  const toDark = theme !== 'dark'
  return html`
    <button class="theme-toggle" onClick=${onToggle}
      title=${toDark ? 'Switch to the red night theme' : 'Switch to the light theme'}
      aria-label=${toDark ? 'Switch to the red night theme' : 'Switch to the light theme'}
      dangerouslySetInnerHTML=${{ __html: toDark ? ICON_MOON : ICON_SUN }}></button>
  `
}

// The route lives in the address bar (see router.js). `route` mirrors it;
// navigate writes the hash only when it differs from the current one, so
// history is not spammed, and a hashchange (back, forward, a pasted link)
// parses it back.
function useRoute (onExternalChange) {
  const [route, setRoute] = useState(() => parseHash(window.location.hash))
  useEffect(() => {
    // An unknown tab falls back to the default; the address bar follows.
    const settle = () => {
      const parsed = parseHash(window.location.hash)
      const hash = hashForState(parsed)
      if (window.location.hash && window.location.hash !== hash) window.history.replaceState(null, '', hash)
      setRoute(parsed)
    }
    settle()
    const onHash = () => { if (onExternalChange) onExternalChange(); settle() }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const navigate = (next, { replace = false } = {}) => {
    const hash = hashForState(next)
    const current = hashForState(parseHash(window.location.hash))
    if (hash !== current) {
      if (replace) window.history.replaceState(null, '', hash)
      else window.location.hash = hash
    }
    setRoute(parseHash(hash))
  }
  return [route, navigate]
}

function NotFoundNotice ({ message, onClose }) {
  return html`
    <div class="error-banner" role="status" data-testid="not-found">
      ${message} <button type="button" class="link-btn" onClick=${onClose}>Dismiss</button>
    </div>
  `
}

// The Changes tab reads the devices once so a device group shows its icon.
function ChangesFromApp () {
  const { items } = useResourceList('wiringDevices')
  return html`<${ChangesTab} devices=${items} routesBase=${ROUTES_BASE} />`
}

function AppBody () {
  const settings = useSettings()
  const [theme, toggleTheme] = useTheme(settings.autoTheme)
  setFloorplanShown(settings.showFloorplan)
  const floorplanOn = settings.showFloorplan !== false
  const [notFound, setNotFound] = useState(null)
  const undo = useUndo()
  const [route, navigate] = useRoute(() => setNotFound(null))
  const { tab, id } = route

  // Leaving a view finishes whatever an open undo message was waiting to do.
  const go = (next, opts) => { setNotFound(null); undo.flush(); navigate(next, opts) }
  const switchTab = (nextTab) => go({ tab: nextTab, id: null })
  const open = (nextTab) => (nextId) => go({ tab: nextTab, id: nextId })
  const back = (nextTab) => () => go({ tab: nextTab, id: null })
  // An unknown or removed id shows the list with a short notice.
  const missing = (nextTab) => (message) => {
    navigate({ tab: nextTab, id: null }, { replace: true })
    setNotFound(message)
  }
  const named = { circuits: 'circuit', cables: 'cable', devices: 'device', conduits: 'conduit', buses: 'bus' }
  const detailMissing = (nextTab) => () => missing(nextTab)(`That ${named[nextTab]} was not found.`)
  const nav = [
    ['dashboard', 'Dashboard'], ['circuits', 'Circuits'], ['cables', 'Cables'], ['devices', 'Devices'], ['batteries', 'Batteries'], ['solar', 'Solar'], ['conduits', 'Conduits'], ['buses', 'Buses'],
    ['load', 'Load Summary'], ['zones', 'Zones'], ['schematics', 'Schematics'], ['floorplan', 'Floorplan'], ['changes', 'Changes']
  ].filter(([key]) => key !== 'floorplan' || floorplanOn)
  const cableForm = (props) => html`<${CableForm} ...${props} />`
  // With the Floorplan tab turned off, a link or bookmark to it opens the Dashboard.
  useEffect(() => {
    if (tab === 'floorplan' && !floorplanOn) navigate({ tab: 'dashboard', id: null }, { replace: true })
  }, [tab, floorplanOn])

  return html`
    <div>
      <${UpdateHint} />
      <header>
        <h1>Wiring Documentation${settings.demoMode === true && html`<span class="demo-note" data-testid="demo-note">Demo: sample boat, edits reset on restart</span>`}</h1>
        <${ThemeToggle} theme=${theme} onToggle=${toggleTheme} />
      </header>
      <${TabBar} nav=${nav} tab=${tab} onSwitch=${switchTab} />
      <main>
      ${notFound && html`<${NotFoundNotice} message=${notFound} onClose=${() => setNotFound(null)} />`}
      ${tab === 'dashboard' && html`<${DashboardTab} />`}
      ${tab === 'circuits' && !id && html`<${CircuitsList} onSelect=${open('circuits')} />`}
      ${tab === 'circuits' && id && html`
        <${CircuitDetail} key=${id} circuitId=${id} onBack=${back('circuits')} onNotFound=${detailMissing('circuits')} />
      `}
      ${tab === 'cables' && !id && html`<${CablesList} />`}
      ${tab === 'cables' && id && html`
        <${CableDetail} key=${id} cableId=${id} onBack=${back('cables')} onNotFound=${detailMissing('cables')} />
      `}
      ${tab === 'devices' && !id && html`<${DevicesList} onSelect=${open('devices')} />`}
      ${tab === 'devices' && id && html`
        <${DeviceDetail} key=${id} deviceId=${id} onBack=${back('devices')} onNotFound=${detailMissing('devices')} />
      `}
      ${tab === 'conduits' && !id && html`<${ConduitsList} onSelect=${open('conduits')} />`}
      ${tab === 'conduits' && id && html`
        <${ConduitDetail} key=${id} conduitId=${id} onBack=${back('conduits')} onNotFound=${detailMissing('conduits')} />
      `}
      ${tab === 'buses' && !id && html`<${BusesList} onSelect=${open('buses')} />`}
      ${tab === 'buses' && id && html`
        <${BusDetail} key=${id} busId=${id} onBack=${back('buses')} onNotFound=${detailMissing('buses')} />
      `}
      ${tab === 'batteries' && html`<${BatteriesTab} />`}
      ${tab === 'solar' && html`<${SolarTab} />`}
      ${tab === 'load' && html`<${LoadSummary} />`}
      ${tab === 'zones' && html`<${ZonesManager} />`}
      ${tab === 'schematics' && html`<${SchematicsTab} renderCableForm=${cableForm}
        selectedId=${id} onSelect=${open('schematics')} onNotFound=${missing('schematics')} />`}
      ${tab === 'changes' && html`<${ChangesFromApp} />`}
      ${tab === 'floorplan' && floorplanOn && html`<${FloorplanTab} renderCableForm=${cableForm}
        planId=${id} onPlanChange=${(planId) => go({ tab: 'floorplan', id: planId })} onNotFound=${missing('floorplan')} />`}
      </main>
    </div>
  `
}

function App () {
  return html`<${UndoProvider}><${AppBody} /><//>`
}

// index.html's "Loading…" placeholder is static markup, not something
// Preact rendered, and Preact's diffing tries to reuse existing container
// children rather than replacing them outright, so it's left behind
// as a stray node unless cleared first.
const container = document.getElementById('app')
container.textContent = ''
render(html`<${App} />`, container)
