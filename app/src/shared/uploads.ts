import type { Mod } from '@catalog/schema'

/**
 * New uploads the catalog has not checked yet (catalog/uploads.json, written every day by catalog/check-uploads.mjs in the
 * public repository – the LoversLab listing's and the Workshop's update dates, no files). Fetched with the catalog
 * (main/catalog.ts) and shown on the mod: the catalog's verdict, what it adds and its tests are about the copy it checked.
 */
export interface Upload { site: 'loverslab' | 'workshop'; date: string }
export interface Uploads { checked: string; uploads: Record<string, Upload> }

/** The file as published, or undefined when it is not one (a wrong date or site is left out, not the whole file). */
export function parseUploads(d: unknown): Uploads | undefined {
  if (!d || typeof d !== 'object') return undefined
  const x = d as { checked?: unknown; uploads?: unknown }
  if (typeof x.checked !== 'string' || !x.uploads || typeof x.uploads !== 'object' || Array.isArray(x.uploads)) return undefined
  const uploads: Record<string, Upload> = {}
  for (const [id, u] of Object.entries(x.uploads as Record<string, unknown>)) {
    const v = u as { site?: unknown; date?: unknown } | null
    if (!v || (v.site !== 'loverslab' && v.site !== 'workshop') || typeof v.date !== 'string' || isNaN(Date.parse(v.date))) continue
    uploads[id] = { site: v.site, date: v.date }
  }
  return { checked: x.checked, uploads }
}

/**
 * The upload of `mod` that came after the catalog's check of it, if any. The app's catalog can be newer than the file
 * (published after the day's check), so the dates are compared here again: `checked` is the curator's last look at the
 * copy (an ISO time; a bare day in older records – then an upload later that day counts, the safe side), `updated` only
 * where there is none. Compared as ISO strings.
 */
export function newUpload(mod: Mod, uploads: Uploads | undefined): Upload | undefined {
  const u = uploads?.uploads[mod.id]
  if (!u) return undefined
  // `updated` is the day of the copy's own upload: it counts to that day's end
  return u.date > (mod.checked ?? (mod.updated ? `${mod.updated}T23:59:59Z` : '')) ? u : undefined
}

/** "New upload on LoversLab on 2026-12-14 – not checked by the catalog yet". */
export function uploadText(u: Upload): string {
  return `${u.site === 'workshop' ? 'Updated on the Workshop' : 'New upload on LoversLab'} on ${u.date.slice(0, 10)} – not checked by the catalog yet`
}
