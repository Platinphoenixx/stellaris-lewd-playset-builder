import { join } from 'node:path'
import { utilityProcess, type UtilityProcess, type WebContents } from 'electron'
import type { SubscribeResult } from '@shared/api'

let current: { worker: UtilityProcess; finish: (r: SubscribeResult) => void } | undefined

/**
 * Subscribes to Workshop items through the Steam helper process (steamWorker.ts) and waits for their downloads. Progress
 * goes to the window as 'steam:progress' events. One run at a time; `stopSubscribing` ends it (Steam then no longer
 * shows Stellaris as running).
 */
export function subscribeWorkshop(ids: string[], sender: WebContents): Promise<SubscribeResult> {
  if (current) return Promise.resolve({ ok: false, message: 'Subscribing is already running.', results: [] })
  return new Promise<SubscribeResult>((resolve) => {
    const worker = utilityProcess.fork(join(__dirname, 'steamWorker.js'), [], { serviceName: 'Stellaris Playset Builder – Steam' })
    let settled = false
    const finish = (r: SubscribeResult) => { if (!settled) { settled = true; current = undefined; resolve(r) } }
    current = { worker, finish }
    worker.on('message', (msg) => {
      if (msg?.type === 'progress') { if (!sender.isDestroyed()) sender.send('steam:progress', msg) }
      else if (msg?.type === 'done') finish({ ok: true, results: msg.results })
      else if (msg?.type === 'error') finish({ ok: false, message: `Steam: ${msg.message}. Is Steam running and logged in to the account that owns Stellaris?`, results: [] })
    })
    worker.on('exit', (code) => finish({ ok: false, message: `The Steam helper stopped (code ${code}).`, results: [] }))
    worker.postMessage({ ids })
  })
}

/** Ends a running subscription run; what Steam already has stays subscribed and keeps downloading. */
export function stopSubscribing(): boolean {
  if (!current) return false
  const c = current
  c.finish({ ok: false, message: 'Stopped. What Steam already has stays subscribed and keeps downloading.', results: [] })
  c.worker.kill()
  return true
}
