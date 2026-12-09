import type { Catalog, Mod } from '@catalog/schema'
import type { InstalledMod } from './api'

/** A folder or mod name without its version ("Vanilla Framework 3.6.0", "Family Oriented (1.1)", "Mod_v2.5" → the
 *  name alone), so a copy whose name carries another version than the catalog's still finds its entry. Empty when
 *  nothing but a version is left. */
export function versionless(s: string): string {
  return s.toLowerCase()
    .replace(/[([{]\s*v?\d+(?:[._]\d+)+[a-z]?\+?\s*[)\]}]/g, ' ')
    .replace(/(^|[\s_-])v?\d+(?:[._]\d+)+[a-z]?\+?(?=$|[\s_-])/g, ' ')
    .replace(/[\s_-]+/g, ' ')
    .trim()
}

/** The catalog entry an installed mod is: Workshop items by id, local copies by folder or descriptor name, then by
 *  the same names without their version (only where that leaves exactly one entry). */
export function catalogIndex(catalog: Catalog, installs: Record<string, string> = {}): (m: InstalledMod) => Mod | undefined {
  const byId = new Map(catalog.mods.map((m) => [m.id, m]))
  const byFolder = new Map<string, Mod>()
  const byName = new Map<string, Mod>()
  const loose = new Map<string, Mod | null>() // null: more than one entry
  const addLoose = (key: string, m: Mod) => {
    const k = versionless(key)
    if (k.length < 3) return
    const had = loose.get(k)
    loose.set(k, had === undefined || had === m ? m : null)
  }
  for (const m of catalog.mods) {
    for (const f of [...(m.match?.folders ?? []), ...(m.match?.parts ?? [])]) { byFolder.set(f.toLowerCase(), m); addLoose(f, m) }
    for (const n of m.match?.names ?? []) { byName.set(n.toLowerCase(), m); addLoose(n, m) }
  }
  const byLoose = (s: string) => loose.get(versionless(s)) ?? undefined
  return (inst) => {
    // installed by the app from LoversLab: the app knows which entry it is, whatever the folder is called
    if (installs[inst.id]) return byId.get(installs[inst.id])
    if (inst.source === 'workshop') return byId.get(inst.id)
    const folder = inst.id.replace(/^local:/, '')
    return byId.get(inst.id) ?? byFolder.get(folder) ?? byName.get(inst.name.toLowerCase())
      ?? (inst.remoteId ? byId.get(`ws:${inst.remoteId}`) : undefined)
      ?? byLoose(folder) ?? byLoose(inst.name)
  }
}

/** The copies of one entry that the player installed themselves (not through the app) and that go into the playset.
 *  An entry made of several mods (`match.parts`: Vanilla Framework Continued and its required VF Portraits, a pack of
 *  loading screens) gets one copy per part – the start playset's copy of that part first. Otherwise one copy: the one
 *  of the version the catalog names (an own mod rebuilt for this game), else the start playset's copies, else the
 *  first. `startPos`: position of each mod in the playset the player started from. */
export function ownCopies(entry: Mod | undefined, own: InstalledMod[], startPos: Map<string, number>): InstalledMod[] {
  const byStart = (a: InstalledMod, b: InstalledMod) => (startPos.get(a.id) ?? 1e9) - (startPos.get(b.id) ?? 1e9)
  const parts = entry?.match?.parts ?? []
  if (parts.length) {
    const folder = (m: InstalledMod) => m.id.replace(/^local:/, '')
    const partOf = (m: InstalledMod) => parts.find((p) => p === folder(m)) ?? parts.find((p) => versionless(p) === versionless(folder(m)))
    const picked = parts.map((p) => own.filter((m) => partOf(m) === p).sort(byStart)[0]).filter((m): m is InstalledMod => !!m)
    if (picked.length) return picked
  }
  const latest = entry?.latestVersion
  const fresh = latest ? own.filter((m) => m.version === latest) : []
  const start = own.filter((m) => startPos.has(m.id)).sort(byStart)
  return fresh.length ? fresh.slice(0, 1) : start.length ? start : own.slice(0, 1)
}

/** The copies of one entry in the order they load: files the page marks as required first (an app install's role
 *  "required", or a hand-installed part named in `match.before` – "VF Portraits above Vanilla Framework", a player's
 *  report 2026-12-09), then the main mod, then extras. Otherwise the order stays as given. */
export function loadSorted(entry: Mod | undefined, copies: InstalledMod[], role: (m: InstalledMod) => string | undefined): InstalledMod[] {
  const before = new Set(entry?.match?.before ?? [])
  const rank = (m: InstalledMod) => {
    const r = role(m)
    if (r === 'required' || (!r && (before.has(m.id.replace(/^local:/, '')) || [...before].some((b) => versionless(b) === versionless(m.id.replace(/^local:/, '')))))) return 0
    return r === 'extra' ? 2 : 1
  }
  return copies.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m)
}
