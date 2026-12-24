// The gauge unit a new cable starts with (plan 0054). A unit the plugin setting
// picks (anything but its AWG default) wins; otherwise the unit last saved in
// this browser, and AWG without one.
const KEY = 'wiring-gauge-unit'
const UNITS = ['AWG', 'mm2']

const storage = () => {
  try { return globalThis.localStorage || null } catch (err) { return null }
}

export function preferredGaugeUnit (settingUnit, store = storage()) {
  if (settingUnit && settingUnit !== 'AWG') return settingUnit
  let last = null
  try { last = store && store.getItem(KEY) } catch (err) { /* restricted browser */ }
  return UNITS.includes(last) ? last : (settingUnit || 'AWG')
}

export function rememberGaugeUnit (unit, store = storage()) {
  if (!UNITS.includes(unit)) return
  try { store && store.setItem(KEY, unit) } catch (err) { /* restricted browser */ }
}
