// The bar of the standalone (plan 0051): which data is open and where it is,
// and the actions on the whole of it.

const channel = 'BroadcastChannel' in window ? new BroadcastChannel(`wiring:${new URL('.', window.location.href).pathname}`) : null

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k === 'class') node.className = v
    else node.setAttribute(k, v)
  }
  node.append(...children.filter((c) => c !== null && c !== false))
  return node
}

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isInstalled = () => navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches

async function call (name, options) {
  const res = await fetch(`__standalone__/${name}`, options)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error || body.message || `request failed (${res.status})`)
  }
  return res
}

function reloadAll () {
  if (channel) channel.postMessage('reload')
  window.location.hash = '#/'
  window.location.reload()
}

async function replaceData (name, body, question) {
  // Asked again at the time of the click: edits may have come since the load.
  const status = await (await call('status')).json()
  if ((status.edited || status.origin !== 'demo') && !window.confirm(question)) return
  await call(name, { method: 'POST', body })
  reloadAll()
}

const REPLACE = 'This replaces the data stored in this browser. Use Download first if you want to keep it. Continue?'

async function download () {
  const blob = await (await call('download')).blob()
  const name = `wiring-${new Date().toISOString().slice(0, 10)}.zip`
  const file = new File([blob], name, { type: 'application/zip' })
  // In an app on the Home Screen of iOS a download link is unreliable; the
  // share sheet offers "Save to Files".
  if (isIos() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (err) {
      if (err.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(blob)
  const link = el('a', { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

function dialog (title, ...children) {
  const box = el('dialog', { class: 'standalone-dialog', 'data-testid': 'standalone-dialog' },
    el('h2', {}, title), ...children)
  box.addEventListener('close', () => box.remove())
  document.body.append(box)
  box.showModal()
  return box
}

const FIELDS = [
  ['convention', 'Wiring convention', [['freestyle', 'Freestyle / none'], ['abyc-e11', 'ABYC E-11'], ['din-en-iso-13297', 'DIN EN ISO 13297']]],
  ['defaultGaugeUnit', 'Default gauge unit', [['AWG', 'AWG'], ['mm2', 'mm\u00b2']]],
  ['defaultLengthUnit', 'Default length unit', [['m', 'Meters'], ['ft', 'Feet']]],
  ['voltageDropLimitCritical', 'Voltage drop limit, critical loads (%)', { min: 0.5, max: 20 }],
  ['voltageDropLimitNormal', 'Voltage drop limit, other loads (%)', { min: 0.5, max: 20 }],
  ['coldTemperatureC', 'Lowest expected panel temperature (C)', { min: -40, max: 25 }]
]

async function settingsDialog () {
  const current = await (await call('settings')).json()
  const inputs = new Map()
  const rows = FIELDS.map(([key, label, spec]) => {
    const input = Array.isArray(spec)
      ? el('select', { name: key }, ...spec.map(([value, text]) => el('option', { value }, text)))
      : el('input', { name: key, type: 'number', step: 'any', min: spec.min, max: spec.max, required: '' })
    input.value = current[key]
    inputs.set(key, input)
    return el('label', {}, el('span', {}, label), input)
  })
  const box = dialog('Settings', el('form', {
    onsubmit: async (event) => {
      event.preventDefault()
      const out = {}
      for (const [key, , spec] of FIELDS) out[key] = Array.isArray(spec) ? inputs.get(key).value : Number(inputs.get(key).value)
      try {
        await call('settings', { method: 'PUT', body: JSON.stringify(out) })
        reloadAll()
      } catch (err) {
        window.alert(err.message)
      }
    }
  }, ...rows, el('div', { class: 'row-actions' },
    el('button', { type: 'submit' }, 'Save'),
    el('button', { type: 'button', onclick: () => box.close() }, 'Cancel'))))
}

// Attachments open in a new tab on a server. Here only this page can reach
// them, so they are fetched and shown, or offered to save.
function catchAttachmentLinks () {
  document.addEventListener('click', async (event) => {
    const link = event.target.closest && event.target.closest('a[href^="/plugins/signalk-wiring/attachments/"]')
    if (!link) return
    event.preventDefault()
    const res = await fetch(link.getAttribute('href'))
    if (!res.ok) return window.alert('The file could not be read.')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const name = (link.textContent || '').trim() || (link.querySelector('img') || {}).alt || 'attachment'
    const box = dialog(name,
      blob.type.startsWith('image/') ? el('img', { src: url, alt: name }) : null,
      el('div', { class: 'row-actions' },
        el('a', { href: url, download: name }, 'Save file'),
        el('button', { type: 'button', onclick: () => box.close() }, 'Close')))
    box.addEventListener('close', () => URL.revokeObjectURL(url))
  })
}

const LABELS = { demo: 'Demo boat', user: 'Your data', empty: 'Your data' }

export async function showBar (status) {
  if (channel) channel.onmessage = () => window.location.reload()
  catchAttachmentLinks()

  const picker = el('input', { type: 'file', accept: '.zip,.db,application/zip', class: 'standalone-file', 'data-testid': 'standalone-file' })
  picker.addEventListener('change', async () => {
    const file = picker.files[0]
    picker.value = ''
    if (!file) return
    try {
      await replaceData('open', file, REPLACE)
    } catch (err) {
      window.alert(`The file could not be opened: ${err.message}`)
    }
  })

  const menu = el('details', { class: 'standalone-menu' })
  const item = (label, testid, action) => el('button', {
    type: 'button',
    'data-testid': testid,
    onclick: async () => {
      menu.open = false
      try { await action() } catch (err) { window.alert(err.message) }
    }
  }, label)
  menu.append(
    el('summary', { 'data-testid': 'standalone-menu' }, 'Boat file'),
    el('div', { class: 'standalone-items' },
      item('Open a file', 'standalone-open', () => picker.click()),
      item('Download', 'standalone-download', download),
      item('New empty boat', 'standalone-new', () => replaceData('new', null, REPLACE)),
      item('Reset to demo', 'standalone-reset', () => replaceData('reset', null, REPLACE)),
      item('Settings', 'standalone-settings', settingsDialog),
      el('a', { href: 'agents.md', target: '_blank', rel: 'noreferrer', 'data-testid': 'standalone-agents' }, 'For AI assistants')))
  document.addEventListener('click', (event) => { if (!menu.contains(event.target)) menu.open = false })

  const chip = el('span', { class: 'standalone-chip', 'data-testid': 'standalone-chip' }, LABELS[status.origin] || 'Your data')
  const note = el('span', { class: 'standalone-note' }, 'Stored only in this browser.')
  const hint = isIos() && !isInstalled() && !sessionStorage.getItem('wiring.hintHidden') && el('p', { class: 'standalone-hint', 'data-testid': 'standalone-hint' },
    'Safari can delete this data after a week without a visit. To keep it, tap Share, then Add to Home Screen. The installed app starts with its own data, so use Download here and Open there.',
    el('button', {
      type: 'button',
      onclick: (event) => {
        sessionStorage.setItem('wiring.hintHidden', '1')
        event.target.parentElement.remove()
      }
    }, 'Hide'))

  document.getElementById('bar').append(el('div', { class: 'standalone-bar' }, chip, note, menu), ...(hint ? [hint] : []), picker)

  // The chip says when the demo has been changed.
  const refresh = async () => {
    const now = await (await call('status')).json()
    chip.textContent = now.origin === 'demo' && now.edited ? 'Demo boat, edited' : LABELS[now.origin] || 'Your data'
  }
  await refresh()
  setInterval(() => { refresh().catch(() => {}) }, 5000)
}
