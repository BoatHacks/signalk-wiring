// The Cables tab's column rules (plan 0053). Pure, so it is tested without a DOM.
import { badgesFor } from './cableChecks.js'

// The columns that are left out when every visible cable is empty in them.
// `circuitsOf(cable)` gives its circuits, `resultOf(cable)` its check result.
export function hiddenColumns (cables, { circuitsOf, resultOf }) {
  if (cables.length === 0) return new Set()
  const has = {
    conduits: (c) => (c.conduitIds || []).length > 0,
    gauge: (c) => Boolean(c.gauge) || c.quantity > 1,
    length: (c) => Boolean(c.length),
    zone: (c) => Boolean(c.zone) || (c.tags || []).length > 0,
    circuit: (c) => circuitsOf(c).length > 0,
    checks: (c) => badgesFor(resultOf(c)).length > 0,
    status: (c) => c.status !== 'active'
  }
  return new Set(Object.keys(has).filter((key) => !cables.some(has[key])))
}
