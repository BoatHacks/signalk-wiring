// The one menu of a list row (plan 0053): a button with a large target that
// opens a small list of actions. It closes on a choice, on Escape, on a press
// outside it and when the page scrolls.
import { html, useState, useEffect, useRef } from './vendor/preact-standalone.module.js'
import { placePopover } from './popoverPlace.js'

const SIZE = { width: 200, height: 260 }

// items: [{ label, onClick, testId }]; false entries are left out.
export function RowMenu ({ items, label }) {
  const [anchor, setAnchor] = useState(null)
  const ref = useRef(null)
  useEffect(() => {
    if (!anchor) return undefined
    const close = () => setAnchor(null)
    const key = (e) => { if (e.key === 'Escape') close() }
    const press = (e) => { if (ref.current && !ref.current.contains(e.target)) close() }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', press, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', press, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [anchor])

  const toggle = (e) => {
    if (anchor) { setAnchor(null); return }
    const r = e.currentTarget.getBoundingClientRect()
    setAnchor({ x: r.right - SIZE.width / 2, y: r.bottom })
  }
  const shown = items.filter(Boolean)
  const place = anchor && placePopover(anchor, { width: SIZE.width, height: shown.length * 48 + 8 }, { width: window.innerWidth, height: window.innerHeight }, 8, 4)
  return html`
    <span class="row-menu" ref=${ref}>
      <button type="button" class="row-menu-btn" data-testid="row-menu" aria-haspopup="menu" aria-expanded=${anchor ? 'true' : 'false'}
        aria-label=${label} title=${label} onClick=${toggle}>\u22EF</button>
      ${anchor && html`
        <div class="row-menu-list" role="menu" style=${`left:${place.left}px;top:${place.top}px;width:${SIZE.width}px;max-height:${place.maxHeight}px`}>
          ${shown.map((item) => html`
            <button type="button" role="menuitem" key=${item.label} data-testid=${item.testId}
              onClick=${() => { setAnchor(null); item.onClick() }}>${item.label}</button>
          `)}
        </div>
      `}
    </span>
  `
}
