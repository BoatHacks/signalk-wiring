// The Selection section of the Floorplan panel (plan 0057): the facts of what
// was clicked, and the list behind a cluster or a bundle. The facts come from
// floorSelection.js; the actions are the children.
import { html } from './vendor/preact-standalone.module.js'
import { DeviceIcon } from './deviceIcon.js'
import { CheckReasoning } from './cableCheckView.js'

const links = (list) => list.map((l, i) => html`${i ? ', ' : ''}<a key=${l.hash + i} href=${l.hash}>${l.text}</a>`)

export function SelectionPanel ({ facts, device, result, onBack, children }) {
  return html`
    <div class="panel-section selection-panel" data-testid="selection-panel" data-kind=${facts.kind}>
      ${onBack && html`<div><button class="link-button" data-testid="selection-back" onClick=${onBack}>Back to list</button></div>`}
      <div class="selection-head">${device && html`<${DeviceIcon} device=${device} size=${22} />`}<strong>${facts.title}</strong></div>
      <dl class="selection-facts">
        ${facts.facts.map((f) => html`
          <dt key=${'t' + f.label}>${f.label}</dt>
          <dd key=${'d' + f.label}>${f.links && f.links.length ? links(f.links) : f.value}</dd>
        `)}
      </dl>
      ${facts.holds && html`
        <div data-testid="enclosure-popover">
          <span>Holds ${facts.holds.length === 0 ? 'nothing' : facts.holds.length}</span>
          <ul class="enclosure-contents">
            ${facts.holds.map((l) => html`<li key=${l.hash}><a href=${l.hash} data-testid="enclosure-content-link">${l.text}</a></li>`)}
          </ul>
        </div>
      `}
      ${result && html`
        <details data-testid="selection-check">
          <summary>How the check was worked out</summary>
          <${CheckReasoning} result=${result} />
        </details>
      `}
      <div class="row-actions"><a class="selection-open" data-testid="selection-open" href=${facts.open.hash}>${facts.open.text}</a></div>
      ${children}
    </div>
  `
}

// The devices of a cluster, or the cables or conduits of a bundle.
//   items: [{ id, name }]; onGrip(e, id) starts dragging a cluster device.
export function SelectionList ({ list, items, onPick, onGrip, onClose }) {
  const cluster = list.type === 'cluster'
  const title = cluster
    ? `${items.length} devices here`
    : `${items.length} ${list.kind === 'run' ? 'cables' : 'conduits'} along this stretch`
  return html`
    <div class="panel-section selection-list ${cluster ? 'cluster' : 'bundle-list'}" data-testid=${cluster ? 'cluster-list' : 'bundle-list'}>
      <strong>${title}</strong>
      ${cluster && html`<p class="meta grip-hint">Drag a grip onto the plan to move that device.</p>`}
      <ul>
        ${items.map((m) => html`
          <li key=${m.id}>
            ${cluster && html`<span class="drag-grip" data-testid="cluster-drag" title="Drag onto the plan to move this device"
              onPointerDown=${(e) => onGrip(e, m.id)}></span>`}
            <button class="link-button" data-testid=${cluster ? 'cluster-device-link' : 'bundle-member'} onClick=${() => onPick(m.id)}>${m.name}</button>
          </li>
        `)}
      </ul>
      <button onClick=${onClose}>Close</button>
    </div>
  `
}
