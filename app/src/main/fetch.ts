import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isArchiveFile, unpackMods } from './install'
import { llDownload, llFiles, type LlFile } from './loverslab'

/** The curator's download plan (curator/fetch-plan.ts). */
interface Plan { pages: { fileId: number; files: { name: string; size?: string }[]; entries: { id: string; file: string; folder?: string }[] }[] }
interface FetchedFile { name: string; archive?: string; extracted?: string; warnings?: string[]; folders?: { dir: string; name?: string; version?: string; supported?: string }[]; error?: string }
type Result = Record<number, { entries: Plan['pages'][number]['entries']; files: FetchedFile[]; error?: string }>

const norm = (x: string) => x.toLowerCase().replace(/\.(zip|rar|7z)$/, '').replace(/[^a-z0-9]+/g, '')
const tidy = (x?: string) => x?.replace(/\s+/g, ' ').trim()
// Windows drops trailing spaces and dots of folder names ("Lustful Void .7z")
// (and tar.exe cannot write below a folder whose name has characters outside the system code page: "file" instead)
const safe = (x: string) => (/[^ -~]/.test(x) ? 'file' : x.replace(/[<>:"/\\|?*]/g, '_').replace(/[ .]+$/, ''))

/** The page's file for a planned name: the very name (several with it: the one with the planned size), else by normalised name. */
function pick(files: LlFile[], name: string, size?: string): LlFile | undefined {
  const same = files.filter((f) => f.name === name)
  return (same.length > 1 ? same.find((f) => tidy(f.size) === tidy(size)) : undefined) ?? same[0] ?? files.find((f) => norm(f.name) === norm(name))
}

/**
 * Downloads and unpacks the planned LoversLab files with the app's LoversLab session (for the curator's analysis; nothing
 * in them is run): archives to `<out>/archives/LL-<id>/`, unpacked to `<out>/extracted/LL-<id>__<file>/`, the found mod
 * folders with their descriptors in `<out>/result.json`. Pages already done are skipped on a rerun.
 */
export async function fetchPlan(planFile: string, out: string, log: (s: string) => void): Promise<void> {
  const plan: Plan = JSON.parse(await readFile(planFile, 'utf8'))
  const resultFile = join(out, 'result.json')
  const result: Result = existsSync(resultFile) ? JSON.parse(await readFile(resultFile, 'utf8')) : {}
  const save = () => writeFile(resultFile, JSON.stringify(result, null, 1))
  let n = 0
  for (const page of plan.pages) {
    n++
    const prev = result[page.fileId]
    // done: every file unpacked with a mod folder; a rerun unpacks the others again (from the archive already downloaded)
    if (prev && !prev.error && prev.files.every((f) => !f.error && f.folders?.length)) continue
    const had = new Map((prev?.files ?? []).filter((f) => f.archive && existsSync(f.archive)).map((f) => [f.name, f.archive!]))
    try {
      const { needsLogin, files } = await llFiles(page.fileId)
      if (needsLogin) throw new Error('not logged in to LoversLab')
      const done: FetchedFile[] = []
      const skip = new Set<string>()
      for (const want of page.files) {
        if (skip.has(want.name)) continue
        const file = pick(files, want.name, want.size)
        if (!file) { done.push({ name: want.name, error: `not on the page (${files.map((f) => f.name).join(', ')})` }); continue }
        try {
          const dir = join(out, 'archives', `LL-${page.fileId}`)
          log(`[${n}/${plan.pages.length}] ${page.fileId} ${file.name}`)
          let archive = had.get(file.name) ?? await llDownload(file.url, dir, () => {})
          // split archive: download the other parts and join them in order
          const stem = file.name.replace(/\.\d{3}$/, '')
          const parts = files.filter((f) => f.name.startsWith(stem + '.') && /\.\d{3}$/.test(f.name) && f.name !== file.name).sort((a, b) => a.name.localeCompare(b.name))
          if (/\.\d{3}$/.test(file.name)) parts.forEach((p) => skip.add(p.name))
          if (!had.has(file.name) && /\.\d{3}$/.test(file.name)) {
            const paths = [archive]
            for (const p of parts) paths.push(await llDownload(p.url, dir, () => {}))
            archive = join(dir, safe(stem))
            await writeFile(archive, Buffer.concat(await Promise.all(paths.map((x) => readFile(x)))))
          }
          const extracted = join(out, 'extracted', `LL-${page.fileId}__${safe(basename(archive).replace(/\.(zip|rar|7z)$/i, ''))}`)
          await rm(extracted, { recursive: true, force: true })
          await mkdir(extracted, { recursive: true })
          if (await isArchiveFile(archive)) {
            const { found, warnings } = await unpackMods(archive, extracted)
            done.push({ name: file.name, archive, extracted, ...(warnings.length ? { warnings } : {}),
              folders: found.map((f) => ({ dir: f.dir, name: f.descriptor.name, version: f.descriptor.version, supported: f.descriptor.supportedVersion })) })
          } else done.push({ name: file.name, archive, error: 'not an archive' })
        } catch (e) { done.push({ name: want.name, error: (e as Error).message }) }
      }
      result[page.fileId] = { entries: page.entries, files: done }
    } catch (e) {
      result[page.fileId] = { entries: page.entries, files: [], error: (e as Error).message }
      if (/not logged in/.test((e as Error).message)) { await save(); throw e }
    }
    await save()
    await new Promise((r) => setTimeout(r, 500))
  }
  const all = Object.values(result)
  log(`${all.length} pages; ${all.flatMap((p) => p.files).filter((f) => f.folders?.length).length} files unpacked with mod folders; ${all.filter((p) => p.error || p.files.some((f) => f.error)).length} pages with errors`)
}
