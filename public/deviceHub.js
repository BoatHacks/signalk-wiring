// What the device page gathers about one device (plan 0052): the cables that end
// on it, the circuits it is on and the schematic pages and floorplans that show
// it. Pure, so it is tested without a DOM.
import { pointToPx, planShowsPoint } from './floorplan.js'

const live = (r) => r && r.status !== 'removed'

// The cables that start or end on a device. `direction` is 'to' when the cable
// goes from this device to the other one, else 'from'. A jumper between two
// terminals of the device counts once. Removed cables only when asked for.
export function cablesOfDevice (deviceId, cables, { includeRemoved = false } = {}) {
  return (cables || [])
    .filter((c) => (includeRemoved || live(c)) && (c.fromDeviceId === deviceId || c.toDeviceId === deviceId))
    .map((cable) => {
      const out = cable.fromDeviceId === deviceId
      return { cable, direction: out ? 'to' : 'from', otherId: out ? cable.toDeviceId : cable.fromDeviceId }
    })
}

// The circuits a device is on: it protects them, supplies them, ends them, or
// one of their feed or return cables touches it.
export function circuitsOfDevice (deviceId, circuits, cables) {
  const touching = new Set(cablesOfDevice(deviceId, cables).map(({ cable }) => cable.id))
  return (circuits || []).filter((c) => {
    const d = c.derived
    if (!live(c) || !d) return false
    return d.protectorId === deviceId ||
      (d.supplyDeviceIds || []).includes(deviceId) ||
      (d.endDeviceIds || []).includes(deviceId) ||
      (d.cableIds || []).some((id) => touching.has(id)) ||
      (d.returnCableIds || []).some((id) => touching.has(id))
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)))
}

// The device and the enclosures it is in, the device first.
function chainOf (device, byId) {
  const chain = []
  const seen = new Set()
  for (let d = device; d && !seen.has(d.id); d = byId.get(d.parentId)) {
    seen.add(d.id)
    chain.push(d)
  }
  return chain
}

// The schematic pages and floorplans that show a device. A device inside an
// enclosure is shown through it: `via` then names the enclosure, else it is null.
export function shownOn (deviceId, devices, schematics, plans) {
  const byId = new Map((devices || []).map((d) => [d.id, d]))
  const device = byId.get(deviceId)
  if (!device) return { schematics: [], plans: [] }
  const chain = chainOf(device, byId)
  const byName = (a, b) => String(a.name).localeCompare(String(b.name))

  const pages = []
  for (const s of (schematics || []).filter(live)) {
    const drawn = new Set((s.devices || []).map((p) => p.deviceId))
    const at = chain.find((d) => drawn.has(d.id))
    if (at) pages.push({ id: s.id, name: s.name, via: at.id === deviceId ? null : at.id })
  }

  // On a floorplan an enclosed device stands where its outermost enclosure does.
  const root = chain[chain.length - 1]
  const point = { x: root.posX ?? null, y: root.posY ?? null, z: root.posZ ?? null }
  const shown = []
  for (const plan of (plans || []).filter(live)) {
    if (!plan.calibration || !planShowsPoint(plan, point) || !pointToPx(plan.calibration, plan.view, point)) continue
    shown.push({ id: plan.id, name: plan.name, view: plan.view, via: root.id === deviceId ? null : root.id })
  }
  return { schematics: pages.sort(byName), plans: shown.sort(byName) }
}
