/** Which file of a LoversLab page is the one the catalog means – also after the page changed since the catalog was made. */
export interface PageFile { name: string; size?: string; url: string }

/** A file name without its archive ending, lower case, letters and digits only. */
export const fileKey = (x: string) => x.toLowerCase().replace(/\.(zip|rar|7z)(\.\d{3})?$/, '').replace(/[^a-z0-9]+/g, '')
/**
 * What a file is, whatever its version: the name without archive ending, brackets ("(4.5+)", "[4.4]") and version
 * numbers ("0.8.0.2", "v113", "1.2b"). "Lustful Void 0.8.0.2 (4.5+).zip" and "Lustful Void 0.7.7 (3.12+).7z" are the
 * same file in two versions; "Lustful Void Lewd Advisor.zip" is another one.
 */
export const fileGroup = (x: string) => x.toLowerCase().replace(/\.(zip|rar|7z)(\.\d{3})?$/, '').replace(/[([{][^)\]}]*[)\]}]/g, ' ')
  .replace(/(^|[^a-z0-9])v?\d+(\.\d+)*[a-z]?(?=$|[^a-z0-9])/g, ' ').replace(/[^a-z0-9]+/g, '')

/**
 * The page's file for the name the catalog has. `exact`: it is that very file. When the name is gone (a new upload):
 * the only file on the page that is the same file in another version; with several such files (old versions kept on
 * the page) the player chooses – an older version is never taken silently.
 */
export function pickFile(files: PageFile[], wanted: string, size?: string): { file?: PageFile; exact: boolean; choose?: PageFile[] } {
  // several files with the very same name (an older upload kept on the page): the one with the catalog's size and date
  const same = files.filter((f) => f.name === wanted)
  const tidy = (x?: string) => x?.replace(/\s+/g, ' ').trim()
  const hit = (same.length > 1 ? same.find((f) => tidy(f.size) === tidy(size)) : undefined) ?? same[0] ?? files.find((f) => fileKey(f.name) === fileKey(wanted))
  if (hit) return { file: hit, exact: true }
  const group = fileGroup(wanted)
  const versions = group ? files.filter((f) => fileGroup(f.name) === group) : []
  if (versions.length === 1) return { file: versions[0], exact: false }
  if (versions.length > 1) return { exact: false, choose: versions }
  return { exact: false }
}

/**
 * A variant or extras chosen when the catalog listed other files, brought to the files the catalog lists now: a chosen
 * "VF Non-Replacer 3.5.0.zip" is "VF Non-Replacer 3.6.0.zip" after a new upload (the same file in another version).
 * Until 0.5.2 the old name stayed, and the app called the installed current file older than the gone one. A choice
 * that matches no file any more, or the main file, is left out (the catalog's main file is the default).
 */
export function currentChoice(download: { file: string; alternatives?: { file: string }[]; extras?: { file: string }[] } | undefined, choice: { file?: string; extras?: string[] }): { file?: string; extras?: string[] } {
  if (!download) return choice
  const match = (name: string, among: string[]) => {
    const exact = among.find((f) => fileKey(f) === fileKey(name))
    if (exact) return exact
    const group = fileGroup(name)
    const same = group ? among.filter((f) => fileGroup(f) === group) : []
    return same.length === 1 ? same[0] : undefined
  }
  const file = choice.file ? match(choice.file, [download.file, ...(download.alternatives ?? []).map((a) => a.file)]) : undefined
  const extras = [...new Set((choice.extras ?? []).map((x) => match(x, (download.extras ?? []).map((e) => e.file))).filter((x): x is string => !!x))]
  return { ...(file && file !== download.file ? { file } : {}), ...(extras.length ? { extras } : {}) }
}
