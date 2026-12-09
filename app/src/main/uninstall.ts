import { readFile, rename, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { dialog } from 'electron'
import { listMadeFiles, removeMadeFiles, type MadeItem } from './cleanup'
import { removePlaysets } from './launcher'
import type { InstallInfo, Scan } from '@shared/api'

/**
 * `--uninstall`: the questions of a clean uninstall (2026-11-22). Started by the Windows uninstaller (installer.nsh,
 * before it removes anything) and by the portable app's uninstall exe – no window, one Windows dialog per kind of thing
 * the app made: the launcher playsets it made, its merge patches and merged mods, the mods it downloaded from LoversLab,
 * its own data. All questions first (Cancel stops the uninstall with nothing removed), then the removal.
 * Exit code: 0 = done, keep the data folder; 1 = done, the caller removes the data folder (the app holds its files while
 * it runs); 2 = cancelled. `--uninstall-dry` prints the questions, answers "Keep" and removes nothing (for checks).
 */
export const EXIT = { keepData: 0, removeData: 1, cancelled: 2 } as const
const TITLE = 'Uninstall Stellaris Lewd Playset Builder'

export async function runUninstall(o: { scan: () => Promise<Scan>; installs: () => Promise<Record<string, InstallInfo>>; installsFile: string; userData: string; dry: boolean }): Promise<number> {
  let s: Scan | undefined
  try { s = await o.scan() } catch { /* no game found: only the app's own data can be asked about */ }
  const installs = await o.installs().catch(() => ({} as Record<string, InstallInfo>))
  const userDir = s?.game.userDir
  const items: MadeItem[] = []
  if (userDir) for (const p of s!.playsets.filter((x) => x.made)) items.push({ id: `playset:${p.id}`, kind: 'launcher-playset', name: p.name, path: join(userDir, 'launcher-v2.sqlite'), detail: `${p.mods.length} mods` })
  items.push(...(await listMadeFiles(userDir ? join(userDir, 'mod') : join(o.userData, '__none__'), installs, o.userData)))
  const of = (...kinds: MadeItem['kind'][]) => items.filter((i) => kinds.includes(i.kind))
  const list = (xs: MadeItem[], max = 14) => xs.slice(0, max).map((i) => `• ${i.name}${i.bytes !== undefined && i.kind !== 'app-data' ? ` (${size(i.bytes)})` : ''}`).join('\n') + (xs.length > max ? `\n… and ${xs.length - max} more` : '')

  const ask = async (message: string, detail: string, remove = 'Remove'): Promise<boolean | 'cancel'> => {
    if (o.dry) { console.log(`\n? ${message}\n${detail}\n[${remove} / Keep / Cancel uninstall] → Keep`); return false }
    const r = await dialog.showMessageBox({ type: 'question', title: TITLE, message, detail, buttons: [remove, 'Keep', 'Cancel uninstall'], defaultId: 1, cancelId: 2, noLink: true })
    return r.response === 2 ? 'cancel' : r.response === 0
  }
  const chosen: MadeItem[] = []
  const questions: [MadeItem[], string, string, string?][] = [
    [of('launcher-playset'), 'Remove the launcher playsets the app made?', 'Only playsets the app created – your own playsets are not touched.'],
    [of('merge-patch', 'merged-mod'), 'Remove the merge patches and merged mods the app made?', 'Folders in your Stellaris mod folder. A merged mod is mostly links to your mods\' own files – only what it copied takes space.'],
    [of('ll-mod'), `Remove the ${of('ll-mod').length} mods the app downloaded from LoversLab?`, 'Keep them if you still play with them – other playsets of yours may use them.', 'Remove all'],
    [of('app-data'), 'Remove the app\'s own data?', `${of('app-data')[0]?.detail ?? ''} (${size(of('app-data')[0]?.bytes ?? 0)}).\n\nNot removed by the uninstaller: your own mods and playsets, and Workshop subscriptions – unsubscribe those on the Workshop or in Steam if you want them gone.`]
  ]
  for (const [xs, message, note, remove] of questions) {
    if (!xs.length) continue
    const a = await ask(message, xs[0].kind === 'app-data' ? note : `${list(xs)}\n\n${note}`, remove)
    if (a === 'cancel') return EXIT.cancelled
    if (a) chosen.push(...xs)
  }
  if (o.dry) return EXIT.keepData

  const failed: string[] = []
  const sets = chosen.filter((i) => i.kind === 'launcher-playset')
  while (sets.length && userDir) {
    try {
      await removePlaysets(join(userDir, 'launcher-v2.sqlite'), join(o.userData, 'launcher-backups'), sets.map((i) => i.id.slice('playset:'.length)))
      break
    } catch (e) {
      const r = await dialog.showMessageBox({ type: 'warning', title: TITLE, message: 'The launcher playsets could not be removed.', detail: (e as Error).message, buttons: ['Try again', 'Skip them'], defaultId: 0, cancelId: 1, noLink: true })
      if (r.response === 1) { failed.push(...sets.map((i) => `launcher playset "${i.name}": skipped`)); break }
    }
  }
  if (userDir) {
    const r = await removeMadeFiles(join(userDir, 'mod'), installs, chosen.filter((i) => i.kind !== 'launcher-playset' && i.kind !== 'app-data'))
    failed.push(...r.failed.map((f) => `${f.name}: ${f.error}`))
    const keepData = !chosen.some((i) => i.kind === 'app-data')
    const gone = chosen.filter((i) => i.kind === 'll-mod' && r.removed.includes(i.name))
    if (keepData && gone.length) {
      // the app's list of what it installed no longer names what is gone
      try {
        const current = JSON.parse(await readFile(o.installsFile, 'utf8')) as Record<string, InstallInfo>
        for (const i of gone) delete current[`local:${basename(i.path).toLowerCase()}`]
        await writeFile(`${o.installsFile}.writing`, JSON.stringify(current, null, 1))
        await rename(`${o.installsFile}.writing`, o.installsFile)
      } catch { /* no list: nothing to update */ }
    }
  }
  if (failed.length) await dialog.showMessageBox({ type: 'warning', title: TITLE, message: 'Not everything could be removed.', detail: failed.join('\n'), buttons: ['OK'], noLink: true })
  return chosen.some((i) => i.kind === 'app-data') ? EXIT.removeData : EXIT.keepData
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
