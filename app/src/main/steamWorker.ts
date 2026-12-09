/**
 * Separate process (Electron utilityProcess) that talks to the running Steam client as Stellaris (app 281990),
 * subscribes to Workshop items and waits for their downloads, then exits. Kept out of the app process, so Steam shows
 * the game as running only while subscribing (the app can stop it at any time). Based on the WH3 app's worker.
 *
 * Steam can drop a fresh subscription again: its client asks the server for the subscription list right after the
 * subscribe, and when the server's answer does not have the item yet, the item is removed as "unsubscribed" (seen
 * 2026-11-18 in Steam's workshop_log.txt: subscribed 12:15:21, downloaded, removed). So the worker subscribes all items
 * first, then watches them together and subscribes again (up to three times) an item that lost its subscription.
 *
 * Messages: in  { ids: string[] }
 *           out { type: 'progress', id, status, current?, total? } … { type: 'done', results } | { type: 'error', message }
 */
import * as steamworks from 'steamworks.js'

const APP_ID = 281990
const STATE_SUBSCRIBED = 1
const STATE_INSTALLED = 4
const STATE_NEEDS_UPDATE = 8
const STATE_DOWNLOADING = 16
const STATE_DOWNLOAD_PENDING = 32
const POLL_MS = 1000
/** an item that shows no change for this long is left to Steam (it goes on in the background) */
const STALL_MS = 5 * 60 * 1000
const RESUBSCRIBE_AFTER_MS = 3000
const MAX_TRIES = 3

type Status = 'subscribed' | 'downloading' | 'installed' | 'failed'
interface Result { id: string; status: Status; folder?: string; error?: string }

const post = (msg: unknown) => process.parentPort.postMessage(msg)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const reason = (e: unknown) => {
  const m = (e as Error).message
  // Steam answers "file not found" for items that were deleted or hidden on the Workshop
  return /not found/i.test(m) ? 'not on the Workshop any more (removed or hidden by its author)' : m
}

async function run(ids: string[]): Promise<Result[]> {
  const client = steamworks.init(APP_ID)
  const results = new Map<string, Result>()
  const pending = new Map<string, { item: bigint; tries: number; lostSince?: number; changed: number; last: string }>()
  const subscribe = async (id: string, item: bigint): Promise<boolean> => {
    try {
      await client.workshop.subscribe(item)
      client.workshop.download(item, true)
      post({ type: 'progress', id, status: 'subscribed' })
      return true
    } catch (e) {
      results.set(id, { id, status: 'failed', error: reason(e) })
      post({ type: 'progress', id, status: 'failed' })
      return false
    }
  }
  // 1. subscribe all (Steam queues the downloads itself)
  for (const id of ids) {
    const item = BigInt(id)
    if (await subscribe(id, item)) pending.set(id, { item, tries: 1, changed: Date.now(), last: '' })
  }
  // 2. watch them together until each is installed, lost for good or stalled
  while (pending.size) {
    await sleep(POLL_MS)
    const now = Date.now()
    for (const [id, p] of [...pending]) {
      const state = client.workshop.state(p.item)
      const busy = state & (STATE_NEEDS_UPDATE | STATE_DOWNLOADING | STATE_DOWNLOAD_PENDING)
      if (state & STATE_SUBSCRIBED && state & STATE_INSTALLED && !busy) {
        results.set(id, { id, status: 'installed', folder: client.workshop.installInfo(p.item)?.folder })
        post({ type: 'progress', id, status: 'installed' })
        pending.delete(id)
        continue
      }
      if (!(state & STATE_SUBSCRIBED) && !busy) {
        // Steam dropped the subscription: wait a moment (it may still be on its way), then subscribe again
        p.lostSince ??= now
        if (now - p.lostSince < RESUBSCRIBE_AFTER_MS) continue
        if (p.tries >= MAX_TRIES) {
          results.set(id, { id, status: 'failed', error: `Steam did not keep the subscription (tried ${p.tries} times) – subscribe on its page` })
          post({ type: 'progress', id, status: 'failed' })
          pending.delete(id)
          continue
        }
        p.tries++; p.lostSince = undefined; p.changed = now
        if (!(await subscribe(id, p.item))) pending.delete(id)
        continue
      }
      p.lostSince = undefined
      const info = client.workshop.downloadInfo(p.item)
      const current = Number(info?.current ?? 0), total = Number(info?.total ?? 0)
      const key = `${state}:${current}`
      if (key !== p.last) { p.last = key; p.changed = now }
      post({ type: 'progress', id, status: 'downloading', current, total })
      if (now - p.changed > STALL_MS) {
        results.set(id, { id, status: 'downloading', error: 'Still downloading – Steam finishes it in the background.' })
        pending.delete(id)
      }
    }
  }
  return ids.map((id) => results.get(id)!).filter(Boolean)
}

process.parentPort.once('message', async (e) => {
  const ids = ((e.data?.ids ?? []) as unknown[]).filter((x): x is string => typeof x === 'string' && /^\d{6,12}$/.test(x))
  try {
    post({ type: 'done', results: await run(ids) })
  } catch (err) {
    // typically: Steam is not running, or this account does not own the game
    post({ type: 'error', message: (err as Error).message })
  }
  process.exit(0)
})
