// What Fit frames on a floorplan (plan 0058): the drawing coordinates of
// everything drawn on a plan, or of the highlighted items, and the view box
// around them. Pure, so it is tested without a DOM.
import { pointToPx, planShowsPoint, effectiveCableRoute, conduitRoutePoints, busRoutePoints } from './floorplan.js'
import { roleShown } from './floorLayers.js'
import { isInside } from './enclosures.js'

export const FRAME_MARGIN = 0.1 // of the frame, on each side
export const FRAME_MIN_SPAN = 0.2 // of the drawing's width

const live = (r) => r && r.status !== 'removed'

// data: { devices, wireRuns, conduits, backbones, devicesById, conduitsById }.
// `only` limits the frame to highlighted items: { deviceIds, runIds,
// conduitIds, busIds } as sets; without it everything the layers show counts.
export function framePoints (plan, data, layers, only = null) {
  const cal = plan.calibration
  if (!cal) return []
  const out = []
  const add = (point) => {
    if (!planShowsPoint(plan, point)) return
    const px = pointToPx(cal, plan.view, point)
    if (px) out.push(px)
  }

  // A device inside an enclosure stands where its outermost enclosure does.
  const outermost = (device) => {
    const seen = new Set()
    let d = device
    while (d && d.parentId && data.devicesById.has(d.parentId) && !seen.has(d.id)) {
      seen.add(d.id)
      d = data.devicesById.get(d.parentId)
    }
    return d
  }
  const addDevice = (d) => { if (live(d)) add({ x: d.posX ?? null, y: d.posY ?? null, z: d.posZ ?? null }) }
  if (only) {
    for (const id of only.deviceIds) addDevice(outermost(data.devicesById.get(id)))
  } else if (layers.devices) {
    for (const d of data.devices) if (!isInside(d) && roleShown(layers, d.role)) addDevice(d)
  }

  const wanted = (ids, item) => live(item) && (!only || ids.has(item.id))
  if (only || layers.cables) {
    for (const run of data.wireRuns) {
      if (wanted(only && only.runIds, run)) effectiveCableRoute(run, null, data.devicesById, data.conduitsById).points.forEach(add)
    }
    for (const bus of data.backbones || []) {
      if (wanted(only && only.busIds, bus)) busRoutePoints(bus, data.devicesById).points.forEach(add)
    }
  }
  if (only || layers.conduits) {
    for (const conduit of data.conduits) {
      if (wanted(only && only.conduitIds, conduit)) conduitRoutePoints(conduit).forEach(add)
    }
  }
  return out
}

// The view box { x, y, width, height } around the points, with a margin and the
// pane's aspect (width over height), or null when there are no points.
export function frameBox (points, size, aspect) {
  if (!points.length) return null
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const grow = 1 + 2 * FRAME_MARGIN
  let width = Math.max((x1 - x0) * grow, size.width * FRAME_MIN_SPAN)
  let height = (y1 - y0) * grow
  const ratio = aspect > 0 ? aspect : size.width / size.height
  if (width / height < ratio) width = height * ratio
  else height = width / ratio
  return { x: (x0 + x1) / 2 - width / 2, y: (y0 + y1) / 2 - height / 2, width, height }
}
