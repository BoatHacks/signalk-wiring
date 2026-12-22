// Starts the standalone (plan 0051): the service worker first, since it is the
// server the web app talks to, then the bar and the web app itself.
import { showBar } from './bar.js'

window.wiringStandalone = true

const fail = (message) => {
  const app = document.getElementById('app')
  app.textContent = message
  app.className = 'boot-error'
}

const controlled = () => new Promise((resolve) => {
  if (navigator.serviceWorker.controller) return resolve(true)
  navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true })
  setTimeout(() => resolve(Boolean(navigator.serviceWorker.controller)), 5000)
})

async function boot () {
  if (!('serviceWorker' in navigator) || !window.indexedDB) {
    fail('This browser cannot run the app here. It needs service workers and storage, which private windows may turn off.')
    return
  }
  await navigator.serviceWorker.register('sw.js')
  await navigator.serviceWorker.ready
  // A forced reload skips the worker; one more plain reload brings it back.
  if (!await controlled()) {
    if (!sessionStorage.getItem('wiring.reloaded')) {
      sessionStorage.setItem('wiring.reloaded', '1')
      window.location.reload()
      return
    }
    fail('The app could not start. Close this tab and open it again.')
    return
  }
  sessionStorage.removeItem('wiring.reloaded')
  const res = await fetch('__standalone__/status')
  if (!res.ok) throw new Error((await res.json()).message || `status ${res.status}`)
  await showBar(await res.json())
  // Ask the browser not to clear the data when space runs short.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {})
  await import('./app.js')
}

boot().catch((err) => fail(`The app could not start: ${err.message}`))
