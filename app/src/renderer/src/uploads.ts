import { useEffect, useState } from 'react'
import type { Mod } from '@catalog/schema'
import { newUpload, type Upload, type Uploads } from '@shared/uploads'

// catalog/uploads.json (shared/uploads.ts), read once for all tiles and again when the main process says it changed
let current: Uploads | undefined
let started = false
const listeners = new Set<() => void>()
function start() {
  if (started || !window.api.getUploads) return
  started = true
  const load = () => { void window.api.getUploads!().then((u) => { current = u; listeners.forEach((l) => l()) }, () => undefined) }
  load()
  window.api.onAnnouncements(load)
}

/** The upload of this mod the catalog has not checked yet, if any. */
export function useNewUpload(mod: Mod): Upload | undefined {
  const [, redraw] = useState(0)
  useEffect(() => {
    start()
    const l = () => redraw((n) => n + 1)
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [])
  return newUpload(mod, current)
}
