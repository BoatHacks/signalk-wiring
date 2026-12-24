// Small switches of the Floorplan page.
//
// Whether the Floorplan tab is shown (plugin option showFloorplan, default on).
// App.js sets it from the settings; the Floorplan tab, its route and the hints
// and counts that mention the floorplan read it.
//
// Which plans the page draws (plan 0055): one at a time, or a top view and a
// side view in split. And the side panel of the workspace (plan 0056).

let shown = true

export function setFloorplanShown (value) {
  shown = value !== false
}

export function floorplanShown () {
  return shown
}

export const SPLIT_STORAGE_KEY = 'signalk-wiring-floorplan-split'
export const SPLIT_MIN_WIDTH = 1200

// The stored choice ('on' or 'off') when there is one, else by window width.
export function splitOn (stored, width) {
  if (stored === 'on') return true
  if (stored === 'off') return false
  return width >= SPLIT_MIN_WIDTH
}

export function loadSplit (storage) {
  try {
    const value = (storage || globalThis.localStorage).getItem(SPLIT_STORAGE_KEY)
    return value === 'on' || value === 'off' ? value : null
  } catch (_) {
    return null
  }
}

export function saveSplit (on, storage) {
  try {
    (storage || globalThis.localStorage).setItem(SPLIT_STORAGE_KEY, on ? 'on' : 'off')
  } catch (_) { /* storage blocked: the choice lasts for the page */ }
}

// The plans to draw, in order. `view` is the group of the plan picked last.
export function shownPlans ({ split, view, topPlan, sidePlan }) {
  if (split) return [topPlan, sidePlan].filter(Boolean)
  const plan = view === 'side' ? sidePlan || topPlan : topPlan || sidePlan
  return plan ? [plan] : []
}

// After a click in `view` placed a device at `position`: the other view and the
// axis it can set, or null when nothing is missing.
export function missingAxisOffer (position, view) {
  if (view === 'top' && position.z == null) return { view: 'side', axis: 'height' }
  if (view === 'side' && position.y == null) return { view: 'top', axis: 'athwartships position' }
  return null
}

export const PANEL_STORAGE_KEY = 'signalk-wiring-floorplan-panel'

// The Panel button's stored choice ('open' or 'closed'), null when unset.
export function loadPanel (storage) {
  try {
    const value = (storage || globalThis.localStorage).getItem(PANEL_STORAGE_KEY)
    return value === 'open' || value === 'closed' ? value : null
  } catch (_) {
    return null
  }
}

export function savePanel (open, storage) {
  try {
    (storage || globalThis.localStorage).setItem(PANEL_STORAGE_KEY, open ? 'open' : 'closed')
  } catch (_) { /* storage blocked: the choice lasts for the page */ }
}

// The one line of the phone's closed bottom sheet.
export function peekLine ({ tool, selected, listed, connectHint }) {
  if (tool === 'connect') return connectHint
  if (tool === 'live') return 'Click a lamp or consumer to switch it.'
  if (tool === 'route') return selected ? `Route of ${selected}` : 'Choose a cable, then click waypoints.'
  if (selected) return `Selected: ${selected}`
  if (listed) return `${listed} items here, tap to list`
  if (tool === 'place') return 'Choose a device, then click a plan.'
  return 'Highlight, layers and plans'
}
