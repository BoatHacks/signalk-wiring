import { html, useState, useEffect, useLayoutEffect, useRef } from './vendor/preact-standalone.module.js'
import { newId } from './ids.js'
import { FloorplanLegend } from './floorplanLegend.js'
import { deviceIconUrl } from './deviceIcons.js'
import {
  calibrationFromClicks, parseSvgSize, pxToMeters, pointToPx, applyClick, waypointFromClick,
  moveWaypoint, removeWaypoint, insertWaypoint, routePoints, routeLength, circuitMembers, planShowsPoint,
  metersToLengthUnit, lengthDirection, metersToPx, arrowHeadPoints, conduitRoutePoints, unroutedCables,
  conduitMembers, effectiveCableRoute, cornerArrows, routeEndAction, routeWithEnd, continuationMarks,
  escapeStep, deleteStep, followDevice, nearestLine, busRoutePoints, unroutedBuses, busTapMarks
} from './floorplan.js'
import { hashForState } from './router.js'
import { isTypingTarget, wireLineStyle, scaledDash, isDoubleTap, deviceHash } from './schematic.js'
import { pickTarget } from './touchTargets.js'
import { pinchStep, pinchView, DEAD_ZONE_PX } from './touchGestures.js'
import { useUndo } from './undoBar.js'
import { offerCableUndo } from './canvasRemoval.js'
import { cableName } from './conduits.js'
import {
  initialConnect, connectPickDevice, connectAddWaypoint, connectUndo, connectCanFinish, connectHint, connectionFields
} from './connectTool.js'
import { startValues } from './quickCable.js'
import { CablePopover } from './cablePopover.js'
import { useSettings, wireRunInitialValues } from './settings.js'
import { useLive } from './live.js'
import { LiveLock, LiveReading, LiveBar } from './liveMarks.js'
import { roleShape, shapePath } from './roles.js'
import { visibleLabels, labelWidth, labelSide } from './floorLabels.js'
import {
  loadLayers, saveLayers, toggleLayer, toggleRole, roleShown, rolesPresent, focusSet, LAYER_SWITCHES
} from './floorLayers.js'
import { deviceFacts, cableFacts, conduitFacts, busFacts } from './floorSelection.js'
import { SelectionPanel, SelectionList } from './floorSelectionPanel.js'
import { checkAll } from './cableChecks.js'
import { limitsFrom } from './cableCheckView.js'
import { framePoints, frameBox } from './floorFrame.js'
import { splitOn, loadSplit, saveSplit, shownPlans, missingAxisOffer, loadPanel, savePanel, peekLine } from './floorplanSwitch.js'
import { bundleRoutes, uncoveredPieces, bundleWidth } from './floorBundles.js'
import { clusterMarkers, clusterRadius } from './floorCluster.js'
import { placementBlock, isInside, contentsOf } from './enclosures.js'

const RESOURCE_BASE = '/signalk/v2/api/resources'
const ROUTES_BASE = '/plugins/signalk-wiring'
const MIN_ZOOM_SPAN = 0.02 // smallest visible fraction of the drawing
const CLICK_SLOP_PX = 4

// Small local copies of app.js helpers; importing app.js from here would
// make the two modules import each other (same reasoning as loadSummary.js).
async function fetchPlans () {
  const res = await fetch(`${RESOURCE_BASE}/wiringPlans`)
  if (!res.ok) throw new Error(`failed to load plans: ${res.status}`)
  return Object.values(await res.json())
}

async function fetchList (type) {
  const res = await fetch(`${RESOURCE_BASE}/${type}`)
  if (!res.ok) throw new Error(`failed to load ${type}: ${res.status}`)
  return Object.values(await res.json())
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
  if (!res.ok) throw new Error(await refusalMessage(res, failureMessage(res.status)))
}

async function deleteResource (type, id) {
  const res = await fetch(`${RESOURCE_BASE}/${type}/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(failureMessage(res.status))
}

async function putPlan (id, value) {
  const res = await fetch(`${RESOURCE_BASE}/wiringPlans/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  })
  if (!res.ok) throw new Error(failureMessage(res.status))
}

function failureMessage (status) {
  if (status === 401) return 'You need to be logged into the SignalK admin UI to do this.'
  return `Request failed (server responded ${status}).`
}

// Pixel size of a PNG/JPEG/WebP, read by letting the browser decode it.
function rasterSize (blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img.naturalWidth > 0 ? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight } : null)
    }
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null) }
    img.src = url
  })
}

// A wire run or conduit as fetched also lists its assignments. Writing a
// whole record back must not carry that list along: it could be stale and
// would replace what the conduit page saved in the meantime.
function withoutAssignments (record) {
  const { conduitIds, cableIds, ...rest } = record
  return rest
}

// Splits a list of drawing points (null where a point is hidden or has no
// position in this view) into the runs of consecutive visible points that
// can be drawn as lines.
function visibleSegments (pxs) {
  const segments = []
  let current = []
  for (const px of pxs) {
    if (px) current.push(px)
    else { if (current.length > 1) segments.push(current); current = [] }
  }
  if (current.length > 1) segments.push(current)
  return segments
}

function numberOrNull (text) {
  const n = parseFloat(text)
  return Number.isFinite(n) ? n : null
}

function NewPlanForm ({ onCreated, onError }) {
  const [name, setName] = useState('')
  const [view, setView] = useState('top')
  const [zMin, setZMin] = useState('')
  const [zMax, setZMax] = useState('')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (!name.trim() || !file) return
    setBusy(true)
    onError(null)
    try {
      const id = newId()
      await putPlan(id, {
        name: name.trim(),
        view,
        zMin: view === 'top' ? numberOrNull(zMin) : null,
        zMax: view === 'top' ? numberOrNull(zMax) : null
      })
      const res = await fetch(`${ROUTES_BASE}/plans/${id}/image`, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file
      })
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}))
        throw new Error(detail.error || failureMessage(res.status))
      }
      setName(''); setZMin(''); setZMax(''); setFile(null)
      onCreated(id)
    } catch (err) {
      onError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return html`
    <form class="form-box" onSubmit=${submit}>
      <h3>Add a plan</h3>
      <p class="meta">
        Upload the drawing as SVG, PNG, JPEG or WebP. SVG stays sharp when
        zoomed; a photo or scan works too. DXF and DWG files are not
        supported; export SVG from the CAD tool instead.
      </p>
      <label class="form-field"><span>Name</span>
<input value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Main deck" /></label>
      <label class="form-field"><span>View</span>
<select value=${view} onChange=${(e) => setView(e.target.value)}>
          <option value="top">Top-down</option>
          <option value="side">Side</option>
        </select>
      </label>
      ${view === 'top' && html`
        <label class="form-field"><span>Lowest height shown (m, optional)</span>
<input type="number" step="any" value=${zMin} onInput=${(e) => setZMin(e.target.value)} />
        </label>
        <label class="form-field"><span>Highest height shown (m, optional)</span>
<input type="number" step="any" value=${zMax} onInput=${(e) => setZMax(e.target.value)} />
        </label>
      `}
      <label class="form-field"><span>Drawing file</span>
<input type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" onChange=${(e) => setFile(e.target.files[0] || null)} />
      </label>
      <button type="submit" disabled=${busy || !name.trim() || !file}>${busy ? 'Uploading…' : 'Add plan'}</button>
    </form>
  `
}

function isPlaced (device) {
  return device.posX != null || device.posY != null || device.posZ != null
}

function devicePosition (device) {
  return { x: device.posX ?? null, y: device.posY ?? null, z: device.posZ ?? null }
}

// Pan (drag) and zoom (wheel, buttons) work by changing the SVG viewBox, so
// the drawing and everything overlaid on it share one coordinate space.
// Markers and routes are drawn in that space from the boat coordinates
// through the plan's calibration; edits convert back the same way.
function PlanViewer ({ plan, data, ctx, actions, calibrating, onCalibrate, onSaved, onError }) {
  const svgRef = useRef(null)
  const [size, setSize] = useState(null)
  const [sizeError, setSizeError] = useState(null)
  const [box, setBox] = useState(null)
  const [clicks, setClicks] = useState([])
  const [distance, setDistance] = useState('')
  const [flip, setFlip] = useState(false)
  const [ghost, setGhost] = useState(null) // a marker being dragged: { kind, key, px }
  const drag = useRef(null)
  const touches = useRef(new Map()) // touch pointers down, by pointerId
  const gesture = useRef(null) // a two-finger pan and zoom in progress (plan 0031)
  const lastTap = useRef(null) // the last tap on a device marker, for the double tap
  const [hoverId, setHoverId] = useState(null) // the device marker under the pointer
  const [viewPx, setViewPx] = useState({ width: 900, height: 400 }) // the canvas on screen, for clusters
  const ready = !!size
  // The canvas also changes size without a window resize (the split switch).
  useEffect(() => {
    const measure = () => {
      const r = svgRef.current && svgRef.current.getBoundingClientRect()
      if (r && r.width > 0 && r.height > 0) setViewPx((v) => (v.width === r.width && v.height === r.height ? v : { width: r.width, height: r.height }))
    }
    measure()
    const observer = window.ResizeObserver && svgRef.current ? new window.ResizeObserver(measure) : null
    if (observer) observer.observe(svgRef.current)
    window.addEventListener('resize', measure)
    return () => {
      if (observer) observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ready])

  const imageUrl = `${ROUTES_BASE}/plans/${plan.id}/image`
  const cal = plan.calibration

  // The view box around the wiring on this plan, or around the highlighted
  // items; the whole drawing when there is neither (plan 0058).
  const wiringBox = () => {
    const rect = svgRef.current && svgRef.current.getBoundingClientRect()
    const aspect = rect && rect.height > 0 ? rect.width / rect.height : 0
    const box = (only) => frameBox(framePoints(plan, data, ctx.layers, only), size, aspect)
    return (ctx.highlight && box(ctx.highlight)) || box(null) || { ...size }
  }
  // Framed once, when the drawing appears.
  useLayoutEffect(() => { if (ready) setBox(wiringBox()) }, [ready])

  useEffect(() => {
    let cancelled = false
    setSize(null); setSizeError(null); setBox(null)
    fetch(imageUrl)
      .then(async (res) => {
        if (!res.ok) throw new Error(failureMessage(res.status))
        if ((res.headers.get('Content-Type') || '').startsWith('image/svg')) {
          return parseSvgSize(await res.text())
        }
        return rasterSize(await res.blob())
      })
      .then((parsed) => {
        if (cancelled) return
        if (!parsed) {
          setSizeError('The size of the drawing could not be read. For SVG, re-export it with a viewBox or a width and height.')
          return
        }
        setSize(parsed)
        setBox({ ...parsed })
      })
      .catch((err) => { if (!cancelled) setSizeError(err.message) })
    return () => { cancelled = true }
  }, [imageUrl])

  // Calibration is started from the panel (plan 0056), so start clean each time.
  useEffect(() => { setClicks([]); setDistance('') }, [calibrating])

  if (sizeError) return html`<div class="error-banner">${sizeError}</div>`
  if (!size || !box) return html`<p class="meta">Loading drawing…</p>`

  const toDrawing = (e) => {
    const svg = svgRef.current
    const pt = svg.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    const p = pt.matrixTransform(svg.getScreenCTM().inverse())
    return [p.x, p.y]
  }

  const zoomAt = (factor, center) => {
    const [cx, cy] = center || [box.x + box.width / 2, box.y + box.height / 2]
    const width = Math.min(size.width * 4, Math.max(size.width * MIN_ZOOM_SPAN, box.width * factor))
    const height = width * (size.height / size.width)
    setBox({
      width,
      height,
      x: cx - ((cx - box.x) / box.width) * width,
      y: cy - ((cy - box.y) / box.height) * height
    })
  }

  const metersAt = (e) => pxToMeters(cal, toDrawing(e))

  const onWheel = (e) => {
    e.preventDefault()
    zoomAt(e.deltaY < 0 ? 0.8 : 1.25, toDrawing(e))
  }

  const startDrag = (e, target) => {
    // Capture keeps a drag going outside the canvas; not every pointer supports it.
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch (_) { /* unsupported pointer */ }
    drag.current = {
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, target
    }
  }

  const onPointerDown = (e) => {
    if (e.pointerType === 'touch' && touches.current.size >= 2) return
    // A finger gets an invisible hit area of about 44 px around each marker
    // and cluster (plan 0031): a press that missed the drawn marker but is
    // inside the area acts on that marker. A mouse or pen sees no change.
    const hit = e.pointerType === 'touch' ? touchTargetAt(e) : null
    if (hit && hit.kind === 'cluster') {
      e.stopPropagation()
      pickCluster(hit.cluster)
      return
    }
    if (hit) { onMarkerDown(e, hit.target); return }
    startDrag(e, null)
  }

  // A device is dragged out of a cluster list by its grip: the device follows the
  // pointer over the plan (out of its cluster while it moves) and is saved where
  // it is dropped on the plan. Released anywhere else, nothing changes.
  const startListDrag = (e, id) => {
    e.preventDefault(); e.stopPropagation()
    const startX = e.clientX; const startY = e.clientY
    let moved = false
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) <= CLICK_SLOP_PX) return
      moved = true
      setGhost({ kind: 'device', key: id, px: toDrawing(ev) })
    }
    const end = (ev, drop) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      setGhost(null)
      if (!drop || !moved || !svgRef.current) return
      const r = svgRef.current.getBoundingClientRect()
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return
      const [a, b] = metersAt(ev)
      actions.moveDevice(id, plan.view, a, b)
      ctx.closeList()
    }
    const up = (ev) => end(ev, true)
    const cancel = (ev) => end(ev, false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  // The panel's cluster list drags its devices onto this plan.
  ctx.dragHandlers.set(plan.id, startListDrag)

  // The marker, waypoint or cluster whose hit area holds this press, if any.
  const touchTargetAt = (e) => {
    const [x, y] = toDrawing(e)
    const cands = []
    for (const { device, px } of deviceMarks) {
      if (!clustered.has(device.id)) cands.push({ kind: 'marker', x: px[0], y: px[1], target: { kind: 'device', key: device.id } })
    }
    for (const w of waypointMarkers) cands.push({ kind: 'marker', x: w.px[0], y: w.px[1], target: { kind: 'waypoint', key: w.index } })
    for (const m of midMarkers) cands.push({ kind: 'marker', x: m.px[0], y: m.px[1], target: { kind: 'mid', key: m.index } })
    for (const c of clusterSet.clusters) cands.push({ kind: 'cluster', x: c.x / pxPerUnit, y: c.y / pxPerUnit, cluster: c })
    return pickTarget({ x, y }, cands, 'touch', pxPerUnit)
  }

  // Two fingers pan and pinch the view. A second finger first cancels the
  // one-finger drag (a marker returns to where it was, nothing is saved).
  // Lifting one finger ends the gesture; the finger left does nothing until it
  // is lifted too.
  const cancelDrag = () => { drag.current = null; setGhost(null) }
  const onTouchDownCapture = (e) => {
    if (e.pointerType !== 'touch') return
    if (touches.current.size === 0) gesture.current = null
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.current.size < 2) return
    e.stopPropagation()
    try { svgRef.current.setPointerCapture(e.pointerId) } catch (_) { /* unsupported pointer */ }
    if (gesture.current && !gesture.current.ended) return
    cancelDrag()
    const ids = [...touches.current.keys()].slice(0, 2)
    const start = ids.map((id) => touches.current.get(id))
    gesture.current = { ids, start, last: start, active: false, ended: false, view: { x: box.x, y: box.y, w: box.width, h: box.height } }
  }
  const touchMoved = (e) => {
    if (e.pointerType !== 'touch' || !touches.current.has(e.pointerId)) return false
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (!g) return false
    if (g.ended) return true
    const pair = g.ids.map((id) => touches.current.get(id))
    if (!pair[0] || !pair[1]) return true
    const step = pinchStep(g.active ? g.last : g.start, pair, g.active ? 0 : DEAD_ZONE_PX)
    if (!g.active) {
      if (step.idle) return true
      g.active = true
    }
    g.view = pinchView(g.view, svgRef.current.getBoundingClientRect(), step, { minW: size.width * MIN_ZOOM_SPAN, maxW: size.width * 4 })
    g.last = pair
    setBox({ x: g.view.x, y: g.view.y, width: g.view.w, height: g.view.h })
    return true
  }
  const touchEnded = (e) => {
    if (e.pointerType !== 'touch') return false
    touches.current.delete(e.pointerId)
    const g = gesture.current
    if (!g) return false
    g.ended = true
    if (touches.current.size === 0) gesture.current = null
    return true
  }

  // A marker takes the press itself so dragging it moves the marker, not the view.
  const onMarkerDown = (e, target) => {
    e.stopPropagation()
    if (calibrating) return
    if (ctx.tool === 'connect') {
      if (target.kind === 'device') actions.connectDevice(target.key)
      return
    }
    if (ctx.tool === 'live') {
      if (target.kind === 'device') actions.liveToggle(target.key)
      return
    }
    startDrag(e, target)
  }

  const onPointerMove = (e) => {
    if (touchMoved(e)) return
    const d = drag.current
    if (!d) return
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > CLICK_SLOP_PX) d.moved = true
    if (!d.moved) return
    if (d.target) {
      setGhost({ ...d.target, px: toDrawing(e) })
      return
    }
    const rect = svgRef.current.getBoundingClientRect()
    const scale = box.width / rect.width
    setBox({ ...box, x: box.x - (e.clientX - d.lastX) * scale, y: box.y - (e.clientY - d.lastY) * scale })
    d.lastX = e.clientX; d.lastY = e.clientY
  }

  const onPointerUp = (e) => {
    if (touchEnded(e)) return
    const d = drag.current
    drag.current = null
    setGhost(null)
    if (!d) return

    if (d.target) {
      if (d.moved) {
        const [a, b] = metersAt(e)
        if (d.target.kind === 'device') actions.moveDevice(d.target.key, plan.view, a, b)
        else if (d.target.kind === 'mid') actions.insertWaypoint(d.target.key, plan.view, a, b)
        else actions.moveWaypoint(d.target.key, plan.view, a, b)
      } else if (d.target.kind === 'device') {
        const tap = { id: d.target.key, t: Date.now(), x: e.clientX, y: e.clientY }
        if (ctx.tool === 'select' && isDoubleTap(lastTap.current, tap)) { lastTap.current = null; window.location.hash = deviceHash(d.target.key); return }
        lastTap.current = tap
        actions.selectDevice(d.target.key)
      } else if (d.target.kind === 'waypoint') {
        actions.selectWaypoint(d.target.key)
      }
      return
    }

    if (d.moved) return
    if (calibrating) {
      if (clicks.length < 2) setClicks([...clicks, toDrawing(e)])
    } else if (!cal) {
      if (ctx.tool !== 'select') onError('Calibrate this plan first, so clicks can be turned into positions.')
    } else if (ctx.tool === 'place') {
      const [a, b] = metersAt(e)
      actions.placeDevice(plan.view, a, b)
    } else if (ctx.tool === 'route') {
      // With no wire run or conduit chosen, the first cable or conduit clicked is chosen.
      if (!ctx.runId && !ctx.conduitId && !ctx.busId && pickLineAt(e)) return
      const [a, b] = metersAt(e)
      actions.addWaypoint(plan.view, a, b)
    } else if (ctx.tool === 'connect') {
      const [a, b] = metersAt(e)
      actions.connectWaypoint(plan.view, a, b)
    } else if (!(ctx.tool === 'select' && pickLineAt(e))) {
      actions.clearSelection()
    }
  }

  // Selects the cable, conduit or backbone line at a press, if there is one.
  const pickLineAt = (e) => {
    const lines = [...runLines.map((l) => ({ id: l.id, kind: 'run', pts: l.pts })), ...conduitLines.map((l) => ({ id: l.id, kind: 'conduit', pts: l.pts })), ...busLines.map((l) => ({ id: l.id, kind: 'bus', pts: l.pts }))]
    const hit = nearestLine(toDrawing(e), lines, (e.pointerType === 'touch' ? 22 : 8) / pxPerUnit)
    if (!hit) return false
    if (hit.kind === 'run') actions.selectRun(hit.id); else if (hit.kind === 'bus') actions.selectBus(hit.id); else actions.selectConduit(hit.id)
    return true
  }
  const listHere = ctx.list && ctx.list.planId === plan.id ? ctx.list : null
  const pickCluster = (c) => ctx.openList(listHere && listHere.key === c.id ? null : { type: 'cluster', planId: plan.id, key: c.id, ids: c.ids })

  const stopCalibrating = () => { onCalibrate(false); setClicks([]) }

  const saveCalibration = async () => {
    try {
      const calibration = calibrationFromClicks(clicks[0], clicks[1], parseFloat(distance), { flip })
      await putPlan(plan.id, { ...plan, calibration })
      stopCalibrating()
      onSaved()
    } catch (err) {
      onError(err.message)
    }
  }

  const unit = box.width / 90
  const distanceValid = parseFloat(distance) > 0
  const secondAxis = plan.view === 'side' ? 'height' : 'athwartships'

  // Where a marker is drawn: the dragged position while dragging, else the
  // stored one. Null when the point has no position in this view or lies
  // outside this deck plan's height range.
  const pxFor = (kind, key, point) => {
    if (ghost && ghost.kind === kind && ghost.key === key) return ghost.px
    if (!cal || !planShowsPoint(plan, point)) return null
    return pointToPx(cal, plan.view, point)
  }

  const members = ctx.members
  const layers = ctx.layers
  const focus = ctx.focus
  const labelIds = layers.names ? visibleLabels(data.devices, { hoverId, selectedId: ctx.deviceId, members, run: ctx.run }) : new Set()
  const runLines = []
  const waypointMarkers = []
  // A handle at the middle of each stretch of the chosen route: dragging it adds a point there.
  const midMarkers = []
  const midsOn = ctx.tool === 'select' || ctx.tool === 'route'
  // Where a route leaves this plan, a stub with a link to the plan it continues on.
  const continuations = []
  const addContinuations = (ownerId, points) => {
    for (const m of continuationMarks(points, plan, data.plans || [])) {
      continuations.push({ ...m, owner: ownerId, key: `${ownerId}:${m.index}:${m.dir.join(',')}` })
    }
  }
  if (cal) {
    for (const run of data.wireRuns) {
      if (run.status === 'removed') continue
      const circuit = null
      // A cable with no route of its own follows its conduits; those points
      // are the conduits' and cannot be edited as waypoints here.
      const effective = effectiveCableRoute(run, circuit, data.devicesById, data.conduitsById)
      const points = effective.points
      const ownRoute = effective.source === 'own'
      const isActive = run.id === ctx.runId
      const inCircuit = members && members.runIds.has(run.id)
      const pxs = points.map((p, i) => {
        const offset = points.length - (run.route || []).length
        const key = i - offset // index into the stored route; negative for the derived start
        return ownRoute && key >= 0 && isActive ? pxFor('waypoint', key, p) : (planShowsPoint(plan, p) ? pointToPx(cal, plan.view, p) : null)
      })
      for (const seg of layers.cables ? visibleSegments(pxs) : []) {
        runLines.push({ id: run.id, protocol: run.protocol || null, dash: wireLineStyle(run).dasharray, active: isActive, highlighted: inCircuit, points: seg.map((p) => p.join(',')).join(' '), pts: seg })
      }
      addContinuations(run.id, points)
      if (isActive && ownRoute) {
        const offset = points.length - (run.route || []).length
        points.slice(offset).forEach((p, i) => {
          const px = pxFor('waypoint', i, p)
          if (px) waypointMarkers.push({ index: i, px })
        })
        for (let i = 0; midsOn && i < pxs.length - 1; i++) {
          const a = pxs[i]; const b = pxs[i + 1]
          if (a && b) midMarkers.push({ index: i + 1 - offset, px: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], a, b })
        }
      }
    }
  }

  // The connection being drawn: from the From device through its waypoints.
  const connectLines = []
  if (cal && ctx.connectPoints) {
    const pxs = ctx.connectPoints.map((p) => (planShowsPoint(plan, p) ? pointToPx(cal, plan.view, p) : null))
    for (const seg of visibleSegments(pxs)) connectLines.push(seg.map((p) => p.join(',')).join(' '))
    ctx.connectPoints.slice(ctx.connectStartCount).forEach((p, i) => {
      const px = planShowsPoint(plan, p) ? pointToPx(cal, plan.view, p) : null
      if (px) waypointMarkers.push({ index: 1000 + i, px })
    })
  }

  // Backbones: one thick line in the signal colour, with a mark at each tap.
  const busLines = []
  const busMarks = []
  if (cal) {
    for (const backbone of data.backbones || []) {
      if (backbone.status === 'removed') continue
      const isActive = backbone.id === ctx.busId
      const { points, startOffset } = busRoutePoints(backbone, data.devicesById)
      const pxs = points.map((p, i) => {
        const key = i - startOffset // index into the stored route; negative for a derived end
        return isActive && key >= 0 && key < (backbone.route || []).length ? pxFor('waypoint', key, p) : (planShowsPoint(plan, p) ? pointToPx(cal, plan.view, p) : null)
      })
      for (const seg of layers.cables ? visibleSegments(pxs) : []) {
        busLines.push({ id: backbone.id, active: isActive, points: seg.map((p) => p.join(',')).join(' '), pts: seg })
        for (const m of busTapMarks(backbone, seg)) busMarks.push({ ...m, busId: backbone.id, busName: backbone.name, unit: backbone.lengthUnit || 'm', key: `${backbone.id}:${m.tap.deviceId}:${m.tap.port || ''}` })
      }
      addContinuations(backbone.id, points)
      if (isActive) {
        points.slice(startOffset, startOffset + (backbone.route || []).length).forEach((p, i) => {
          const px = pxFor('waypoint', i, p)
          if (px) waypointMarkers.push({ index: i, px })
        })
        for (let i = 0; midsOn && i < pxs.length - 1; i++) {
          const a = pxs[i]; const b = pxs[i + 1]
          if (a && b) midMarkers.push({ index: i + 1 - startOffset, px: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], a, b })
        }
      }
    }
  }

  // Conduits are drawn under the cables, thicker, so cables along them show on top.
  const conduitLines = []
  if (cal) {
    for (const conduit of data.conduits) {
      if (conduit.status === 'removed') continue
      const isActive = conduit.id === ctx.conduitId
      const points = conduitRoutePoints(conduit)
      const pxs = points.map((p, i) => (isActive
        ? pxFor('waypoint', i, p)
        : (planShowsPoint(plan, p) ? pointToPx(cal, plan.view, p) : null)))
      for (const seg of layers.conduits ? visibleSegments(pxs) : []) {
        conduitLines.push({ id: conduit.id, active: isActive, points: seg.map((p) => p.join(',')).join(' '), pts: seg })
      }
      addContinuations(conduit.id, points)
      if (isActive) {
        points.forEach((p, i) => {
          const px = pxFor('waypoint', i, p)
          if (px) waypointMarkers.push({ index: i, px })
        })
        for (let i = 0; midsOn && i < pxs.length - 1; i++) {
          const a = pxs[i]; const b = pxs[i + 1]
          if (a && b) midMarkers.push({ index: i + 1, px: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], a, b })
        }
      }
    }
  }

  const bundleMark = (b, kind) => {
    const chosen = !!listHere && listHere.key === b.key
    const isFaded = focus && !b.ids.some((id) => (kind === 'run' ? focus.runIds : focus.conduitIds).has(id))
    const width = kind === 'run' ? bundleWidth(unit, b.count, 0.7, 0.3, 2.2) : bundleWidth(unit, b.count, 1.9, 0.4, 3.6)
    const pick = () => ctx.openList(chosen ? null : { type: 'bundle', kind, planId: plan.id, key: b.key, ids: b.ids })
    return html`
      <g key=${b.key} class="bundle ${kind} ${chosen ? 'chosen' : ''} ${isFaded ? 'faded' : ''}" data-testid="bundle"
        onPointerDown=${(e) => e.stopPropagation()} onClick=${pick}>
        <line class="bundle-line" x1=${b.a[0]} y1=${b.a[1]} x2=${b.b[0]} y2=${b.b[1]} stroke-width=${width} />
        <circle class="bundle-count-bg" cx=${b.mid[0]} cy=${b.mid[1]} r=${unit * 1.1} />
        <text class="bundle-count" data-testid="bundle-count" x=${b.mid[0]} y=${b.mid[1] + unit * 0.55} font-size=${unit * 1.5} text-anchor="middle">${b.count}</text>
        <title>${b.count} ${kind === 'run' ? 'cables' : 'conduits'} run here, click to list them</title>
      </g>
    `
  }

  // Placed markers, and which of them collapse into numbered clusters. The
  // distance is measured on screen, so zooming in splits a cluster. Only the
  // Select tool clusters: the other tools need to reach every device.
  const deviceMarks = []
  if (cal) {
    for (const device of data.devices) {
      // A device inside an enclosure is shown by the enclosure's marker.
      if (device.status === 'removed' || isInside(device)) continue
      const px = pxFor('device', device.id, devicePosition(device))
      if (!px) continue
      const lit = ctx.deviceId === device.id || (members && members.deviceIds.has(device.id)) ||
        (ctx.run && (ctx.run.fromDeviceId === device.id || ctx.run.toDeviceId === device.id)) ||
        (ctx.connect && (ctx.connect.fromId === device.id || ctx.connect.toId === device.id))
      if (!layers.devices || (!lit && !roleShown(layers, device.role))) continue
      deviceMarks.push({ device, px, lit: !!lit })
    }
  }
  const pxPerUnit = Math.min(viewPx.width / box.width, viewPx.height / box.height)
  const clusterSet = ctx.tool === 'select' && !calibrating && layers.clusters
    ? clusterMarkers(
      deviceMarks.map(({ device, px, lit }) => ({
        id: device.id, x: px[0] * pxPerUnit, y: px[1] * pxPerUnit,
        pinned: lit || (ghost && ghost.kind === 'device' && ghost.key === device.id)
      })),
      clusterRadius(unit * 2.6 * pxPerUnit)
    )
    : { clusters: [], singles: [] }
  const clustered = new Set(clusterSet.clusters.flatMap((c) => c.ids))

  // Routes along the same segment, drawn once as a thicker line with a count.
  // The route being edited stays as it is, so its points can be reached.
  const BUNDLE_TOLERANCE_PX = 3
  const bundleInput = (lines) => lines.map((l) => ({ id: l.id, points: l.active ? [] : l.pts.map((p) => [p[0] * pxPerUnit, p[1] * pxPerUnit]) }))
  const bundled = (lines) => {
    const out = bundleRoutes(bundleInput(lines), BUNDLE_TOLERANCE_PX)
    return {
      covered: out.covered,
      bundles: out.bundles.map((b) => ({ ...b, a: b.a.map((v) => v / pxPerUnit), b: b.b.map((v) => v / pxPerUnit), mid: b.mid.map((v) => v / pxPerUnit) }))
    }
  }
  const runBundles = bundled(runLines)
  const conduitBundles = bundled(conduitLines)
  const bundleChosen = (kind, id) => !!listHere && listHere.type === 'bundle' && listHere.kind === kind && listHere.ids.includes(id)

  return html`
    <div class="floorplan">
      ${!cal && !calibrating && html`
        <p class="meta floorplan-note">Not calibrated yet. Calibrate the drawing to give it a real-world scale.
          <button onClick=${() => { onError(null); onCalibrate(true) }}>Calibrate</button></p>
      `}

      ${calibrating && html`
        <div class="calibrate-help">
          <div class="row-actions"><button onClick=${stopCalibrating}>Cancel calibration</button></div>
          ${clicks.length === 0 && html`<p>1. Click the origin: the stern end of the boat (x = 0), for example the transom centerline, at your chosen height. Use the same origin on every plan.</p>`}
          ${clicks.length === 1 && html`<p>2. Click a second point toward the bow, far from the origin. Distances along the boat increase toward the bow, on every plan.</p>`}
          ${clicks.length === 2 && html`
            <p>3. Enter the real distance between the two points.</p>
            <label class="form-field"><span>Distance (m)</span>
              <input type="number" step="any" min="0" value=${distance} onInput=${(e) => setDistance(e.target.value)} />
            </label>
            <label class="inline">
              <input type="checkbox" checked=${flip} onChange=${(e) => setFlip(e.target.checked)} />
              Reverse the ${secondAxis} axis
            </label>
            <div class="row-actions">
              <button disabled=${!distanceValid} onClick=${saveCalibration}>Save calibration</button>
              <button onClick=${() => setClicks([])}>Redo clicks</button>
            </div>
          `}
        </div>
      `}

      <div class="floorplan-canvas-wrap">
      <svg ref=${svgRef} class="floorplan-canvas ${calibrating || ctx.tool !== 'select' ? 'crosshair' : ''}"
        viewBox="${box.x} ${box.y} ${box.width} ${box.height}"
        onWheel=${onWheel} onPointerDown=${onPointerDown} onPointerMove=${onPointerMove}
        onPointerUp=${onPointerUp} onPointerDownCapture=${onTouchDownCapture}
        onPointerCancel=${(e) => { if (!touchEnded(e)) cancelDrag() }}>
        <image href=${imageUrl} x=${size.x} y=${size.y} width=${size.width} height=${size.height} />

        ${conduitLines.map((l, i) => uncoveredPieces(i, l.pts, conduitBundles.covered).map((piece, n) => html`
          <polyline key=${'k' + l.id + ':' + i + ':' + n} points=${piece.map((p) => p.join(',')).join(' ')} fill="none"
            class="conduit-line ${l.active ? 'active' : ''} ${bundleChosen('conduit', l.id) ? 'chosen' : ''} ${focus && !focus.conduitIds.has(l.id) ? 'faded' : ''}" stroke-width=${unit * (l.active ? 2 : 1.6)} />
        `))}
        ${conduitBundles.bundles.map((b) => bundleMark(b, 'conduit'))}

        ${busLines.map((l, i) => html`
          <polyline key=${'b' + l.id + ':' + i} points=${l.points} fill="none" data-testid="bus-line"
            class="bus-line ${l.active ? 'active' : ''}" stroke-width=${unit * (l.active ? 2.4 : 2)} />
        `)}
        ${busMarks.map((m) => html`
          <g key=${m.key} class="bus-tap" data-testid="bus-tap" transform=${`translate(${m.px[0]} ${m.px[1]})`}>
            <title>${((devicesById) => `${(devicesById.get(m.tap.deviceId) || {}).name || m.tap.deviceId}: ${m.tap.dropLength != null ? `drop ${m.tap.dropLength} m` : 'drop length not set'}${m.tap.along != null ? `, ${m.tap.along} ${m.unit} along ${m.busName}` : ''}${m.tap.powerFeed ? ', power feed' : ''}`)(data.devicesById)}</title>
            <circle r=${unit * 1.7} class=${m.tap.powerFeed ? 'feed' : ''} />
          </g>
        `)}

        ${runLines.map((l, i) => l.dash ? uncoveredPieces(i, l.pts, runBundles.covered).map((piece, n) => html`
          <polyline key=${'g' + l.id + ':' + i + ':' + n} points=${piece.map((p) => p.join(',')).join(' ')} fill="none"
            class="run-line run-gap ${l.protocol ? 'p-' + l.protocol : ''} ${l.active ? 'active' : ''} ${l.highlighted || bundleChosen('run', l.id) ? 'highlighted' : ''} ${focus && !focus.runIds.has(l.id) ? 'faded' : ''}"
            stroke-width=${unit * (l.active ? 0.9 : 0.5)} />
        `) : null)}
        ${runLines.map((l, i) => uncoveredPieces(i, l.pts, runBundles.covered).map((piece, n) => html`
          <polyline key=${l.id + ':' + i + ':' + n} points=${piece.map((p) => p.join(',')).join(' ')} fill="none"
            class="run-line ${l.protocol ? 'p-' + l.protocol : ''} ${l.active ? 'active' : ''} ${l.highlighted || bundleChosen('run', l.id) ? 'highlighted' : ''} ${focus && !focus.runIds.has(l.id) ? 'faded' : ''}"
            stroke-width=${unit * (l.active ? 0.9 : 0.5)}
            stroke-dasharray=${scaledDash(l.dash, unit * (l.active ? 0.9 : 0.5) / 3) || undefined} />
        `))}
        ${runBundles.bundles.map((b) => bundleMark(b, 'run'))}

        ${connectLines.map((points, i) => html`
          <polyline key=${'cn' + i} points=${points} fill="none" class="run-line active connecting" stroke-width=${unit * 0.9} />
        `)}

        ${waypointMarkers.map((w) => html`
          <rect key=${'w' + w.index} x=${w.px[0] - unit} y=${w.px[1] - unit} width=${unit * 2} height=${unit * 2}
            class="waypoint ${ctx.waypointIndex === w.index ? 'selected' : ''}"
            onPointerDown=${(e) => onMarkerDown(e, { kind: 'waypoint', key: w.index })} />
        `)}
        ${midMarkers.map((m) => html`
          <circle key=${'m' + m.index} cx=${m.px[0]} cy=${m.px[1]} r=${unit * 0.8} class="waypoint-mid" data-testid="route-mid"
            onPointerDown=${(e) => onMarkerDown(e, { kind: 'mid', key: m.index })}><title>Drag to add a point</title></circle>
        `)}
        ${ghost && ghost.kind === 'mid' && midMarkers.filter((m) => m.index === ghost.key).map((m) => html`
          <g key="midghost" class="waypoint-mid-ghost" pointer-events="none">
            <polyline points=${[m.a, ghost.px, m.b].map((p) => p.join(',')).join(' ')} fill="none" class="run-line active" stroke-width=${unit * 0.5} stroke-dasharray=${unit * 1.2 + ' ' + unit * 0.8} />
            <rect x=${ghost.px[0] - unit} y=${ghost.px[1] - unit} width=${unit * 2} height=${unit * 2} class="waypoint" />
          </g>
        `)}

        ${deviceMarks.map(({ device, px, lit }) => {
          if (clustered.has(device.id)) return null
          const liveState = ctx.live ? ctx.live.info(device.id) : null
          return html`
            <g key=${device.id} class="device-marker role-${device.role || 'consumer'} ${lit ? 'highlighted' : ''} ${focus && !focus.deviceIds.has(device.id) ? 'faded' : ''} ${liveState ? 'live-' + liveState.look + (liveState.clickable ? ' live-clickable' : '') : ctx.live ? 'live-none' : ''}"
              data-live=${liveState ? liveState.look : undefined}
              onPointerEnter=${() => setHoverId(device.id)} onPointerLeave=${() => setHoverId((h) => (h === device.id ? null : h))}
              onPointerDown=${(e) => onMarkerDown(e, { kind: 'device', key: device.id })}>
              ${liveState && html`<title>${liveState.title}</title>`}
              ${device.role === 'enclosure'
                ? html`<rect class="enclosure-box" x=${px[0] - unit * 1.5} y=${px[1] - unit * 1.5} width=${unit * 3} height=${unit * 3} rx=${unit * 0.5} />`
                : html`<path class="marker-shape" d=${shapePath(roleShape(device.role), px[0], px[1], unit * 1.3)} />`}
              ${device.role === 'enclosure' && html`
                <text class="enclosure-count" data-testid="enclosure-count" x=${px[0]} y=${px[1] + unit * 0.7} font-size=${unit * 2} text-anchor="middle">${contentsOf(data.devices, device.id).length}</text>
                <title>${device.name}: holds ${contentsOf(data.devices, device.id).length}</title>
              `}
              ${deviceIconUrl(device) && html`
                <image href=${deviceIconUrl(device)} x=${px[0] - unit * 1.1} y=${px[1] - unit * 1.1}
                  width=${unit * 2.2} height=${unit * 2.2} preserveAspectRatio="xMidYMid slice"
                  clip-path="circle(50%)" style="pointer-events: none" />
              `}
              ${labelIds.has(device.id) && (() => {
                // 75 percent of the former size, with a halo of a fifth of the font size
                const fontSize = unit * 1.43
                const left = labelSide(px, labelWidth(device.name, fontSize), unit * 1.8, box) === 'left'
                return html`<text class="device-label" data-testid="device-label" x=${px[0] + (left ? -unit * 1.8 : unit * 1.8)} y=${px[1] + unit * 0.5}
                  text-anchor=${left ? 'end' : 'start'} font-size=${fontSize} stroke-width=${fontSize / 5}>${device.name}</text>`
              })()}
              ${liveState && liveState.look === 'locked' && html`<${LiveLock} x=${px[0]} y=${px[1]} size=${unit * 1.9} />`}
              ${liveState && html`<${LiveReading} x=${px[0]} y=${px[1] + unit * 3.2} size=${unit * 1.5} text=${liveState.reading} />`}
            </g>
          `
        })}

        ${clusterSet.clusters.map((c) => {
          const cx = c.x / pxPerUnit
          const cy = c.y / pxPerUnit
          return html`
            <g key=${c.id} class="device-marker cluster-marker ${listHere && listHere.key === c.id ? 'open' : ''} ${focus ? 'faded' : ''}" data-testid="cluster-marker"
              onPointerDown=${(e) => e.stopPropagation()}
              onClick=${() => pickCluster(c)}>
              <rect class="cluster-box" x=${cx - unit * 1.5} y=${cy - unit * 1.5} width=${unit * 3} height=${unit * 3} rx=${unit * 1.5} />
              <text class="cluster-count" data-testid="cluster-count" x=${cx} y=${cy + unit * 0.7} font-size=${unit * 2} text-anchor="middle">${c.ids.length}</text>
              <title>${c.ids.length} devices, click to list them</title>
            </g>
          `
        })}

        ${continuations.map((m) => {
          // A short faint arrow where a route leaves the plan; its label shows only for the
          // chosen cable or conduit, or while the pointer is on the arrow, so the labels do not
          // cover the markers and routes of a crowded plan.
          const end = [m.at[0] + m.dir[0] * unit * 2.2, m.at[1] + m.dir[1] * unit * 2.2]
          const head = arrowHeadPoints(m.at, end, unit * 0.9).map((p) => p.join(',')).join(' ')
          const left = m.dir[0] < 0
          const label = m.target ? `continues on ${m.target.name}` : 'continues, not shown on any plan'
          const chosen = m.owner === ctx.runId || m.owner === ctx.conduitId
          const text = html`<text x=${end[0] + (left ? -unit * 0.6 : unit * 0.6)} y=${end[1] + unit * 0.5}
            text-anchor=${left ? 'end' : 'start'} font-size=${unit * 1.6} class="continuation-label">${label}</text>`
          const drawing = html`
            <title>${label}</title>
            <line class="continuation-hit" x1=${m.at[0]} y1=${m.at[1]} x2=${end[0]} y2=${end[1]} stroke-width=${unit * 2} />
            <line x1=${m.at[0]} y1=${m.at[1]} x2=${end[0]} y2=${end[1]} stroke-width=${unit * 0.22} />
            <polygon points=${head} />
            ${text}
          `
          return html`
            <g key=${m.key} class="continuation ${chosen ? 'chosen' : ''}" data-testid="continuation" onPointerDown=${(e) => e.stopPropagation()}>
              ${m.target
                ? html`<a href=${hashForState({ tab: 'floorplan', id: m.target.id })} data-testid="continuation-link"
                    onClick=${(e) => { e.preventDefault(); actions.goToPlan(m.target.id) }}>${drawing}</a>`
                : drawing}
            </g>
          `
        })}
        ${clicks.length === 2 && html`
          <line x1=${clicks[0][0]} y1=${clicks[0][1]} x2=${clicks[1][0]} y2=${clicks[1][1]}
            class="calibration-line" stroke-width=${unit / 2} />
        `}
        ${clicks.map(([x, y], i) => html`
          <circle key=${'c' + i} cx=${x} cy=${y} r=${unit} class="calibration-point" />
        `)}
      </svg>
      <div class="plan-title" data-testid="plan-title">${plan.name} <span class="meta">(${plan.view === 'top' ? 'top-down' : 'side'})</span></div>
      <div class="canvas-buttons">
        <button aria-label="Zoom in" title="Zoom in" onClick=${() => zoomAt(0.8)}>+</button>
        <button aria-label="Zoom out" title="Zoom out" onClick=${() => zoomAt(1.25)}>−</button>
        <button title="Fit the wiring" onClick=${() => setBox(wiringBox())}>Fit</button>
        <button aria-label="Whole drawing" title="Whole drawing" onClick=${() => setBox({ ...size })}>All</button>
      </div>
      ${cal && !calibrating && (() => {
        const arrows = cornerArrows(cal, 18)
        const poly = (a) => a.head.map((p) => p.join(',')).join(' ')
        const labelAt = (a) => [a.to[0] * 1.5, a.to[1] * 1.5 + 2.5]
        const bow = labelAt(arrows.bow)
        const up = labelAt(arrows.up)
        return html`
          <svg class="axis-corner" viewBox="-36 -36 72 72" data-testid="axis-corner">
            <line x1="0" y1="0" x2=${arrows.bow.to[0]} y2=${arrows.bow.to[1]} stroke-width="2" />
            <polygon points=${poly(arrows.bow)}><title>Toward the bow</title></polygon>
            <line x1="0" y1="0" x2=${arrows.up.to[0]} y2=${arrows.up.to[1]} stroke-width="2" />
            <polygon points=${poly(arrows.up)}><title>${plan.view === 'top' ? 'Positive y' : 'Up'}</title></polygon>
            <circle cx="0" cy="0" r="3" />
            <text x=${bow[0]} y=${bow[1]} text-anchor="middle">bow</text>
            <text x=${up[0]} y=${up[1]} text-anchor="middle">${plan.view === 'top' ? '+y' : 'up'}</text>
          </svg>
        `
      })()}
      </div>
    </div>
  `
}

const TOOLS = [['select', 'Select'], ['place', 'Place device'], ['route', 'Draw route'], ['connect', 'Connect'], ['live', 'Live']]

function Select({ label, value, onChange, options }) {
  return html`
    <label class="form-field compact"><span>${label}</span>
      <select value=${value || ''} onChange=${(e) => onChange(e.target.value || null)}>
        <option value="">None</option>
        ${options.map((o) => html`<option key=${o.value} value=${o.value}>${o.label}</option>`)}
      </select>
    </label>
  `
}

function useFloorplanData (reloadKey, onError) {
  const [state, setState] = useState({ loading: true, plans: [], devices: [], circuits: [], wireRuns: [], conduits: [], backbones: [], zones: [] })

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchList('wiringPlans'), fetchList('wiringDevices'),
      fetchList('wiringCircuits'), fetchList('wiringWireRuns'), fetchList('wiringConduits'), fetchList('wiringBackbones'), fetchList('wiringZones')
    ])
      .then(([plans, devices, circuits, wireRuns, conduits, backbones, zones]) => {
        if (!cancelled) setState({ loading: false, plans, devices, circuits, wireRuns, conduits, backbones, zones })
      })
      .catch((err) => { if (!cancelled) { setState((s) => ({ ...s, loading: false })); onError(err.message) } })
    return () => { cancelled = true }
  }, [reloadKey])

  return state
}

export function FloorplanTab ({ renderCableForm, planId = null, onPlanChange = () => {}, onNotFound = () => {} }) {
  const settings = useSettings()
  const [error, setError] = useState(null)
  const [showNewPlan, setShowNewPlan] = useState(false)
  const [connect, setConnect] = useState(initialConnect)
  const [finishing, setFinishing] = useState(null) // null | { more: values | null }
  const [notice, setNotice] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = () => setReloadKey((k) => k + 1)
  const { loading, plans, devices, circuits, wireRuns, conduits, backbones, zones } = useFloorplanData(reloadKey, setError)

  const [topId, setTopId] = useState(null)
  const [sideId, setSideId] = useState(null)
  const [view, setView] = useState(null) // the group of the plan picked last (plan 0055)
  const [splitStored, setSplitStored] = useState(loadSplit)
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  const [placeOffer, setPlaceOffer] = useState(null) // the axis a Place click left unset
  const [panelStored, setPanelStored] = useState(loadPanel) // the Panel button's choice (wide screens)
  const [panelForced, setPanelForced] = useState(false) // a tool opened a closed panel
  const [sheetOpen, setSheetOpen] = useState(false) // the phone's bottom sheet
  const [calibratingId, setCalibratingId] = useState(null)
  const [list, setList] = useState(null) // the open cluster or bundle list (plan 0057)
  const [selectionForced, setSelectionForced] = useState(false) // a selection opened a closed panel
  const dragHandlers = useRef(new Map()) // by plan id, from the panes
  const workspaceRef = useRef(null)
  const [workspaceTop, setWorkspaceTop] = useState(0)
  const [tool, setTool] = useState('select')
  const [circuitId, setCircuitId] = useState(null)
  const [deviceId, setDeviceId] = useState(null)
  const [runId, setRunId] = useState(null)
  const [conduitId, setConduitId] = useState(null)
  const [busId, setBusId] = useState(null)
  const [waypointIndex, setWaypointIndex] = useState(null)
  const [hint, setHint] = useState(null) // a short hint in the route panel
  const [layers, setLayersState] = useState(loadLayers)
  const setLayers = (next) => { setLayersState(next); saveLayers(next) }
  const undo = useUndo()
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const active = plans.filter((p) => p.status !== 'removed' && p.filename)
  const topPlans = active.filter((p) => p.view === 'top')
  const sidePlans = active.filter((p) => p.view === 'side')
  // The route's plan id picks the plan in its own view; the other view keeps
  // its own choice. A plan id that no longer exists is reported once loaded.
  const openedHere = useRef(null) // a just created plan is not in the loaded list yet
  useEffect(() => {
    if (loading || !planId) return
    const target = plans.find((p) => p.id === planId && p.status !== 'removed')
    if (!target && openedHere.current === planId) { openedHere.current = null; return }
    if (!target) { onNotFound(`The floorplan "${planId}" was not found.`); return }
    if (target.view === 'top') setTopId(planId)
    else setSideId(planId)
    setView(target.view)
  }, [planId, loading, plans])
  const pickTop = (id) => { setTopId(id); setView('top'); onPlanChange(id) }
  const pickSide = (id) => { setSideId(id); setView('side'); onPlanChange(id) }
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const topPlan = topPlans.find((p) => p.id === topId) || topPlans[0] || null
  const sidePlan = sidePlans.find((p) => p.id === sideId) || sidePlans[0] || null
  const canSplit = !!(topPlan && sidePlan)
  const split = canSplit && splitOn(splitStored, windowWidth)
  const panes = shownPlans({ split, view, topPlan, sidePlan })
  const setSplit = (on) => {
    saveSplit(on)
    setSplitStored(on ? 'on' : 'off')
    // Back to one view: the plan picked last stays, also when nothing was picked.
    if (!on && !view && topPlan) setView('top')
  }
  const showView = (kind) => {
    const plan = kind === 'side' ? sidePlan : topPlan
    if (plan) (kind === 'side' ? pickSide : pickTop)(plan.id)
  }

  const liveDevices = devices.filter((d) => d.status !== 'removed')
  const liveRuns = wireRuns.filter((r) => r.status !== 'removed')
  const devicesById = new Map(devices.map((d) => [d.id, d]))
  const live = useLive(tool === 'live', reloadKey, (id) => (devicesById.get(id) || {}).name || id)
  const circuitsById = new Map(circuits.map((c) => [c.id, c]))
  const circuit = circuitId ? circuitsById.get(circuitId) : null
  const run = runId ? wireRuns.find((r) => r.id === runId) : null
  const conduitsById = new Map(conduits.map((c) => [c.id, c]))
  const conduit = conduitId ? conduitsById.get(conduitId) : null
  const bus = busId ? backbones.find((b) => b.id === busId && b.status !== 'removed') : null
  const members = circuit
    ? circuitMembers(circuit, wireRuns)
    : (conduit ? conduitMembers(conduit, wireRuns) : null)
  const data = { devices, wireRuns, devicesById, circuitsById, conduits, conduitsById, backbones, plans: active }

  // Runs a write, then reloads; resolves to false when it failed (and says so).
  const guard = async (fn) => {
    setError(null)
    try { await fn(); reload(); return true } catch (err) { setError(err.message); return false }
  }

  const saveDevicePosition = (device, view, a, b) => guard(async () => {
    const before = devicePosition(device)
    const pos = applyClick(before, view, a, b)
    // The ends of routes that sit at the old position move with the device.
    const follow = followDevice(device.id, before, pos, wireRuns, devicesById)
    await putResource('wiringDevices', device.id, { ...device, posX: pos.x, posY: pos.y, posZ: pos.z })
    for (const { runId, route } of follow) {
      const run = wireRuns.find((r) => r.id === runId)
      await putResource('wiringWireRuns', runId, { ...withoutAssignments(run), route })
    }
  })

  // The device becomes "not placed" on every plan; it is never removed from
  // the record. Undo puts the old position back.
  const clearPlacement = (device) => {
    const old = { posX: device.posX ?? null, posY: device.posY ?? null, posZ: device.posZ ?? null }
    guard(() => putResource('wiringDevices', device.id, { ...device, posX: null, posY: null, posZ: null })).then((ok) => {
      if (ok) undo.offer({
        message: `"${device.name}" is no longer placed on the plans.`,
        onUndo: async () => { await putResource('wiringDevices', device.id, old); reload() }
      })
    })
  }

  // No confirm dialog: the cable is marked removed, an Undo message is offered,
  // and when the window ends the cable is deleted for good.
  const removeRun = async (cable) => {
    const title = cableName(cable, new Map(devices.map((d) => [d.id, d.name])))
    try {
      await deleteResource('wiringWireRuns', cable.id)
    } catch (err) { setError(err.message); return }
    setError(null)
    setRunId(null)
    setWaypointIndex(null)
    setHint(null)
    reload()
    offerCableUndo({
      undo, cable, title,
      notice: (message) => { if (!mounted.current) return false; setError(message); return true },
      restore: async () => { await putResource('wiringWireRuns', cable.id, { status: 'active' }); reload() }
    })
  }

  // The route being drawn belongs to the selected conduit, else the selected
  // wire run. Choosing one clears the other.
  const currentRoute = () => (bus ? bus.route : conduit ? conduit.route : run?.route) || []
  const saveRoute = (route) => guard(() => (bus
    ? putResource('wiringBackbones', bus.id, { route })
    : conduit
      ? putResource('wiringConduits', conduit.id, { route })
      : putResource('wiringWireRuns', run.id, { ...withoutAssignments(run), route })))

  // The previous point for axis inheritance: the last waypoint, else the
  // resolved start of a wire run's route.
  const lastPoint = () => {
    const points = bus
      ? busRoutePoints(bus, devicesById).points
      : conduit
        ? conduitRoutePoints(conduit)
        : routePoints(run, null, devicesById)
    return points.length ? points[points.length - 1] : null
  }

  // One cable, conduit or backbone at a time; in Select also no device then.
  const selectLine = (kind, id) => {
    setRunId(kind === 'run' ? id : null)
    setConduitId(kind === 'conduit' ? id : null)
    setBusId(kind === 'bus' ? id : null)
    setWaypointIndex(null)
    if (id && tool === 'select') setDeviceId(null)
  }
  const openList = (next) => {
    if (next && tool === 'select') { setDeviceId(null); selectLine(null, null) }
    setList(next)
  }

  const actions = {
    placeDevice: (view, a, b) => {
      const device = devicesById.get(deviceId)
      if (!device) { setError('Choose a device to place first.'); return }
      const block = placementBlock(devices, device)
      if (block) { setError(block); return }
      const offer = missingAxisOffer(applyClick(devicePosition(device), view, a, b), view)
      setPlaceOffer(null)
      saveDevicePosition(device, view, a, b).then((ok) => { if (ok && offer) setPlaceOffer({ ...offer, deviceId: device.id }) })
    },
    moveDevice: (id, view, a, b) => {
      const block = placementBlock(devices, devicesById.get(id))
      if (block) { setError(block); return }
      return saveDevicePosition(devicesById.get(id), view, a, b)
    },
    addWaypoint: (view, a, b) => {
      if (!run && !conduit && !bus) { setError('Click a cable, a conduit or a backbone on the plan to choose it, or pick one from the lists above.'); return }
      saveRoute([...currentRoute(), waypointFromClick(lastPoint(), view, a, b)])
      setWaypointIndex(null)
    },
    moveWaypoint: (index, view, a, b) => saveRoute(moveWaypoint(currentRoute(), index, view, a, b)),
    insertWaypoint: (index, view, a, b) => {
      const route = currentRoute()
      const bp = bus ? busRoutePoints(bus, devicesById) : null
      const points = bus ? bp.points : conduit ? conduitRoutePoints(conduit) : routePoints(run, null, devicesById)
      const offset = bus ? bp.startOffset : points.length - route.length
      saveRoute(insertWaypoint(route, index, points[index + offset - 1] || null, view, a, b))
      setWaypointIndex(null)
    },
    removePlan: (plan) => {
      if (!window.confirm(`Remove the plan "${plan.name}"? Placed devices and routes are kept; the plan stays in the record as removed.`)) return
      guard(() => deleteResource('wiringPlans', plan.id))
    },
    selectDevice: (id) => {
      setError(null)
      // With a wire run chosen in the Draw route tool, its To device ends the route.
      if (tool === 'route' && run && !conduit && !bus && effectiveCableRoute(run, null, devicesById, conduitsById).source !== 'conduits') {
        const act = routeEndAction(run, id, devicesById)
        if (act.kind === 'hint') { setHint(act.message); return }
        if (act.kind === 'finish') {
          setHint(null)
          setWaypointIndex(null)
          saveRoute(routeWithEnd(run.route, act.point)).then((ok) => {
            if (ok) { setRunId(null); setTool('select') }
          })
          return
        }
      }
      setHint(null)
      setDeviceId(id)
      setWaypointIndex(null)
      if (tool === 'select') { setRunId(null); setConduitId(null); setBusId(null) }
      setList(null)
    },
    goToPlan: (id) => {
      const target = plans.find((p) => p.id === id)
      if (target && target.view === 'side') pickSide(id)
      else pickTop(id)
    },
    liveToggle: async (id) => {
      setError(null)
      try { await live.toggle(id) } catch (err) { setError(err.message) }
    },
    connectDevice: (id) => {
      setError(null)
      // Cables go to what is inside an enclosure, not to the box.
      if ((devicesById.get(id) || {}).role === 'enclosure') {
        setNotice('Cables go to the devices inside an enclosure. Pick one of them from the list.')
        return
      }
      setConnect((s) => connectPickDevice(s, id)); setNotice(null)
    },
    connectWaypoint: (view, a, b) => {
      if (connect.stage !== 'route') { setError('Pick the From and To devices first.'); return }
      const previous = connect.waypoints.length
        ? connect.waypoints[connect.waypoints.length - 1]
        : (connectFrom ? devicePosition(connectFrom) : null)
      setConnect((s) => connectAddWaypoint(s, waypointFromClick(previous, view, a, b)))
    },
    selectWaypoint: (index) => { setWaypointIndex(index); if (tool !== 'place') setDeviceId(null) },
    selectRun: (id) => { selectLine('run', id); setList(null) },
    selectConduit: (id) => { selectLine('conduit', id); setList(null) },
    selectBus: (id) => { selectLine('bus', id); setList(null) },
    clearSelection: () => {
      setDeviceId(null); setWaypointIndex(null); setList(null)
      if (tool === 'select') selectLine(null, null)
    }
  }

  // ---- Connect tool ----
  const connectFrom = devicesById.get(connect.fromId)
  const connectTo = devicesById.get(connect.toId)
  const connecting = tool === 'connect'
  const connectStart = connecting && connectFrom
    ? routePoints({ fromDeviceId: connect.fromId, route: [] }, null, devicesById)
    : []
  const connectPoints = connecting ? [...connectStart, ...connect.waypoints] : null
  // Meters along the drawn route, ending at the To device when it is placed.
  const measureConnection = (waypoints) => {
    const pts = routePoints({ fromDeviceId: connect.fromId, route: waypoints }, null, devicesById)
    if (connectTo && isPlaced(connectTo)) pts.push(devicePosition(connectTo))
    return routeLength(pts).length
  }
  const connectLengthUnit = settings.defaultLengthUnit || 'm'
  const connectLength = connect.waypoints.length ? measureConnection(connect.waypoints) : null
  const resetConnect = () => { setConnect(initialConnect()); setFinishing(null) }
  const chooseTool = (id) => { setTool(id); setError(null); setPlaceOffer(null); setPanelForced(id !== 'select'); setList(null); if (id !== 'connect') resetConnect() }
  const connectNames = Object.fromEntries(devices.map((d) => [d.id, d.name]))

  const createConnected = async (payload, id, withLength) => {
    const extra = withLength
      ? connectionFields(connect, payload.lengthUnit || connectLengthUnit, measureConnection, metersToLengthUnit)
      : (connect.waypoints.length ? { route: connect.waypoints } : {})
    await putResource('wiringWireRuns', id || newId(), { ...payload, ...extra })
    resetConnect()
    setNotice('Cable created.')
    reload()
  }

  // Focus: while something is selected the rest fades. Only in the tools that
  // select; placing, connecting and live switching need everything at full strength.
  const focus = tool === 'select' || tool === 'route'
    ? focusSet({ deviceId, run: run && run.status !== 'removed' ? run : null, conduit, members }, wireRuns)
    : null
  // What Fit frames while a circuit, cable, conduit or backbone is highlighted.
  const highlightRuns = run && run.status !== 'removed' ? [run] : []
  const highlight = members || highlightRuns.length || bus
    ? {
        deviceIds: new Set([...(members ? members.deviceIds : []), ...highlightRuns.flatMap((r) => [r.fromDeviceId, r.toDeviceId]), ...(bus ? (bus.taps || []).map((t) => t.deviceId) : [])].filter(Boolean)),
        runIds: new Set([...(members ? members.runIds : []), ...highlightRuns.map((r) => r.id)]),
        conduitIds: new Set(conduit ? [conduit.id] : []),
        busIds: new Set(bus ? [bus.id] : [])
      }
    : null
  const ctx = {
    highlight,
    layers, setLayers, focus,
    list, openList, closeList: () => setList(null), dragHandlers: dragHandlers.current,
    tool, deviceId, runId, conduitId, busId, members, waypointIndex,
    run: run && run.status !== 'removed' ? run : null,
    connect: connecting ? connect : null,
    live: tool === 'live' ? live : null,
    connectPoints,
    connectStartCount: connectStart.length
  }

  const deleteWaypoint = () => {
    saveRoute(removeWaypoint(currentRoute(), waypointIndex))
    setWaypointIndex(null)
  }
  const undoLast = () => saveRoute(removeWaypoint(currentRoute(), currentRoute().length - 1))

  const effective = run ? effectiveCableRoute(run, null, devicesById, conduitsById) : null
  const measured = effective
  const conduitMeasured = conduit ? routeLength(conduitRoutePoints(conduit)) : null
  const unrouted = unroutedCables(wireRuns, conduits)
  const unroutedBus = unroutedBuses(backbones)
  const busMeasured = bus ? routeLength(busRoutePoints(bus, devicesById).points) : null
  const drawCable = (id) => {
    setTool('route'); setCircuitId(null); setConduitId(null); setBusId(null); setRunId(id); setWaypointIndex(null); setError(null)
  }
  const drawBus = (id) => {
    setTool('route'); setCircuitId(null); setConduitId(null); setRunId(null); setBusId(id); setWaypointIndex(null); setError(null)
  }
  const deviceNameById = new Map(devices.map((d) => [d.id, d.name]))
  const useMeasured = () => guard(() => putResource('wiringWireRuns', run.id, {
    ...withoutAssignments(run),
    length: metersToLengthUnit(measured.length, run.lengthUnit),
    lengthUnit: run.lengthUnit || 'm'
  }))

  useEffect(() => { setHint(null) }, [runId, tool])

  // The workspace takes the window below the header and tabs (plan 0056).
  useLayoutEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    const top = Math.round(el.getBoundingClientRect().top + window.scrollY)
    if (top !== workspaceTop) setWorkspaceTop(top)
  })
  // A list belongs to a plan on screen.
  useEffect(() => { if (list && !panes.some((p) => p.id === list.planId)) setList(null) }, [list, panes.map((p) => p.id).join()])
  const selecting = tool === 'select' || tool === 'route' || tool === 'place'
  const selectionKey = selecting ? [list && list.key, deviceId, tool !== 'place' && runId, tool !== 'place' && conduitId, tool !== 'place' && busId].filter(Boolean).join() : ''
  useEffect(() => { if (selectionKey) setSelectionForced(true) }, [selectionKey])
  // The finish form of Connect needs room.
  useEffect(() => { if (finishing) setSheetOpen(true) }, [!!finishing])

  // Keyboard: attached for as long as the tab is mounted, so it is gone when
  // another tab is shown. Re-attached every render to see the latest state.
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return
      if (e.key === 'Escape') {
        const step = escapeStep({
          tool, finishing, waypointIndex, runId, conduitId: conduitId || busId, deviceId,
          connectActive: !!(connect.fromId || connect.toId || connect.waypoints.length),
          listOpen: !!list
        })
        if (!step) return
        e.preventDefault()
        if (step === 'close-finish') setFinishing(null)
        else if (step === 'reset-connect') resetConnect()
        else if (step === 'clear-waypoint') setWaypointIndex(null)
        else if (step === 'clear-route-target') { setRunId(null); setConduitId(null); setBusId(null); setHint(null) }
        else if (step === 'clear-selection') actions.clearSelection()
        else if (step === 'close-list') setList(null)
        else chooseTool('select')
      } else if (e.key === 'Delete') {
        const selected = deviceId ? devicesById.get(deviceId) : null
        const step = deleteStep({ waypointIndex, deviceId, devicePlaced: !!selected && isPlaced(selected) })
        if (!step) return
        e.preventDefault()
        if (step === 'delete-waypoint') deleteWaypoint()
        else clearPlacement(selected)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const circuitOptions = circuits.filter((c) => c.status !== 'removed').map((c) => ({ value: c.id, label: c.name }))
  // Devices inside an enclosure are not placed: the enclosure is. They stay in
  // the connect lists, since cables end on them, but not in the placement list.
  const deviceOptions = liveDevices.filter((d) => d.role !== 'enclosure').map((d) => ({
    value: d.id,
    label: d.name + (isInside(d) ? ' (inside an enclosure)' : d.posX != null || d.posY != null || d.posZ != null ? '' : ' (not placed)')
  }))
  const placeOptions = liveDevices.filter((d) => !isInside(d)).map((d) => ({
    value: d.id,
    label: d.name + (d.posX != null || d.posY != null || d.posZ != null ? '' : ' (not placed)')
  }))
  const insideCount = liveDevices.filter(isInside).length
  const runOptions = liveRuns
    .filter((r) => !members || members.runIds.has(r.id))
    .map((r) => ({ value: r.id, label: cableName(r, new Map(devices.map((d) => [d.id, d.name]))) }))

  const busOptions = backbones.filter((b) => b.status !== 'removed').map((b) => ({ value: b.id, label: b.name }))
  const conduitOptions = conduits.filter((c) => c.status !== 'removed')
    .map((c) => ({ value: c.id, label: c.kind ? `${c.name} (${c.kind})` : c.name }))

  const planGroup = (list, kind, pick, label) => list.length > 0 && html`
    <span class="plan-group" data-testid=${'plan-group-' + kind}>
      <span class="meta">${label}</span>
      ${list.map((p) => html`
        <button key=${p.id} class=${panes.some((s) => s.id === p.id) ? 'active' : ''} aria-pressed=${panes.some((s) => s.id === p.id)}
          onClick=${() => { pick(p.id); setError(null) }}>${p.name}</button>
      `)}
    </span>
  `
  const offerDevice = tool === 'place' && !split && placeOffer && placeOffer.deviceId === deviceId &&
    (placeOffer.view === 'side' ? sidePlan : topPlan) ? devicesById.get(deviceId) : null

  const narrow = windowWidth <= 700
  const panelShown = narrow || panelForced || (selectionForced && !!selectionKey) || panelStored !== 'closed'
  const togglePanel = () => {
    const open = !panelShown
    savePanel(open)
    setPanelStored(open ? 'open' : 'closed')
    setPanelForced(false)
    setSelectionForced(false)
  }
  const calibrate = (plan, on) => {
    setError(null)
    if (!on) { setCalibratingId(null); return }
    if (!panes.some((p) => p.id === plan.id)) (plan.view === 'side' ? pickSide : pickTop)(plan.id)
    setCalibratingId(plan.id)
    setSheetOpen(false)
  }
  const placedRoles = rolesPresent(liveDevices.filter((d) => !isInside(d) && isPlaced(d)))
  const selectedName = run ? cableName(run, deviceNameById)
    : conduit ? conduit.name
      : bus ? bus.name
        : deviceId && devicesById.get(deviceId) ? devicesById.get(deviceId).name : null
  const chosenDevice = selecting && deviceId ? devicesById.get(deviceId) : null
  const lineSelection = tool === 'select' || tool === 'route'
  const zonesById = new Map(zones.map((z) => [z.id, z]))
  const checkResult = lineSelection && run
    ? checkAll({ cables: wireRuns, circuits, devices, conduits, limits: limitsFrom(settings) }).get(run.id) || null
    : null
  const picks = []
  if (lineSelection && run) picks.push({ facts: cableFacts(run, { devicesById, conduits, measured, result: checkResult }), result: checkResult })
  if (lineSelection && conduit) picks.push({ facts: conduitFacts(conduit, { wireRuns, devicesById, measured: conduitMeasured }) })
  if (lineSelection && bus) picks.push({ facts: busFacts(bus, { measured: busMeasured }) })
  if (chosenDevice) picks.push({ facts: deviceFacts(chosenDevice, { devices, circuits, wireRuns, zonesById }), device: chosenDevice })
  const listItems = list ? list.ids.map((id) => ({
    id,
    name: list.type === 'cluster' ? (devicesById.get(id) || {}).name || id
      : list.kind === 'run' ? cableName(wireRuns.find((r) => r.id === id) || { id }, deviceNameById)
        : (conduitsById.get(id) || {}).name || id
  })) : []
  const pickFromList = (id) => {
    if (list.type === 'cluster') { setDeviceId(id); setWaypointIndex(null); return }
    selectLine(list.kind, id)
  }
  const barText = offerDevice
    ? `The ${placeOffer.axis} of ${offerDevice.name} is not set yet.`
    : peekLine({ tool, selected: selectedName, listed: list ? listItems.length : 0, connectHint: connecting ? connectHint(connect, connectNames) : '' })
  const toolName = TOOLS.find(([id]) => id === tool)[1]
  const newPlanForm = () => html`<${NewPlanForm} onCreated=${(id) => {
    const created = { id }
    setTopId(id); setSideId(id); openedHere.current = id; onPlanChange(id); setShowNewPlan(false); reload(); return created
  }} onError=${setError} />`

  return html`
    <div>
      ${error && html`<div class="error-banner">${error}</div>`}
      ${loading && html`<p class="meta">Loading…</p>`}
      ${!loading && active.length === 0 && html`<p class="meta">No plans yet. Add one below.</p>`}

      ${active.length > 0 && html`
        <div class="floorplan-workspace" ref=${workspaceRef} style=${`--workspace-top: ${workspaceTop}px`}>
        <div class="floorplan-toolbar">
          <div class="row-actions">
            ${TOOLS.map(([id, label]) => html`
              <button key=${id} class=${tool === id ? 'active' : ''} data-testid=${'tool-' + id} onClick=${() => chooseTool(id)}>${label}</button>
            `)}
          </div>
        ${active.length > 1 && html`
          <div class="row-actions plan-picker" data-testid="plan-picker">
            ${planGroup(topPlans, 'top', pickTop, 'Top views')}
            ${planGroup(sidePlans, 'side', pickSide, 'Side views')}
            ${canSplit && html`
              <label class="inline split-switch">
                <input type="checkbox" data-testid="split-switch" checked=${split} onChange=${(e) => setSplit(e.target.checked)} />
                Split
              </label>
            `}
          </div>
        `}

          <div class="row-actions panel-toggle">
            <button data-testid="panel-toggle" class=${panelShown ? 'active' : ''} aria-pressed=${panelShown} onClick=${togglePanel}>Panel</button>
          </div>
        </div>

        <div class="workspace-body">
        <div class="floorplan-pair ${split ? 'split' : ''}">
          ${panes.map((plan) => html`<${PlanViewer} key=${plan.id} plan=${plan} data=${data} ctx=${ctx}
            actions=${actions} calibrating=${calibratingId === plan.id} onCalibrate=${(on) => calibrate(plan, on)}
            onSaved=${reload} onError=${setError} />`)}
        </div>

        ${panelShown && html`
        <aside class="floorplan-panel ${sheetOpen ? 'open' : ''} ${finishing && finishing.more ? 'wide' : ''}" data-testid="floorplan-panel">
          <div class="sheet-bar" data-testid="sheet-bar">
            <button class="sheet-toggle" data-testid="sheet-toggle" aria-expanded=${sheetOpen} onClick=${() => setSheetOpen((v) => !v)}>${toolName} ${sheetOpen ? '▾' : '▴'}</button>
            ${!sheetOpen && tool === 'place'
              ? html`${offerDevice ? html`<span class="sheet-text" onClick=${() => setSheetOpen(true)}>${barText}</span>` : html`<select aria-label="Device to place" value=${deviceId || ''} onChange=${(e) => setDeviceId(e.target.value || null)}>
                  <option value="">Device to place</option>
                  ${placeOptions.map((o) => html`<option key=${o.value} value=${o.value}>${o.label}</option>`)}
                </select>`}`
              : html`<span class="sheet-text" onClick=${() => setSheetOpen((v) => !v)}>${sheetOpen ? '' : barText}</span>`}
            ${!sheetOpen && tool !== 'place' && picks.length > 0 && html`<a class="sheet-open" data-testid="sheet-open" href=${picks[0].facts.open.hash}>Open</a>`}
          </div>
          <div class="panel-body">
          ${list && (list.type === 'bundle' || !chosenDevice) && !(list.type === 'bundle' && picks.length) && html`
            <${SelectionList} list=${list} items=${listItems} onPick=${pickFromList} onClose=${() => setList(null)}
              onGrip=${(e, id) => { const drag = dragHandlers.current.get(list.planId); if (drag) drag(e, id) }} />
          `}
          ${picks.map((p) => html`
            <${SelectionPanel} key=${p.facts.kind} facts=${p.facts} device=${p.device} result=${p.result}
              onBack=${list ? () => { setDeviceId(null); selectLine(null, null) } : null}>
              ${p.facts.kind === 'device' && html`
                <div class="row-actions">
                  <button disabled=${!isPlaced(p.device)} onClick=${() => clearPlacement(p.device)}>Remove placement</button>
                  ${tool === 'select' && html`<button onClick=${() => actions.clearSelection()}>Deselect</button>`}
                </div>
              `}
              ${p.facts.kind !== 'device' && tool === 'select' && html`
                <div class="row-actions"><button onClick=${() => actions.clearSelection()}>Deselect</button></div>
              `}
              ${p.facts.kind === 'run' && tool === 'route' && html`
                <div data-testid="route-panel">
                  ${hint && html`<span class="route-hint" data-testid="route-hint" role="status">${hint}</span>`}
                  ${effective.source === 'conduits' && html`<span class="meta">The route follows its conduits.</span>`}
                  <div class="row-actions">
                    <button disabled=${measured.length === 0} onClick=${useMeasured}>Use measured length</button>
                    <button disabled=${!(run.route || []).length} onClick=${undoLast}>Undo last point</button>
                    <button disabled=${waypointIndex === null} onClick=${deleteWaypoint}>Delete selected point</button>
                    <button data-testid="delete-run" onClick=${() => removeRun(run)}>Delete cable</button>
                  </div>
                </div>
              `}
              ${(p.facts.kind === 'conduit' || p.facts.kind === 'bus') && tool === 'route' && html`
                <div class="row-actions" data-testid=${p.facts.kind === 'bus' ? 'bus-route-panel' : 'conduit-route-panel'}>
                  <button disabled=${!(currentRoute()).length} onClick=${undoLast}>Undo last point</button>
                  <button disabled=${waypointIndex === null} onClick=${deleteWaypoint}>Delete selected point</button>
                </div>
              `}
            </${SelectionPanel}>
          `)}

          <div class="panel-section panel-tool" data-testid="panel-tool">

          <div class="toolbar-fields">
            ${tool === 'place' && html`
              <${Select} label="Device to place" value=${deviceId} options=${placeOptions} onChange=${setDeviceId} />
            `}
            ${connecting && html`
              <${Select} label="From (supply side)" value=${connect.fromId} options=${deviceOptions}
                onChange=${(v) => { if (connect.stage === 'from') setConnect(connectPickDevice(connect, v)) }} />
              <${Select} label="To (load side)" value=${connect.toId} options=${deviceOptions}
                onChange=${(v) => { if (connect.stage === 'to') setConnect(connectPickDevice(connect, v)) }} />
            `}
          </div>
          ${tool === 'live' && html`<${LiveBar} live=${live} error=${live.error} />`}
          ${tool === 'place' && html`<p class="meta">Choose a device, then click a calibrated plan to place it. A click in one view sets only the two axes it shows. Drag a marker in Select mode to adjust it.</p>`}
          ${offerDevice && html`
            <div class="route-info" data-testid="place-offer" role="status">
              <span>The ${placeOffer.axis} of <strong>${offerDevice.name}</strong> is not set yet. Click it in a ${placeOffer.view} view.</span>
              <div class="row-actions">
                <button data-testid="place-offer-view" onClick=${() => showView(placeOffer.view)}>Switch to ${placeOffer.view} view</button>
                <button data-testid="place-offer-split" onClick=${() => setSplit(true)}>Split</button>
              </div>
            </div>
          `}
          ${tool === 'place' && insideCount > 0 && html`<p class="meta" data-testid="inside-note">${insideCount} ${insideCount === 1 ? 'device is' : 'devices are'} inside an enclosure and not listed: place the enclosure instead, its marker stands for what is inside it.</p>`}
          ${connecting && html`<p class="meta">Pick the From and To devices by clicking their markers on a plan (or with the lists), then click the route on the plan and finish. The cable gets the drawn route and its measured length.</p>`}
          ${tool === 'route' && html`<p class="meta">Choose a cable, a conduit or a backbone, then click to add waypoints. A conduit or backbone route is just its points; a backbone starts or ends at a tap device that sits at that end of it. A wire run route starts at the run's from-device when that is placed. Drag a waypoint to adjust it, or click it to select it for deletion. A new point takes the axis this view does not show from the point before it: switch views or turn Split on to set it.</p>`}
          ${connecting && html`
            <div class="route-info" data-testid="connect-panel">
              <span data-testid="connect-hint">${connectHint(connect, connectNames)}</span>
              ${connect.waypoints.length > 0 && html`<span>Measured route: <strong>${(connectLength || 0).toFixed(2)} m</strong></span>`}
              ${notice && html`<span class="meta" data-testid="notice">${notice}</span>`}
              ${!finishing && html`
                <div class="row-actions">
                  <button data-testid="connect-undo" disabled=${connect.stage === 'from'} onClick=${() => setConnect(connectUndo(connect))}>Undo</button>
                  <button data-testid="connect-finish" disabled=${!connectCanFinish(connect)} onClick=${() => setFinishing({ more: null })}>Finish</button>
                  <button onClick=${resetConnect}>Cancel</button>
                </div>`}
              ${finishing && !finishing.more && html`<${CablePopover}
                start=${startValues({ a: connectFrom, b: connectTo, cables: liveRuns, defaults: wireRunInitialValues(settings), keepOrder: true })}
                style="position:static"
                lengthNote=${connect.waypoints.length
                  ? `Length: ${metersToLengthUnit(connectLength || 0, connectLengthUnit)} ${connectLengthUnit}, measured from the drawn route.`
                  : 'No route drawn, so no length is recorded.'}
                onCreate=${(payload) => createConnected(payload, null, true).catch((err) => { throw err })}
                onMore=${(values) => setFinishing({ more: {
                  ...values,
                  ...(connect.waypoints.length && connectLength ? { length: metersToLengthUnit(connectLength, values.lengthUnit || connectLengthUnit), lengthUnit: values.lengthUnit || connectLengthUnit } : {})
                } })}
                onCancel=${() => setFinishing(null)} />`}
              ${finishing && finishing.more && renderCableForm({
                prefill: finishing.more,
                devices,
                cables: wireRuns,
                circuits,
                onDevicesChanged: reload,
                onSaved: (payload, id) => createConnected(payload, id, false),
                onCancel: () => setFinishing(null)
              })}
            </div>
          `}
          </div>

          <div class="panel-section" data-testid="panel-highlight">
            <h4>Highlight</h4>
            <${Select} label="Circuit" value=${circuitId} options=${circuitOptions}
              onChange=${(v) => { setCircuitId(v); setRunId(null); setWaypointIndex(null) }} />
            ${tool !== 'place' && !connecting && html`
              <${Select} label="Cable" value=${runId} options=${runOptions}
                onChange=${(v) => { setRunId(v); setConduitId(null); setBusId(null); setWaypointIndex(null) }} />
              <${Select} label="Conduit" value=${conduitId} options=${conduitOptions}
                onChange=${(v) => { setConduitId(v); setRunId(null); setBusId(null); setWaypointIndex(null) }} />
              <${Select} label="Backbone" value=${busId} options=${busOptions}
                onChange=${(v) => { setBusId(v); setRunId(null); setConduitId(null); setWaypointIndex(null) }} />
            `}
          </div>

          <div class="panel-section" data-testid="panel-show">
            <h4>Show</h4>
            ${LAYER_SWITCHES.map((sw) => html`
              <label class="inline" key=${sw.key}>
                <input type="checkbox" data-testid=${'show-' + sw.key} checked=${layers[sw.key]} onChange=${() => setLayers(toggleLayer(layers, sw.key))} />
                ${sw.label}
              </label>
            `)}
            ${placedRoles.length > 0 && html`
              <div class="show-roles" data-testid="show-roles">
                <span class="meta">Roles</span>
                ${placedRoles.map((r) => html`
                  <label class="inline" key=${r.value}>
                    <input type="checkbox" data-testid=${'role-' + r.value} checked=${roleShown(layers, r.value)} onChange=${() => setLayers(toggleRole(layers, r.value))} />
                    ${r.label}
                  </label>
                `)}
              </div>
            `}
          </div>

        ${unroutedBus.length > 0 && html`
          <details class="unrouted" data-testid="unrouted-buses">
            <summary>${unroutedBus.length === 1 ? '1 backbone is' : `${unroutedBus.length} backbones are`} not drawn on the plans</summary>
            <p class="meta">These have no route yet. Pick one to draw it.</p>
            ${unroutedBus.map((b) => html`
              <div class="list-item" key=${b.id}>
                <div>${b.name}</div>
                <button onClick=${() => drawBus(b.id)}>Draw</button>
              </div>
            `)}
          </details>
        `}
        ${unrouted.length > 0 && html`
          <details class="unrouted">
            <summary>${unrouted.length === 1 ? '1 cable is' : `${unrouted.length} cables are`} not drawn on the plans</summary>
            <p class="meta">These have no route of their own and no conduit with a drawn route. Pick one to draw it.</p>
            <div class="unrouted-list" data-testid="unrouted-list">
              ${unrouted.map((r) => html`
                <div class="list-item" key=${r.id}>
                  <div>
                    <div><a class="route-link" href=${hashForState({ tab: 'cables', id: r.id })}>${cableName(r, deviceNameById)}</a></div>
                    ${r.cableLabel && html`<div class="meta">${deviceNameById.get(r.fromDeviceId) || '?'} to ${deviceNameById.get(r.toDeviceId) || '?'}</div>`}
                  </div>
                  <button onClick=${() => drawCable(r.id)}>Draw</button>
                </div>
              `)}
            </div>
          </details>
        `}

          <${FloorplanLegend} />

          <details class="panel-section" data-testid="panel-plans">
            <summary>Plans</summary>
            ${active.map((p) => html`
              <div class="panel-plan" key=${p.id} data-testid="panel-plan">
                <strong>${p.name}</strong> <span class="meta">(${p.view === 'top' ? 'top-down' : 'side'})</span>
                ${p.calibration
                  ? html`<p class="meta" data-testid="plan-scale">Scale: ${p.calibration.pxPerMeter.toFixed(2)} drawing units per meter. The bow is toward the ${lengthDirection(p.calibration)} of this drawing. If that is wrong, or differs from your other plans, recalibrate.</p>`
                  : html`<p class="meta">Not calibrated yet.</p>`}
                <div class="row-actions">
                  <button onClick=${() => calibrate(p, true)}>${p.calibration ? 'Recalibrate' : 'Calibrate'}</button>
                  <button onClick=${() => actions.removePlan(p)}>Remove plan</button>
                </div>
              </div>
            `)}
            ${!showNewPlan && html`<div class="row-actions"><button data-testid="add-plan-open" onClick=${() => setShowNewPlan(true)}>Add a plan</button></div>`}
            ${showNewPlan && newPlanForm()}
          </details>
          </div>
        </aside>
        `}
        </div>
        </div>
      `}

      ${!loading && active.length === 0 && newPlanForm()}
    </div>
  `
}
