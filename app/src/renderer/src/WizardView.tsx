import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Catalog, Mod, TagGroup } from '@catalog/schema'
import { applyMoves, freezeMoves, movedKeys, moveTarget, type Moves } from '@shared/moves'
import { uploadText } from '@shared/uploads'
import { useNewUpload } from './uploads'
import { blocked, currentId, fallbackLook, forWhat, type IssueAction, isLvAddon, isOwn, lvRelation, orderWarnings, referenceCounts, resolvePlayset, shipClassList, shipClassName, STEPS, stepOptions, type References, type ResolvedPlayset } from '@shared/wizard'
import { PATCH_FORMAT, SUPPORT_URL, type InstalledMod, type MergeDecision, type MergedModAsk, type MergedModCheck, type MergePlan, type MergeWriteResult, type Scan, type WritePlaysetResult } from '@shared/api'
import { catalogIndex, loadSorted, ownCopies } from '@shared/match'
import { currentChoice } from '@shared/llfile'
import { gameAhead } from '@core/version'
import { ModName, SourceLinks, VERDICT, VerdictBadge } from './labels'
import { defaultSource, hadMods, InstalledStep, installedRows, type Had } from './InstalledStep'
import { OtherApps } from './OtherApps'
import { SupportCreators } from './Creators'
import { StartPage } from './StartPage'
import type { Section } from './App'

// Per-viewer memory of the picks (a convenience: the app works without it)
const load = (k: string): string[] => { try { return JSON.parse(localStorage.getItem(k) ?? '[]') } catch { return [] } }
const save = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* not available */ } }

/**
 * The player's view: building a playset in four steps – Start · Choose mods (one page per kind of mod) · Check ·
 * Install & play –, with the menu at the bottom like a game's (new look 2026-12-11, mocks/m1–m4). The Library and the
 * Settings (`other`) are shown in this frame too, so the menu and the playset's state stay where they are.
 */
export function WizardView({ catalog, scan, initial, onRescan, section, setSection, other, appVersion }: { catalog: Catalog; scan?: Scan; initial?: { step?: string; picks?: string[] }; onRescan?: () => Promise<void>; section: Section; setSection: (s: Section) => void; other?: React.ReactNode; appVersion?: string }) {
  const options = useMemo(() => stepOptions(catalog), [catalog])
  const refs = useMemo(() => referenceCounts(catalog), [catalog])
  const allNames = useMemo(() => new Map(catalog.mods.map((m) => [m.id, m.name])), [catalog])
  const catNames = useMemo(() => new Map(catalog.categories.map((c) => [c.id, c.name])), [catalog])
  const steps = STEPS.filter((s) => options.get(s.id)!.length)
  // the page is kept by its key: Start · the kinds of mods · Check · Install & play
  const pages = ['start', ...steps.map((s) => s.id), 'check', 'install']
  const [pageKey, setPageKeyState] = useState<string>(() => {
    const s = initial?.step === 'mine' ? 'start' : initial?.step === 'review' ? 'check' : initial?.step
    return s && (s === 'check' || s === 'install' || s === 'start' || steps.some((x) => x.id === s)) ? s : 'start'
  })
  // the last page worked on (Start's "Continue" goes back there)
  const setPageKey = (k: string) => { setPageKeyState(k); setSection('build'); if (k !== 'start') { try { localStorage.setItem('wizard.page', k) } catch { /* not kept */ } } }
  const lastPage = (() => { try { const k = localStorage.getItem('wizard.page'); return k && pages.includes(k) ? k : undefined } catch { return undefined } })()
  const stepIndex = pages.indexOf(pageKey) < 0 ? 0 : pages.indexOf(pageKey)
  const page: 'start' | 'step' | 'check' | 'install' = pageKey === 'start' ? 'start' : pageKey === 'check' ? 'check' : pageKey === 'install' ? 'install' : 'step'
  // 'none' (the default): built from scratch – the app's main use; a launcher playset id or '' (all installed mods): start from those
  const [source, setSource] = useState<string>(() => { try { return localStorage.getItem('wizard.source') ?? 'none' } catch { return 'none' } })
  useEffect(() => { try { localStorage.setItem('wizard.source', source) } catch { /* not available */ } }, [source])
  // Start shows the two ways to begin; "From a playset you have" opens the list of its mods
  const [startView, setStartView] = useState<'home' | 'playset'>(() => (initial?.step === 'mine' ? 'playset' : 'home'))
  const had = useMemo(() => (scan && source !== 'none' ? hadMods(installedRows(catalog, scan, source)) : new Map<string, Had>()), [catalog, scan, source])
  // only a launcher playset has an order worth keeping ("all installed mods" are in no order)
  const startPlayset = scan?.playsets.find((p) => p.id === source && source !== 'none')
  const [picked, setPicked] = useState<string[]>(() => initial?.picks ?? load('wizard.picked'))
  // accepted suggestions as the catalog's current entries: one accepted under an id a later catalog replaced (MLD 4.5.x → MLD
  // 1.4) was in the playset as its successor but could be unticked nowhere (review 2026-12-09)
  const [patches, setPatches] = useState<string[]>(() => { const byId = new Map(catalog.mods.map((m) => [m.id, m])); return [...new Set(load('wizard.patches').map((id) => currentId(byId, id)))] })
  const [kept, setKept] = useState<string[]>(() => load('wizard.kept'))
  const [mine, setMine] = useState<string[]>(() => load('wizard.recommends'))
  // LoversLab pages with several files: the chosen variant (file name) and extras per mod
  // (saved choices follow the catalog's files: a variant chosen before a new upload is the same variant in its new version)
  const [choices, setChoices] = useState<Record<string, FileChoice>>(() => {
    let saved: Record<string, FileChoice> = {}
    try { saved = JSON.parse(localStorage.getItem('wizard.files') ?? '{}') } catch { /* not available */ }
    const byId = new Map(catalog.mods.map((m) => [m.id, m]))
    return Object.fromEntries(Object.entries(saved).map(([id, c]) => [id, byId.has(id) ? currentChoice(byId.get(id)!.download, c) : c]))
  })
  useEffect(() => { try { localStorage.setItem('wizard.files', JSON.stringify(choices)) } catch { /* not available */ } }, [choices])
  const setChoice = (id: string, c: FileChoice) => setChoices((x) => ({ ...x, [id]: c }))
  useEffect(() => save('wizard.picked', picked), [picked])
  useEffect(() => save('wizard.patches', patches), [patches])
  useEffect(() => save('wizard.kept', kept), [kept])
  useEffect(() => save('wizard.recommends', mine), [mine])
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const togglePatch = (id: string) => setPatches((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const recommend = (id: string) => setMine((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  // the order the app recommends (its rules), and the order as the player has it: mods they moved by hand stay where they
  // put them (`moved`: id → the id it sits directly above, null = at the bottom; as in the WH3 app, 2026-12-11)
  const recommended = useMemo(() => resolvePlayset(catalog, picked, patches, had.size && startPlayset ? new Map([...had].map(([id, h]) => [id, h.pos])) : undefined, scan?.game.version?.raw), [catalog, picked, patches, had, startPlayset, scan?.game.version?.raw])
  const [moved, setMovedState] = useState<Moves>(() => { try { return JSON.parse(localStorage.getItem('wizard.moved') ?? '{}') ?? {} } catch { return {} } })
  const setMoved = (m: Moves) => { setMovedState(m); try { localStorage.setItem('wizard.moved', JSON.stringify(m)) } catch { /* not kept */ } }
  const recEntries = useMemo(() => recommended.entries.map((e) => ({ ...e, key: e.mod.id })), [recommended])
  const ordered = useMemo(() => applyMoves(recEntries, moved), [recEntries, moved])
  const movedNow = useMemo(() => movedKeys(ordered.map((e) => e.key), recEntries.map((e) => e.key), moved), [ordered, recEntries, moved])
  // everything after this sees the player's order, with a warning for each rule a move breaks
  const resolved = useMemo<ResolvedPlayset>(() => ({ ...recommended, entries: ordered, issues: [...recommended.issues, ...orderWarnings(ordered.map((e) => e.mod), movedNow)] }), [recommended, ordered, movedNow])
  // After each change every moved mod keeps the place it has on screen, and a mod that stands where the app would put it
  // anyway is no move to remember (the WH3 app's settleMoves)
  const settle = (list: string[], keys: string[]) => {
    const m = freezeMoves(list, keys)
    const still = movedKeys(applyMoves(recEntries, m).map((e) => e.key), recEntries.map((e) => e.key), m)
    return Object.fromEntries(Object.entries(m).filter(([k]) => still.includes(k)))
  }
  const order = {
    moved: movedNow,
    /** puts `id` at position `to` of the current order (indexes before the move) */
    moveTo: (id: string, to: number) => {
      const keys = ordered.map((e) => e.key)
      const target = moveTarget(keys, id, to)
      const list = keys.filter((k) => k !== id)
      list.splice(target === null ? list.length : list.indexOf(target), 0, id)
      setMoved(settle(list, [...new Set([...movedNow, id])]))
    },
    /** back to its place in the recommended order, every other moved mod where it stands now */
    putBack: (id: string) => {
      const others = movedNow.filter((k) => k !== id)
      const list = applyMoves(recEntries, freezeMoves(ordered.map((e) => e.key).filter((k) => k !== id), others)).map((e) => e.key)
      setMoved(settle(list, others))
    },
    reset: () => setMoved({}),
    recommendedAt: (id: string) => recEntries.findIndex((e) => e.key === id) + 1
  }
  // a mod taken in from the suggestions (a recommendation the player accepted) is in the playset like a pick: its card is
  // ticked, and unticking it takes it out – before, the card looked unticked and a click only added a pick, so the mod and
  // what it pulls in came back (a player, 2026-12-09: "the loader keeps putting Family Oriented and MLD back in")
  const acceptedIn = useMemo(() => patches.filter((id) => resolved.entries.some((e) => e.mod.id === id)), [patches, resolved])
  // empty playset: no picks, no accepted suggestions, no kept mods; back to Start. The merge patch's record stays: its
  // folder stays, and the same playset built again finds it
  const startOver = () => { setPicked([]); setPatches([]); setKept([]); setMoved({}); setStartView('home'); setPageKey('start'); try { localStorage.removeItem('wizard.page') } catch { /* not kept */ } }
  const stepToggle = (id: string) => {
    // ticked (a pick, an accepted suggestion or both): one click takes it out entirely
    if (picked.includes(id) || acceptedIn.includes(id)) { setPatches((p) => p.filter((x) => x !== id)); setPicked((p) => p.filter((x) => x !== id)) } else toggle(id)
  }
  // mods the catalog does not know, kept by the player: in the order of the start playset (else as scanned)
  const keptMods = useMemo(() => {
    const pos = new Map((startPlayset?.mods ?? []).map((e, i) => [e.id, i]))
    return (scan?.mods ?? []).filter((m) => kept.includes(m.id) && !m.made).sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9))
  }, [scan, kept, startPlayset])
  const step = page === 'step' ? steps.find((s) => s.id === pageKey) : undefined
  // the merge patch written last: for which mods and when – kept, so a restart does not leave a written patch out
  const [patch, setPatchState] = useState<{ id: string; made: string; at?: number; name?: string; v?: number } | undefined>(() => { try { return JSON.parse(localStorage.getItem('wizard.mergePatch') ?? 'null') ?? undefined } catch { return undefined } })
  const setPatch = (p?: { id: string; made: string; at?: number; name?: string; v?: number }) => { setPatchState(p); try { if (p) localStorage.setItem('wizard.mergePatch', JSON.stringify(p)); else localStorage.removeItem('wizard.mergePatch') } catch { /* not kept */ } }
  const inst = useInstalls(catalog, scan, resolved, keptMods, startPlayset, choices, patch)
  const [dismissed, setDismissedState] = useState<string[]>(() => load('wizard.dismissedNotes'))
  const setDismissed = (d: string[]) => { setDismissedState(d); save('wizard.dismissedNotes', d) }
  const openNotes = resolved.issues.filter((i) => i.tone !== 'info' && !(i.tone === 'warn' && dismissed.includes(i.text))).length
  const total = resolved.entries.length + keptMods.length
  const toGet = scan ? inst.missing + inst.olderN : 0
  const stepNo = page === 'start' ? 1 : page === 'step' ? 2 : page === 'check' ? 3 : 4
  // the playset in progress: more than Lustful Void and what it needs
  const inProgress = picked.length > 0 || acceptedIn.length > 0 || kept.length > 0
  // the playset's name (it names the launcher playset, and the merge patch and merged mod made first): kept here, so the
  // menu, Start and Install & play show the same one. Until the player types one: the name in the merged mod's or merge
  // patch's folder
  const [typedName, setTypedName] = useState(() => stored<string>('wizard.playsetName'))
  const playsetName = typedName ?? madeName(scan, stored<MergedState>('wizard.mergedMod')?.id) ?? madeName(scan, patch?.id) ?? `Playset Builder ${new Date().toISOString().slice(0, 10)}`
  const setPlaysetName = (n: string) => { setTypedName(n); store('wizard.playsetName', n) }
  const next = pages[Math.min(stepIndex + 1, pages.length - 1)]
  const primary = section !== 'build' ? { label: 'Back to your playset', go: () => setSection('build') }
    : page === 'start' ? { label: inProgress ? 'Continue ▸' : 'Choose mods ▸', go: () => setPageKey(inProgress ? lastPage ?? steps[0]?.id ?? 'check' : steps[0]?.id ?? 'check') }
      : page === 'step' ? { label: next === 'check' ? 'Check ▸' : `Next: ${steps.find((s) => s.id === next)?.title ?? ''} ▸`, go: () => setPageKey(next) }
        : page === 'check' ? { label: 'Install & play ▸', go: () => setPageKey('install') }
          : undefined
  // a new playset from scratch or from one the player has; a playset in progress is cleared first (with a question)
  const fresh = () => !inProgress || window.confirm('Start a new playset? Your picks, the suggestions you took and the kept mods the catalog does not know are cleared; installed mods, the merge patch and launcher playsets stay as they are.')
  const onScratch = () => { if (!fresh()) return; startOver(); setSource('none'); setPageKey(steps[0]?.id ?? 'check') }
  // a playset in progress that started from one of the player's playsets: back to its list, nothing is cleared (review
  // 2026-12-11 – the list was reachable only by clearing the playset); else a new start from the last chosen playset
  const onFromPlayset = () => {
    if (!scan) return
    if (inProgress && source !== 'none') { setStartView('playset'); return }
    if (!fresh()) return
    startOver(); setSource(source !== 'none' ? source : defaultSource(scan)); setStartView('playset')
  }
  const kinds = steps.map((s) => {
    const n = options.get(s.id)!.filter((m) => picked.includes(m.id) || acceptedIn.includes(m.id)).length
    return <button key={s.id} className={s.id === pageKey ? 'it on' : 'it'} onClick={() => setPageKey(s.id)}><span>{s.title}</span><span className="n">{n || ''}</span></button>
  })
  const catName = (m: Mod) => catNames.get(m.categories[0]) ?? m.categories[0] ?? ''

  const menuSteps: { key: string; no: number; title: string; cnt?: string }[] = [
    { key: 'start', no: 1, title: 'Start' },
    { key: lastPage && steps.some((s) => s.id === lastPage) ? lastPage : steps[0]?.id ?? 'check', no: 2, title: 'Choose mods' },
    { key: 'check', no: 3, title: 'Check', cnt: openNotes ? String(openNotes) : undefined },
    { key: 'install', no: 4, title: 'Install & play', cnt: toGet ? String(toGet) : undefined }
  ]
  const open = (url: string) => (e: React.MouseEvent) => { e.preventDefault(); void window.api.openExternal(url) }

  return (
    <>
      <div className="wiz-body">
        {section !== 'build' ? other
          : page === 'start'
            ? (startView === 'playset' && scan
              ? <div className="cols" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                  <div className="col-main start-list">
                    <button className="link small" onClick={() => setStartView('home')}>‹ Back to Start</button>
                    <InstalledStep catalog={catalog} scan={scan} picked={picked} setPicked={setPicked} kept={kept} setKept={setKept} playsetId={source} setPlaysetId={(id) => { setSource(id); if (id === 'none') setStartView('home') }} onDone={() => setPageKey(steps[0]?.id ?? 'check')} />
                  </div>
                </div>
              : <StartPage catalog={catalog} scan={scan} resolved={resolved} name={playsetName} toGet={toGet} notes={openNotes} patchStale={!!scan && !!patch && (!inst.patchId || (patch.v ?? 1) < PATCH_FORMAT)} appVersion={appVersion} inProgress={inProgress}
                  onContinue={() => setPageKey(lastPage ?? steps[0]?.id ?? 'check')} onCheck={() => setPageKey('check')} onScratch={onScratch} onFromPlayset={onFromPlayset} onStartOver={() => { if (window.confirm('Start over with an empty playset? Your picks, the suggestions you took and the kept mods the catalog does not know are cleared; installed mods, the merge patch and launcher playsets stay as they are.')) startOver() }} />)
            : page === 'check' || page === 'install'
              ? <Review mode={page} setKept={setKept} catalog={catalog} scan={scan} onRescan={onRescan} resolved={resolved} kept={keptMods} patches={patches} togglePatch={togglePatch} picked={picked} setPicked={setPicked} mine={mine} choices={choices} had={had} startPlayset={startPlayset} patch={patch} setPatch={setPatch}
                  inst={inst} dismissed={dismissed} setDismissed={setDismissed} goTo={setPageKey} reset={startOver} playsetName={playsetName} setPlaysetName={setPlaysetName} order={order} />
              : step && <StepPage allNames={allNames} key={step.id} title={step.title} question={step.question} help={step.help} mods={options.get(step.id)!} picked={[...picked, ...acceptedIn]} toggle={stepToggle} required={resolved}
                  groups={(step.groups ?? []).map((g) => catalog.tagGroups?.find((x) => x.id === g)).filter((g): g is TagGroup => !!g)} refs={refs}
                  mine={mine} recommend={recommend} choices={choices} setChoice={setChoice} had={had} kinds={kinds} catName={catName} />}
      </div>
      <nav className="menu" aria-label="Menu">
        {menuSteps.map((m) => (
          <button key={m.no} className={`m${section === 'build' && m.no === stepNo ? ' on' : ''}${m.no < stepNo ? ' done' : ''}`} onClick={() => setPageKey(m.key)} title={m.title}>
            <span className="no">{m.no < stepNo ? '✓' : m.no}</span><span className="lbl">{m.title}</span>{m.cnt && <span className="cnt">{m.cnt}</span>}
          </button>
        ))}
        <span className="sep" />
        <button className={`m${section === 'library' ? ' on' : ''}`} onClick={() => setSection('library')} title="Library: every mod, your installed mods, game changes, the game">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 19V5M9 19V5M14 19l-2-14M19 19l-3-14" /></svg><span className="lbl">Library</span>
        </button>
        <button className={`m${section === 'settings' ? ' on' : ''}`} onClick={() => setSection('settings')} title="Settings">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg><span className="lbl">Settings</span>
        </button>
        <div className="right">
          <a className="support" href={SUPPORT_URL} onClick={open(SUPPORT_URL)} title="Support the app on Ko-fi"><span className="heart">♥</span><span className="lbl">Support</span></a>
          <div className="cont">
            <small>{playsetName}</small>
            <b>{total} mods{toGet ? <span className="warn-text"> · {toGet} to get</span> : ''}</b>
          </div>
          {primary && <button className="btn primary" onClick={primary.go}>{primary.label}</button>}
        </div>
      </nav>
    </>
  )
}

/**
 * Which installed copies go into the playset per catalog entry, whether each mod of the playset is installed (or only in
 * an older copy), and the installed mods in load order – for the review's pages and the playset panel beside every page.
 * One entry can be several installed mods (a page with portraits, traits and loading screens as separate mods): what the
 * app installed wins – the newest install of the mod's file, the files it needs and the extras chosen now –, else exactly
 * the copies of the playset the player started from in its order, else the first copy found.
 */
function useInstalls(catalog: Catalog, scan: Scan | undefined, resolved: ResolvedPlayset, kept: InstalledMod[], startPlayset: Scan['playsets'][number] | undefined, choices: Record<string, FileChoice>, patch?: { id: string; made: string }) {
  const usedOf = useMemo(() => {
    const lookup = catalogIndex(catalog, scan?.installs)
    const info = scan?.installInfo ?? {}
    const all = new Map<string, InstalledMod[]>()
    for (const m of scan?.mods ?? []) { const e = lookup(m); if (e) all.set(e.id, [...(all.get(e.id) ?? []), m]) }
    const startPos = new Map((startPlayset?.mods ?? []).filter((e) => e.enabled && e.id).map((e, i) => [e.id!, i]))
    const byId = new Map(catalog.mods.map((m) => [m.id, m]))
    // per page file its newest install (every folder that install made)
    const newest = (list: InstalledMod[]) => {
      const last = new Map<string, string>()
      for (const m of list) { const i = info[m.id]; if (!last.has(i.file) || last.get(i.file)! < i.at) last.set(i.file, i.at) }
      return list.filter((m) => info[m.id].at === last.get(info[m.id].file))
    }
    const out = new Map<string, { copies: InstalledMod[]; byApp: boolean; appFile?: string }>()
    for (const [id, list] of all) {
      const app = list.filter((m) => info[m.id]), own = list.filter((m) => !info[m.id])
      const role = (m: InstalledMod) => info[m.id].role ?? 'main'
      const mains = app.filter((m) => role(m) === 'main')
      const lastMain = mains.map((m) => info[m.id].at).sort().pop()
      const main = mains.filter((m) => info[m.id].at === lastMain)
      const wantedExtras = new Set(choices[id]?.extras ?? [])
      const more = [...newest(app.filter((m) => role(m) === 'required')), ...newest(app.filter((m) => role(m) === 'extra' && wantedExtras.has(info[m.id].file)))]
      // installed by hand: one copy per part of a mod made of several, else the catalog's version, the start playset's, the first
      out.set(id, main.length ? { copies: [...main, ...more], byApp: true, appFile: info[main[0].id].file } : { copies: [...ownCopies(byId.get(id), own, startPos), ...more], byApp: false })
    }
    return out
  }, [catalog, scan, startPlayset, choices])
  const states = useMemo(() => resolved.entries.map((e) => { const u = usedOf.get(e.mod.id); return installState(e.mod, u?.copies[0], !!u?.byApp, u?.appFile, choices[e.mod.id]?.file ?? e.mod.download?.file) }), [resolved, usedOf, choices])
  // the installed mods in load order: per entry its installed copy and anything else the app installed for it (extras
  // from the same page), then the kept mods the catalog does not know
  // (within one entry: files the page marks as required load first – "VF Portraits above Vanilla Framework")
  const playsetIds = useMemo(() => [...new Set([...resolved.entries.flatMap((e) => loadSorted(e.mod, usedOf.get(e.mod.id)?.copies ?? [], (m) => scan?.installInfo?.[m.id]?.role).map((m) => m.id)), ...kept.map((k) => k.id)])], [resolved, usedOf, kept, scan])
  // the merge patch counts only for the mods it was made from: after an install, another pick or another variant it is
  // out of date (it would win with objects of the old copies) and is left out until it is written again
  const made = playsetIds.join('|')
  const patchId = patch && patch.made === made && scan?.mods.some((m) => m.id === patch.id) ? patch.id : undefined
  return {
    usedOf, states, playsetIds, made, patchId,
    // not there at all (left out of the launcher playset) / there in an older copy (used until the current one is installed)
    missing: states.filter((x) => !x.ok && !x.older).length,
    olderN: states.filter((x) => x.older).length
  }
}
type Installs = ReturnType<typeof useInstalls>

/** "Choose mods", one kind of mods (new look 2026-12-11, mocks/m2): the kinds and the filters on the left, the mods as
 * picture tiles in the middle, the selected one on the right. */
function StepPage({ title, question, help, mods, picked, toggle, required, groups, refs, mine, recommend, choices, setChoice, had, allNames, kinds, catName }: { allNames: Map<string, string>; title: string; question: string; help: string; mods: Mod[]; picked: string[]; toggle: (id: string) => void; required: ResolvedPlayset; groups: TagGroup[]; refs: ReturnType<typeof referenceCounts>; mine: string[]; recommend: (id: string) => void; choices: Record<string, FileChoice>; setChoice: (id: string, c: FileChoice) => void; had: Map<string, Had>; kinds: React.ReactNode; catName: (m: Mod) => string }) {
  const [onlyNew, setOnlyNew] = useState(false)
  // names of all mods (for "needed by …") and what is in the playset now (picks and what they need)
  const names = allNames
  const inPlayset = useMemo(() => new Set(required.entries.map((e) => e.mod.id)), [required])
  const [query, setQuery] = useState('')
  const [onlyConfirmed, setOnlyConfirmed] = useState(false)
  const [onlyRecommended, setOnlyRecommended] = useState(false)
  const [onlyMine, setOnlyMine] = useState(false)
  const [chips, setChips] = useState<string[]>([])
  const [sort, setSort] = useState<'default' | 'name' | 'updated'>('default')
  const toggleChip = (id: string) => setChips((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  const q = query.trim().toLowerCase()
  const base = mods.filter((m) => (!q || m.name.toLowerCase().includes(q) || m.creators.some((c) => c.name.toLowerCase().includes(q))) && (!onlyConfirmed || ['current', 'likely-ok'].includes(m.verdict?.kind ?? '')) && (!onlyRecommended || (m.recommendations?.count ?? 0) > 0) && (!onlyNew || !had.has(m.id)) && (!onlyMine || inPlayset.has(m.id)))
  // chips: any of the ticked tags within a group, all groups with ticked tags together
  const matches = (m: Mod, except?: string) => groups.every((g) => {
    if (g.id === except) return true
    const on = g.tags.filter((t) => chips.includes(t.id)).map((t) => t.id)
    return !on.length || on.some((t) => m.tags?.includes(t))
  })
  const filtered = base.filter((m) => matches(m))
  const shown = sort === 'name' ? [...filtered].sort((a, b) => a.name.localeCompare(b.name)) : sort === 'updated' ? [...filtered].sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '')) : filtered
  const requiredBy = new Map(required.entries.filter((e) => e.reason.kind === 'required').map((e) => [e.mod.id, (e.reason as { by: string[] }).by]))
  // a requirement the player can drop by taking out what needs it (a pick, a suggestion they took) – not Lustful Void, not another requirement
  const kindOf = new Map(required.entries.map((e) => [e.mod.id, e.reason.kind]))
  const droppable = (by?: string[]) => !!by?.length && by.every((id) => ['picked', 'recommended', 'patch'].includes(kindOf.get(id) ?? ''))
  // the mod shown on the right: the one clicked, else the first one shown
  const [selId, setSelId] = useState<string>()
  const sel = shown.find((m) => m.id === selId) ?? shown[0]
  const filtersOn = chips.length > 0 || onlyConfirmed || onlyRecommended || onlyNew || onlyMine || !!q
  const clear = () => { setChips([]); setOnlyConfirmed(false); setOnlyRecommended(false); setOnlyNew(false); setOnlyMine(false); setQuery('') }
  return (
    <div className="cols three step-cols">
      <nav className="col-side slist" aria-label="Kinds of mods and filters">
        <div className="head"><span className="kicker">Kinds of mods</span></div>
        {kinds}
        {groups.map((g) => {
          const counts = g.tags.map((t) => ({ t, n: base.filter((m) => matches(m, g.id) && m.tags?.includes(t.id)).length })).filter((x) => x.n > 0 || chips.includes(x.t.id))
          return counts.length ? <FilterGroup key={g.id} name={g.name} counts={counts} chips={chips} toggle={toggleChip} /> : null
        })}
        <div className="head"><span className="kicker">Show only</span></div>
        <label className="it check"><span><input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />In my playset</span><span className="n">{mods.filter((m) => inPlayset.has(m.id)).length}</span></label>
        <label className="it check"><span><input type="checkbox" checked={onlyConfirmed} onChange={(e) => setOnlyConfirmed(e.target.checked)} />Confirmed for this version</span></label>
        <label className="it check"><span><input type="checkbox" checked={onlyRecommended} onChange={(e) => setOnlyRecommended(e.target.checked)} />Recommended</span></label>
        {had.size > 0 && <label className="it check"><span><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />New for me</span><span className="n">{mods.filter((m) => !had.has(m.id)).length}</span></label>}
      </nav>
      <div className="col-main">
        <header className="phead">
          <span className="kicker">Step 2 of 4 · Choose mods</span>
          <h1>{title}</h1>
          <p className="lead">{question}</p>
          {help && <details className="more"><summary>What belongs here</summary><p>{help}</p></details>}
        </header>
        <div className="step-tools">
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input type="search" placeholder={`Search ${mods.length} mods`} aria-label="Search by name or creator" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
            <option value="default">Most needed first</option>
            <option value="name">By name</option>
            <option value="updated">Newest update first</option>
          </select>
          <span className="muted small">{shown.length} of {mods.length}</span>
          {filtersOn && <button className="link small" onClick={clear}>Clear filters</button>}
        </div>
        <div className="mtiles">
          {shown.map((m) => <Tile key={m.id} mod={m} on={picked.includes(m.id)} implied={!picked.includes(m.id) && inPlayset.has(m.id)} sel={m.id === sel?.id} select={() => setSelId(m.id)} toggle={() => toggle(m.id)} kind={catName(m)} had={had.size ? had.get(m.id) ?? null : undefined} />)}
        </div>
        {shown.length === 0 && <p className="muted">Nothing matches these filters.</p>}
      </div>
      <aside className="col-right" aria-label="The selected mod">
        {sel
          ? <Details key={sel.id} names={names} inPlayset={inPlayset} mod={sel} on={picked.includes(sel.id)} requiredBy={requiredBy.get(sel.id)} droppable={droppable(requiredBy.get(sel.id))} toggle={() => toggle(sel.id)} refs={refs.get(sel.id)} mine={mine.includes(sel.id)} recommend={() => recommend(sel.id)} choice={choices[sel.id]} setChoice={(c) => setChoice(sel.id, c)} had={had.size ? had.get(sel.id) ?? null : undefined} />
          : <p className="muted">Click a mod to see it here.</p>}
      </aside>
    </div>
  )
}

/** One filter group as rows (the first six, the rest on request). */
function FilterGroup({ name, counts, chips, toggle }: { name: string; counts: { t: { id: string; name: string }; n: number }[]; chips: string[]; toggle: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const on = counts.filter(({ t }) => chips.includes(t.id))
  const list = all ? counts : [...on, ...counts.filter((c) => !chips.includes(c.t.id))].slice(0, Math.max(6, on.length))
  return (
    <>
      <div className="head"><span className="kicker">{name}</span>{on.length > 0 && <button className="link small" onClick={() => on.forEach(({ t }) => toggle(t.id))}>clear</button>}</div>
      {list.map(({ t, n }) => <label key={t.id} className={chips.includes(t.id) ? 'it check on' : 'it check'}><span><input type="checkbox" checked={chips.includes(t.id)} onChange={() => toggle(t.id)} />{t.name}</span><span className="n">{n}</span></label>)}
      {counts.length > list.length && <button className="it more" onClick={() => setAll(true)}><span className="muted">{counts.length - list.length} more…</span></button>}
    </>
  )
}

function looks(m: Mod): string | undefined {
  const p = m.provides
  if (!p) return undefined
  const parts = [p.portraits && `${p.portraits.toLocaleString('en')} portraits`, p.species?.length && `${p.species.length} species class${p.species.length > 1 ? 'es' : ''}`,
    p.origins?.length && `${p.origins.length} origin${p.origins.length > 1 ? 's' : ''}`, p.civics?.length && `${p.civics.length} civic${p.civics.length > 1 ? 's' : ''}`,
    p.traits?.length && `${p.traits.length} trait${p.traits.length > 1 ? 's' : ''}`].filter(Boolean)
  return parts.length ? parts.slice(0, 3).join(' · ') : undefined
}

/** A mod in the grid (new look 2026-12-11): its picture, kind, status, name and creator; a click shows it on the right,
 * the round button ticks it (Space too). */
function Tile({ mod, on, implied, sel, select, toggle, kind, had }: { mod: Mod; on: boolean; implied: boolean; sel: boolean; select: () => void; toggle: () => void; kind: string; had?: Had | null }) {
  const [failed, setFailed] = useState<string[]>([])
  const img = (mod.images ?? []).find((u) => !failed.includes(u))
  const isBlocked = blocked(mod)
  const v = mod.verdict?.kind ? VERDICT[mod.verdict.kind] : undefined
  const upload = useNewUpload(mod)
  return (
    <div className={`mtile${sel ? ' sel' : ''}${isBlocked ? ' blocked' : ''}`} role="button" tabIndex={0} aria-pressed={sel} aria-label={mod.name}
      onClick={select} onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter') { e.preventDefault(); select() } else if (e.key === ' ' && !isBlocked) { e.preventDefault(); toggle() } }}>
      <div className="pic">
        {img ? <img src={img} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((f) => [...f, img])} /> : <div className="ph">{mod.name.replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 2).toUpperCase()}</div>}
        <div className="badges">
          {on && <span className="badge in">✓ In playset</span>}
          {implied && !on && <span className="badge in">+ Needed</span>}
          {had === null && !on && <span className="badge new">New for you</span>}
          {had && !on && <span className="badge">{had.ownVersion ? 'Your own version' : had.same ? 'You had this' : 'Newer than yours'}{had.off ? ' (disabled)' : ''}</span>}
          {(mod.recommendations?.count ?? 0) > 0 && <span className="badge" title={mod.recommendations!.by.join(', ')}>★</span>}
          {upload && <span className="badge upd" title={uploadText(upload)}>New upload</span>}
        </div>
        {!isBlocked && <button className={`tick${on ? ' on' : implied ? ' implied' : ''}`} title={on ? 'In your playset – click to take it out' : implied ? 'In your playset because another mod needs it – click to pick it yourself' : 'Add to your playset'}
          aria-label={on ? `Take ${mod.name} out` : `Add ${mod.name}`} onClick={(e) => { e.stopPropagation(); toggle() }}>{on || implied ? '✓' : '+'}</button>}
      </div>
      <div className="body">
        <div className="kind"><span>{kind}</span>{v && <span className={`st ${v.tone}-text`}>● {v.label}</span>}</div>
        <div className="nm">{mod.name}</div>
        <div className="by">{mod.creators.map((c) => c.name).join(', ') || '–'}{mod.updated ? ` · ${mod.updated.slice(0, 7)}` : ''}</div>
      </div>
    </div>
  )
}

/** The selected mod on the right: its pictures, how it stands, the button that puts it in or takes it out, what it adds. */
function Details({ mod, on, requiredBy, droppable, toggle, refs, mine, recommend, choice, setChoice, had, names, inPlayset }: { names: Map<string, string>; inPlayset: Set<string>; mod: Mod; on: boolean; requiredBy?: string[]; droppable?: boolean; toggle: () => void; refs?: References; mine: boolean; recommend: () => void; choice?: FileChoice; setChoice: (c: FileChoice) => void; had?: Had | null }) {
  // several pictures: arrows, thumbnails, a large view with all of them; pictures that fail to load are skipped
  const [failed, setFailed] = useState<string[]>([])
  const images = (mod.images ?? []).filter((u) => !failed.includes(u))
  const [idx, setIdx] = useState(0)
  const [large, setLarge] = useState(false)
  const img = images[Math.min(idx, images.length - 1)]
  const step = (d: number) => (e: React.MouseEvent) => { e.stopPropagation(); setIdx((i) => (i + d + images.length) % images.length) }
  const isBlocked = blocked(mod)
  const status = mod.verdict?.kind
  const what = looks(mod)
  const upload = useNewUpload(mod)
  return (
    <div className="det">
      <div className="det-pics">
        <div className="det-big">
          {img ? <img src={img} alt="" referrerPolicy="no-referrer" onClick={() => setLarge(true)} onError={() => setFailed((f) => [...f, img])} /> : <div className="ph">{mod.name.replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 2).toUpperCase()}</div>}
          {images.length > 1 && (
            <>
              <button className="gal-btn prev" aria-label="Previous picture" onClick={step(-1)}>‹</button>
              <button className="gal-btn next" aria-label="Next picture" onClick={step(1)}>›</button>
              <span className="gal-count">{Math.min(idx, images.length - 1) + 1}/{images.length}</span>
            </>
          )}
          {img && <button className="gal-zoom" aria-label="Show large" title="Show large" onClick={() => setLarge(true)}>⤢</button>}
        </div>
        {images.length > 1 && <div className="det-thumbs">{images.slice(0, 6).map((u, i) => <button key={u} className={i === Math.min(idx, images.length - 1) ? 'on' : ''} onClick={() => setIdx(i)} aria-label={`Picture ${i + 1}`}><img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" /></button>)}</div>}
      </div>
      {large && <Lightbox title={mod.name} images={images} start={Math.min(idx, images.length - 1)} close={() => setLarge(false)} />}
      <div className="det-head">
        <h2>{mod.name}</h2>
        <div className="t2 small">{mod.creators.map((c) => c.name).join(', ')}{mod.updated ? ` · updated ${mod.updated.slice(0, 10)}` : ''}</div>
        <div className="det-badges">
          {status && <VerdictBadge kind={status} />}
          {mod.lewd && <span className="badge">18+</span>}
          {had === null && <span className="badge new" title="Not in the playset you start from">New for you</span>}
          {had && !had.ownVersion && <span className="badge" title={(had.same ? 'In the playset you start from' : `You had ${had.name}; this is its newer version`) + (had.off ? ' – it was disabled there' : '')}>{had.same ? 'You had this' : 'Newer version of yours'}{had.off ? ' (disabled)' : ''}</span>}
          {had?.ownVersion && <span className="badge" title={`Your own version of it is in the playset you start from: ${had.name}`}>You have your own version</span>}
          {(mod.recommendations?.count ?? 0) > 0 && <span className="badge" title={mod.recommendations!.by.join(', ')}>★ Recommended{mod.recommendations!.count > 1 ? ` ×${mod.recommendations!.count}` : ''}</span>}
          {upload && <span className="badge upd">New upload</span>}
        </div>
        {(!isLvAddon(mod) || mod.olderThan) ? <div className="card-lv"><LvBadge mod={mod} /></div> : <div className="card-lv"><span className="good-text small">Made for Lustful Void</span></div>}
      </div>
      <div className="det-actions">
        {isBlocked
          ? <button className="btn" disabled>Cannot be used</button>
          : <button className={on ? 'btn' : requiredBy ? 'btn' : 'btn primary'} onClick={toggle} title={on ? 'Click to take it out' : requiredBy ? 'Pick it yourself, so it stays when what needs it goes' : undefined}>{on ? '✓ In your playset' : requiredBy ? '✓ In – needed' : '+ Add to playset'}</button>}
        <button className={mine ? 'btn ghost rec-btn on' : 'btn ghost rec-btn'} title={mine ? 'You recommend this mod' : 'Recommend this mod to other players'} onClick={recommend}>{mine ? '♥' : '♡'}</button>
        <SourceLinks mod={mod} />
      </div>
      {upload && <p className="card-why warn-text">{uploadText(upload)}. Its status, what it adds and its tests are about the version before{upload.site === 'workshop' ? ' – Steam gives you the new one' : ''}.</p>}
      {isBlocked && <p className="card-why bad-text">{mod.unmet ? `Cannot be used: ${mod.unmet}` : `Broken on this game version${mod.verdict?.note ? `: ${mod.verdict.note}` : ''}`}</p>}
      {requiredBy && !on && <p className="card-why muted">{droppable ? <>Added because {requiredBy.map((id) => names.get(id) ?? id).join(', ')} {requiredBy.length > 1 ? 'need' : 'needs'} it – take that out to remove this one.</> : <>Needed by {requiredBy.map((id) => names.get(id) ?? id).join(', ')}.</>}</p>}
      {mod.download && (mod.download.alternatives?.length || mod.download.extras?.length) ? <FilePicker mod={mod} choice={choice} setChoice={setChoice} /> : null}
      {mod.download?.required?.length ? <div className="card-meta small">comes with {mod.download.required.map((r) => fileLabel(r.file)).join(', ')}</div> : null}
      {mod.summary && <p className="det-summary">{mod.summary}</p>}
      {(what || refs?.required || refs?.recommended || mod.merger || mod.droppedNew?.length || mod.shipClasses?.length || mod.playerSignal) && <div className="kicker det-kicker">What it adds and how it stands</div>}
      {what && <div className="card-provides">{what}</div>}
      {refs && (refs.required > 0 || refs.recommended > 0) && (() => {
        // which mods need or recommend it – and whether one of them is in the playset (that is when it makes sense)
        const mine = [...refs.requiredBy, ...refs.recommendedBy].filter((id) => inPlayset.has(id))
        const list = (ids: string[]) => ids.slice(0, 3).map((id) => names.get(id) ?? id).join(', ') + (ids.length > 3 ? ` +${ids.length - 3}` : '')
        return (
          <div className={mine.length ? 'card-refs essential' : 'card-refs'}>
            {mine.length
              ? <>{refs.requiredBy.some((id) => inPlayset.has(id)) ? 'needed' : 'recommended'} by {list(mine)} – in your playset</>
              : [refs.required && `needed by ${list(refs.requiredBy)}`, refs.recommended && `recommended by ${list(refs.recommendedBy)}`].filter(Boolean).join(' · ') + ' – not in your playset'}
          </div>
        )
      })()}
      {mod.merger && <MergerNote merger={mod.merger} />}
      {mod.droppedNew?.length ? (() => {
        const n = mod.droppedNew.reduce((s, f) => s + f.missing.length, 0)
        return <div className="card-why warn-text" title={mod.droppedNew.map((f) => `${f.file}: ${f.missing.join(', ')}`).join('\n')}>Replaces {mod.droppedNew.length === 1 ? 'a game file' : `${mod.droppedNew.length} game files`} with an older copy – {n} thing{n > 1 ? 's' : ''} the game added would be missing. The merge patch at the end puts {n > 1 ? 'them' : 'it'} back.</div>
      })() : null}
      {(mod.shipClasses ?? []).map((sc) => {
        // a shipset and the ship classes of NSC3: its own models, a patch, or the fallback's look – a warning only with NSC3 in
        const withIt = inPlayset.has(sc.framework)
        const patch = sc.patches.find((p) => inPlayset.has(p)) ?? sc.patches[0]
        const title = `${sc.frameworkName} adds ${sc.classes.map(shipClassName).join(', ')}. The game looks for a model of each in the shipset; without one it shows the fallback culture's (${fallbackLook(sc.fallback)}).`
        if (!sc.missing.length) return <div key={sc.framework} className="card-meta small" title={title}>✓ Own models for {sc.frameworkName}'s warship classes{patch ? <> · patch for {sc.frameworkName}: {names.get(patch) ?? patch}{withIt && !inPlayset.has(patch) ? ' (suggested at the end)' : ''}</> : null}</div>
        return <div key={sc.framework} className={`card-why ${withIt ? 'warn-text' : 'muted'}`} title={title}>
          No models for {sc.frameworkName}'s {shipClassList(sc.missing, sc.classes)}{patch
            ? <> – {names.get(patch) ?? patch} brings them{withIt && !inPlayset.has(patch) ? ' (suggested at the end)' : ''}.</>
            : <> – with {sc.frameworkName} they look like {fallbackLook(sc.fallback)}; no patch is known.</>}
        </div>
      })}
      {!isBlocked && mod.playerSignal && (() => {
        // only when many players report problems in a short time (Mod.playerSignal, build-catalog.ts) – a single comment is no warning
        const s = mod.playerSignal
        const reports = [...(mod.comments?.reports ?? []), ...(mod.thread?.reports ?? [])].filter((r) => r.tone === 'problem' && r.date >= s.from && r.date <= s.to)
        const hit = [...inPlayset].filter((id) => id !== mod.id).map((id) => names.get(id) ?? '').filter((n) => n.length >= 8).find((n) => { const short = n.replace(/\s*[[(].*$/, '').replace(/\s+\d[\d.x*]*$/, '').trim().toLowerCase(); return short.length >= 8 && reports.some((r) => r.text.toLowerCase().includes(short)) })
        return <p className={`card-why ${hit ? 'bad-text' : 'warn-text'}`} title={reports.map((r) => `${r.date}: ${r.text}`).join('\n\n')}>{s.players} players reported problems within {s.days} days ({s.from} – {s.to}){hit ? `, some together with ${hit}, which is in your playset` : ''}</p>
      })()}
    </div>
  )
}

/** Where a mod of the playset comes from: installed here, or still to subscribe / download. `appFile`: the page's file the app installed; `wanted`: the file to have today. */
function installState(mod: Mod, installed?: InstalledMod, byApp = false, appFile?: string, wanted?: string): { ok: boolean; text: string; url?: string; older?: boolean } {
  const src = mod.sources[0]
  const llUrl = src?.site === 'loverslab' ? `https://www.loverslab.com/files/file/${src.fileId}-x/` : undefined
  // installed by the app, but the page's file changed since (a new version) or the player chose another variant
  const fileKey = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (installed && byApp && appFile && wanted && fileKey(appFile) !== fileKey(wanted))
    return { ok: false, older: true, text: `installed by the app: ${appFile} – ${wanted} is current`, url: llUrl }
  // a local copy the player had before, with another version than today's download: older (the app installs the current one next to it)
  if (installed && installed.source === 'local' && !byApp && mod.latestVersion && installed.version !== mod.latestVersion)
    return { ok: false, older: true, text: `installed ${installed.version ? `v${installed.version}` : 'copy has no version'} – ${mod.latestVersion} is current`, url: llUrl }
  if (installed) return { ok: true, text: installed.source === 'workshop' ? 'installed (Workshop)' : byApp ? `installed by the app (${installed.version ?? 'local'})` : `installed (local${installed.version ? `, v${installed.version}` : ''})` }
  if (src?.site === 'workshop') return { ok: false, text: 'subscribe on the Workshop', url: `https://steamcommunity.com/sharedfiles/filedetails/?id=${src.id}` }
  if (src?.site === 'loverslab') return { ok: false, text: 'download from LoversLab', url: llUrl }
  return { ok: false, text: 'not installed' }
}

/** Steps 3 and 4 – "Check" (notes with what to do, suggestions, the load order) and "Install & play" (get the mods, the
 * merge patch, one merged mod, the launcher playset); one component, so both share the install state. */
function Review({ mode, catalog, scan, onRescan, resolved, kept, patches, togglePatch, picked, setPicked, mine, choices, reset, had, startPlayset, patch, setPatch, inst, dismissed, setDismissed, goTo, setKept, playsetName, setPlaysetName, order }: { mode: 'check' | 'install'; catalog: Catalog; scan?: Scan; onRescan?: () => Promise<void>; resolved: ResolvedPlayset; kept: InstalledMod[]; patches: string[]; togglePatch: (id: string) => void; picked: string[]; setPicked: (f: (p: string[]) => string[]) => void; mine: string[]; choices: Record<string, FileChoice>; reset: () => void; had: Map<string, Had>
  startPlayset?: Scan['playsets'][number]; patch?: { id: string; made: string; at?: number; name?: string; v?: number }; setPatch: (p?: { id: string; made: string; at?: number; name?: string; v?: number }) => void; inst: Installs; dismissed: string[]; setDismissed: (d: string[]) => void; goTo: (page: string) => void; setKept: (f: (k: string[]) => string[]) => void; playsetName: string; setPlaysetName: (n: string) => void; order: OrderEdit }) {
  // the old playset's order against the new one: among the mods in both, the fewest that had to move – all except the
  // longest run that keeps its old order (longest increasing subsequence of the old positions in the new order)
  const moved = useMemo(() => {
    if (!startPlayset) return new Map<string, number>()
    const both = resolved.entries.filter((e) => had.has(e.mod.id) && !had.get(e.mod.id)!.ownVersion).map((e) => e.mod.id)
    const pos = both.map((id) => had.get(id)!.pos)
    const tails: number[] = [], prev: number[] = new Array(pos.length).fill(-1)
    pos.forEach((p, i) => {
      let lo = 0, hi = tails.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pos[tails[mid]] < p) lo = mid + 1; else hi = mid }
      if (lo > 0) prev[i] = tails[lo - 1]
      tails[lo] = i
    })
    const keep = new Set<number>()
    for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) keep.add(k)
    return new Map(both.filter((_id, i) => !keep.has(i)).map((id) => [id, had.get(id)!.pos]))
  }, [resolved, had, startPlayset])
  const fromOld = resolved.entries.filter((e) => had.has(e.mod.id) && !had.get(e.mod.id)!.ownVersion).length
  // what the player can do about a note: take a mod out (a pick or an accepted suggestion – a mod another one needs
  // cannot be taken out on its own), or add one (a suggested patch is accepted, anything else becomes a pick);
  // "Keep as it is" hides a warning (kept per viewer)
  const canRemove = (id: string) => picked.includes(id) || patches.includes(id)
  const suggested = (id: string) => resolved.suggestedPatches.some((m) => m.id === id) || resolved.recommended.some((r) => r.mod.id === id)
  const possible = (a: IssueAction) => a.do === 'unmove' ? order.moved.includes(a.id) : a.do === 'remove' ? canRemove(a.id) : !resolved.entries.some((e) => e.mod.id === a.id)
  const doAction = (a: IssueAction) => {
    if (a.do === 'unmove') order.putBack(a.id)
    else if (a.do === 'remove') {
      if (picked.includes(a.id)) setPicked((p) => p.filter((x) => x !== a.id))
      if (patches.includes(a.id)) togglePatch(a.id)
    } else if (suggested(a.id)) { if (!patches.includes(a.id)) togglePatch(a.id) }
    else setPicked((p) => (p.includes(a.id) ? p : [...p, a.id]))
  }
  const dismiss = (text: string) => setDismissed([...dismissed, text])
  const shownIssues = resolved.issues.filter((i) => i.tone !== 'info' && !(i.tone === 'warn' && dismissed.includes(i.text)))
  const hiddenIssues = resolved.issues.filter((i) => i.tone === 'warn' && dismissed.includes(i.text))
  const name = (id: string) => catalog.mods.find((m) => m.id === id)?.name ?? id
  // catalog entry → the installed copies that go into the playset, and how each mod of the playset stands (useInstalls)
  const { usedOf, states, missing, olderN, playsetIds, made, patchId } = inst
  // installing from LoversLab: progress per entry, a login when the app's LoversLab session has none, a choice of file
  const [llPhase, setLlPhase] = useState<Record<string, string>>({})
  const [llError, setLlError] = useState<Record<string, string>>({})
  const [needLogin, setNeedLogin] = useState(false)
  // pages with several files where the catalog does not say which one: the player picks (the queue goes on meanwhile)
  const [choose, setChoose] = useState<{ id: string; files: { name: string; size?: string; url: string }[] }[]>([])
  const [llRunning, setLlRunning] = useState(false)
  useEffect(() => window.api.onLlProgress((p) => setLlPhase((x) => ({ ...x, [p.catalogId]: p.total > 0 ? `${p.phase} ${Math.round((100 * p.received) / p.total)}%` : p.phase }))), [])
  const llMissing = resolved.entries.filter((e, i) => !states[i].ok && e.mod.sources.some((s) => s.site === 'loverslab')).map((e) => e.mod.id)
  const installLl = async (id: string, fileUrl?: string): Promise<'ok' | 'login'> => {
    const c = choices[id]
    setLlError((x) => ({ ...x, [id]: '' }))
    try {
      const r = await window.api.llInstall(id, { fileUrl, file: c?.file, extras: c?.extras })
      if (r.needsLogin) { setNeedLogin(true); setLlPhase((x) => ({ ...x, [id]: '' })); return 'login' }
      if (r.choose) { const files = r.choose; setChoose((l) => [...l.filter((x) => x.id !== id), { id, files }]); setLlPhase((x) => ({ ...x, [id]: '' })); return 'ok' }
      setLlPhase((x) => ({ ...x, [id]: 'installed' }))
      done.current.add(id)
      setChoose((l) => l.filter((x) => x.id !== id))
      await onRescan?.()
      return 'ok'
    } catch (e) {
      setLlError((x) => ({ ...x, [id]: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }))
      setLlPhase((x) => ({ ...x, [id]: '' }))
      return 'ok'
    }
  }
  // entries installed in this run are skipped (the list on screen is updated only after the rescan); one that needs a
  // file choice is set aside and the rest go on – only a missing login stops the queue (it goes on after the login)
  const done = useRef(new Set<string>())
  const installAll = async () => {
    setLlRunning(true)
    try { for (const id of llMissing) if (!done.current.has(id) && !choose.some((c) => c.id === id) && (await installLl(id)) === 'login') break } finally { setLlRunning(false) }
  }
  const login = async () => { if (await window.api.llLogin()) { setNeedLogin(false); await installAll() } }
  // subscribing to the Workshop mods through Steam: per item its state, the items Steam could not give
  const wsMissing = resolved.entries.filter((e, i) => !states[i].ok && !states[i].older && e.mod.sources[0]?.site === 'workshop').map((e) => e.mod)
  const wsIdOf = (m: Mod) => { const s = m.sources[0]; return s?.site === 'workshop' ? s.id : '' }
  const [steamPhase, setSteamPhase] = useState<Record<string, string>>({})
  const [steamFailed, setSteamFailed] = useState<Record<string, string>>({})
  const [steamRunning, setSteamRunning] = useState(false)
  const [steamError, setSteamError] = useState<string>()
  useEffect(() => window.api.onSteamProgress((p) => setSteamPhase((x) => ({ ...x, [p.id]: p.status === 'downloading' && p.total ? `downloading ${Math.round((100 * (p.current ?? 0)) / p.total)}%` : p.status }))), [])
  const subscribeAll = async () => {
    setSteamRunning(true); setSteamError(undefined)
    try {
      const r = await window.api.subscribeWorkshop(wsMissing.map(wsIdOf).filter(Boolean))
      if (!r.ok) setSteamError(r.message)
      setSteamFailed(Object.fromEntries(r.results.filter((x) => x.error).map((x) => [x.id, x.error!])))
      await onRescan?.()
    } catch (e) {
      setSteamError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally { setSteamRunning(false) }
  }
  // what only the player can do: the entries that have no automatic way (no page file, Steam could not give them)
  const manual = resolved.entries.filter((e, i) => !states[i].ok && !states[i].older && !e.mod.sources.some((s) => s.site === 'loverslab' || s.site === 'workshop'))
  // the playset's name is kept (it names the launcher playset, and the merge patch and merged mod made first): a name
  // that changed every day made new folders and new launcher playsets each time (2026-11-20)
  // until the player types one: the name of the merged mod or merge patch made before (their folders carry it)
  const [writing, setWriting] = useState(false)
  const [written, setWritten] = useState<WritePlaysetResult>()
  const [writeError, setWriteError] = useState<string>()
  const open_ = (url: string) => (ev: React.MouseEvent) => { ev.preventDefault(); void window.api.openExternal(url) }
  const patchStale = !!patch && !patchId
  // written by a version of the app that made patches in a way that is wrong today (shared/api.ts PATCH_FORMAT)
  const patchOld = !!patch && (patch.v ?? 1) < PATCH_FORMAT
  // what the app made before is updated in place: the merge patch and the merged mod keep the folder they were written
  // to (the name they were made with), the launcher playsets the app made are replaced (same id, the name stays)
  const patchName = patch?.name ?? madeName(scan, patch?.id) ?? playsetName
  const patchChanged = useChangedSince(playsetIds, patchId ? patch?.at : undefined)
  // the merge patch, when made, goes last: it must win over all of them
  const withPatch = patchId ? [...playsetIds.filter((id) => id !== patchId), patchId] : playsetIds
  const [merged, setMergedState] = useState<MergedState | undefined>(() => stored<MergedState>('wizard.mergedMod'))
  const setMerged = (s?: MergedState) => { setMergedState(s); store('wizard.mergedMod', s) }
  const mergedName = merged?.name ?? madeName(scan, merged?.id) ?? playsetName
  const mergedThere = !!merged && !!scan?.mods.some((m) => m.id === merged.id)
  const mergedCurrent = mergedThere && merged!.made === withPatch.join('|')
  const mergedDiff = useMergedDiff(withPatch, merged, mergedCurrent)
  const mergedDiffers = mergedDiff ? mergedDiff.changed + mergedDiff.missing + mergedDiff.extra : 0
  // the launcher playsets the app made (its description says so); the ones written last are remembered
  const [rec, setRecState] = useState<{ main?: string; merged?: string }>(() => stored('wizard.launcher') ?? {})
  const setRec = (r: { main?: string; merged?: string }) => { setRecState(r); store('wizard.launcher', r) }
  const madeSets = (scan?.playsets ?? []).filter((p) => p.made)
  const mainTarget = madeSets.find((p) => p.id === rec.main) ?? madeSets.find((p) => p.name === playsetName)
  const mergedTarget = madeSets.find((p) => p.id === rec.merged) ?? madeSets.find((p) => p.name === `${playsetName} (merged)`) ?? (merged ? madeSets.find((p) => sameMods(p, [merged.id])) : undefined)
  const [mainChoice, setMainChoice] = useState<string>()
  const [mergedChoice, setMergedChoice] = useState<string>()
  const mainInto = mainChoice ?? mainTarget?.id ?? 'new'
  const mergedInto = mergedChoice ?? mergedTarget?.id ?? 'new'
  const mainUpToDate = !!mainTarget && mainInto === mainTarget.id && sameMods(mainTarget, withPatch) && mainTarget.name === playsetName
  // what is out of date of what the app made before
  // the installed game is a newer version than the catalog's (4.5.4 → 4.6, 2026-11-23): the merge patch is made for the
  // catalog's version – its rules, fingerprints and repairs – so it is not written again on its own until the player goes
  // back or the app's catalog catches up
  const installedGame = scan?.game.version?.raw
  const patchHeld = gameAhead(installedGame, catalog.game.version) === 'minor'
  const patchWanted = !!patch && (patchStale || patchOld || patchChanged.length > 0)
  const patchNeeds = patchWanted && !patchHeld
  // mods of the playset whose installed copy is declared for a later game (updated for the new version by their authors)
  const newerCopies = resolved.entries.filter((e) => inst.usedOf.get(e.mod.id)?.copies.some((c) => c.status === 'newer')).map((e) => e.mod.name)
  const mergedNeeds = mergedThere && (!mergedCurrent || mergedDiffers > 0)
  const mainNeeds = !!mainTarget && !(sameMods(mainTarget, withPatch) && mainTarget.name === playsetName)
  const mergedSetNeeds = !!mergedTarget && mergedThere && !sameMods(mergedTarget, [merged!.id])
  const writeToLauncher = async () => {
    setWriting(true); setWriteError(undefined); setWritten(undefined)
    try {
      const r = await window.api.writePlayset(playsetName, withPatch, mainInto === 'new' ? undefined : mainInto)
      setWritten(r); setRec({ ...rec, main: r.playsetId })
      await onRescan?.()
    } catch (e) {
      setWriteError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally { setWriting(false) }
  }
  // everything the app made before, brought up to date in one go: merge patch → merged mod → launcher playsets
  const [upd, setUpd] = useState<{ busy?: string; done: string[]; error?: string }>()
  const [updReplace, setUpdReplace] = useState(true)
  const updateAll = async () => {
    const done: string[] = []
    try {
      let pid = patchId
      if (patchNeeds) {
        setUpd({ busy: 'Writing the merge patch…', done })
        const r = await window.api.mergeWrite(playsetIds, stored<Record<string, string>>('mergeChoices') ?? {}, patchName)
        await onRescan?.()
        setPatch({ id: r.modId, made, at: Date.now(), name: patchName, v: PATCH_FORMAT })
        pid = r.modId
        done.push(`Merge patch written again: ${r.objects} objects in "${r.folder}".`)
      }
      const ids = pid ? [...playsetIds.filter((id) => id !== pid), pid] : playsetIds
      let mid = mergedThere ? merged!.id : undefined
      if (mergedThere && (patchNeeds || mergedNeeds)) {
        setUpd({ busy: 'Building the merged mod…', done })
        const r = await window.api.buildMergedMod(ids, mergedName, false)
        if ('ask' in r) { setUpd({ done, error: 'The merged mod needs your OK before it is built (step 3) – then press Update again for the launcher playsets.' }); return }
        setMerged({ id: r.modId, made: ids.join('|'), files: r.files, linked: r.linked, copied: r.copied, copiedBytes: r.copiedBytes, at: Date.now(), name: mergedName })
        mid = r.modId
        done.push(`Merged mod built again: ${r.files.toLocaleString()} files.`)
        await onRescan?.()
      }
      const next = { ...rec }
      if (mainTarget && !(sameMods(mainTarget, ids) && mainTarget.name === playsetName)) {
        setUpd({ busy: 'Writing the launcher playset…', done })
        const r = await window.api.writePlayset(playsetName, ids, updReplace ? mainTarget.id : undefined)
        next.main = r.playsetId
        done.push(`${r.replaced ? 'Updated' : 'Created'} "${r.name}" in the launcher (${r.written} mods${r.missing.length ? `, ${r.missing.length} not installed and left out` : ''}).`)
      }
      if (mergedTarget && mid && !sameMods(mergedTarget, [mid])) {
        setUpd({ busy: 'Writing the merged playset…', done })
        const r = await window.api.writePlayset(`${playsetName} (merged)`, [mid], updReplace ? mergedTarget.id : undefined)
        next.merged = r.playsetId
        done.push(`${r.replaced ? 'Updated' : 'Created'} "${r.name}" in the launcher.`)
      }
      setRec(next)
      await onRescan?.()
      setUpd({ done: done.length ? done : ['Everything was up to date already.'] })
    } catch (e) {
      setUpd({ done, error: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
  }
  const [copied, setCopied] = useState(false)
  // the item of the left column the player went to (Check, Install & play)
  const [focus, setFocus] = useState<string>()
  // what a suggestion is for: of the mods it names, the ones in the playset (an outdated one counts as its successor)
  const inPlayset = useMemo(() => new Set(resolved.entries.map((e) => e.mod.id)), [resolved])
  const byId = useMemo(() => new Map(catalog.mods.map((m) => [m.id, m])), [catalog])
  const forIn = (m: Mod) => [...new Set(forWhat(m).map((t) => { let x = byId.get(t); for (let i = 0; x && !inPlayset.has(x.id) && x.verdict?.use && i < 5; i++) x = byId.get(x.verdict.use); return x?.id ?? t }).filter((t) => inPlayset.has(t)))]
  // a translation is a translation, also when its page calls it a patch ("JP localize patch")
  const isTranslation = (m: Mod) => m.categories.includes('translation')
  // an own patch (hidden in the catalog) is suggested only when it is installed here
  const offered = (m: Mod) => !m.hidden || !!usedOf.get(m.id)
  const multi = resolved.suggestedPatches.filter((m) => offered(m) && !isTranslation(m) && forIn(m).length > 1)
  const single = resolved.suggestedPatches.filter((m) => offered(m) && !isTranslation(m) && forIn(m).length <= 1)
  const translations = resolved.suggestedPatches.filter(isTranslation)
  const text = [...resolved.entries.map((e) => e.mod.name), ...kept.map((k) => k.name)].map((n, i) => `${i + 1}. ${n}`).join('\n')
  const [copiedRecs, setCopiedRecs] = useState(false)
  const copyRecs = async () => { try { await navigator.clipboard.writeText(JSON.stringify({ game: catalog.game.version, recommends: mine.map((id) => ({ mod: id, name: name(id) })) }, null, 1)); setCopiedRecs(true) } catch { setCopiedRecs(false) } }
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) } }
  const download = () => {
    const blob = new Blob([JSON.stringify({ game: catalog.game.version, mods: [...resolved.entries.map((e) => ({ id: e.mod.id, name: e.mod.name, why: e.reason.kind })), ...kept.map((k) => ({ id: k.id, name: k.name, why: 'kept (not in the catalog)' }))] }, null, 1)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'stellaris-playset.json'
    a.click()
  }
  if (!resolved.entries.length && !kept.length) return <div className="page"><p className="muted">Nothing picked yet – go through the steps and tick what you want.</p></div>
  const infoNotes = resolved.issues.filter((i) => i.tone === 'info')
  const extrasN = multi.length + single.length + translations.length + resolved.recommended.length
  // why a mod is in the playset, in a few words
  const why = (e: ResolvedPlayset['entries'][number]) => e.reason.kind === 'base' ? 'the base of every playset' : e.reason.kind === 'picked' ? (() => {
    // taken over from the start playset: say so – a newer version taken in place of an old one names the old one
    const h = had.get(e.mod.id)
    return !h || h.ownVersion ? 'your pick' : h.same ? 'from your old playset' : `newer version of ${h.name} (your old playset)`
  })() : e.reason.kind === 'required' ? `needed by ${e.reason.by.map(name).join(', ')}` : e.reason.kind === 'recommended' ? `recommended by ${e.reason.by.map(name).join(', ') || 'a mod'}` : 'patch'
  // the load order (the right column of Check)
  const loadOrder = (
    <div className="lo">
      <div className="lo-head"><span className="kicker">Load order</span><span className="muted small">{resolved.entries.length + kept.length} mods</span></div>
      <p className="muted small">{had.size > 0 ? `${fromOld} from your old playset, ${resolved.entries.length - fromOld} new${moved.size ? ` · ${moved.size} moved (marked "was #…")` : ''}. ` : ''}Requirements first, patches after what they patch, frameworks → content → portraits → patches. A mod lower in the list wins. Drag a mod by ⠿ to change it.</p>
      {order.moved.length > 0 && (
        <div className="lo-moved">
          <span className="warn-text small">{order.moved.length === 1 ? '1 mod moved by you' : `${order.moved.length} mods moved by you`}</span>
          <button className="btn small" onClick={() => { if (window.confirm('Back to the recommended load order? Every mod you moved goes back to the place the app gives it.')) order.reset() }}>↺ Back to the recommended order</button>
        </div>
      )}
      <LoadOrderList entries={resolved.entries} order={order} render={(e, i) => (
        <>
          {e.mod.images?.[0] ? <img src={e.mod.images[0]} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="thumb-ph" />}
          <span className="lo-name">
            <ModName mod={e.mod} strong={false} />
            {moved.has(e.mod.id) && <span className="muted small" title="Its position in the playset you started from"> was #{moved.get(e.mod.id)}</span>}
            {had.size > 0 && (!had.has(e.mod.id) || had.get(e.mod.id)!.ownVersion) && <span className="small good-text"> new</span>}
            {order.moved.includes(e.mod.id)
              ? <span className="lo-why"><span className="warn-text">moved by you</span> (the app: #{order.recommendedAt(e.mod.id)}) · <button className="link small" onClick={() => order.putBack(e.mod.id)}>put back</button></span>
              : <span className="lo-why">{why(e)}</span>}
          </span>
          {scan && !states[i].ok && <span className="dot warn" title={states[i].older ? 'older copy installed' : 'still to get'} />}
        </>
      )} />
      {kept.length > 0 && (
        <ol className="lo-list" start={resolved.entries.length + 1}>
          {kept.map((k, i) => <li key={k.id} className="kept"><span className="lo-n">{resolved.entries.length + i + 1}</span><span className="thumb-ph" /><span className="lo-name">{k.name}<span className="lo-why">{k.source === 'workshop' ? 'Workshop' : 'local'} · not in the catalog, not checked – always last</span></span></li>)}
        </ol>
      )}
      <div className="row-actions">
        <button className="btn small" onClick={copy}>{copied ? 'Copied' : 'Copy the list'}</button>
        <button className="btn small" onClick={download}>Save as file</button>
      </div>
    </div>
  )
  // the left column of Check and Install & play: what is on the page, a click goes there
  const jump = (id: string) => { setFocus(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const item = (id: string, label: React.ReactNode, n?: React.ReactNode) => <button key={id} className={focus === id ? 'it on' : 'it'} onClick={() => jump(id)}><span className="clamp">{label}</span>{n !== undefined && <span className="n">{n}</span>}</button>


  if (mode === 'check') return (
    <div className="cols three review-cols">
      <nav className="col-side slist" aria-label="On this page">
        <div className="head"><span className="kicker">Needs you</span><span className="n">{shownIssues.length || ''}</span></div>
        {shownIssues.map((i) => item(noteId(i.text), <><span className={`dot ${i.tone === 'bad' ? 'bad' : 'warn'}`} /> {i.text}</>))}
        {!shownIssues.length && <div className="it"><span className="good-text">✓ Nothing</span></div>}
        {extrasN > 0 && <><div className="head"><span className="kicker">Worth adding</span></div>{item('sec-extras', 'Optional extras and patches', extrasN)}</>}
        <div className="head"><span className="kicker">Good to know</span></div>
        {item('sec-know', 'Not confirmed yet, overlaps, unknown mods')}
        {hiddenIssues.length > 0 && item('sec-hidden', 'Notes you keep as they are', hiddenIssues.length)}
      </nav>
      <div className="col-main page review">
      <header className="page-head">
        <span className="eyebrow">Step 3 of 4 · Check</span>
        <h1 className="page-title">{shownIssues.length ? `${shownIssues.length === 1 ? 'One thing needs' : `${shownIssues.length} things need`} you` : 'Nothing needs you'}</h1>
        <p className="page-lead">{shownIssues.length ? 'Everything else is sorted: what your mods need is in, and the load order is built from what they need.' : 'What your mods need is in, nothing contradicts itself, and the load order is built from what the mods need.'}</p>
      </header>

      {shownIssues.length > 0 && (
        <section className="notes" aria-label="Needs you">
          {shownIssues.map((i, k) => {
            const acts = (i.actions ?? []).filter(possible)
            return (
              <div key={k} id={noteId(i.text)} className={`note-card ${i.tone === 'bad' ? 'bad' : 'warn'}${focus === noteId(i.text) ? ' focus' : ''}`}>
                <div className="note-text"><span className={`dot ${i.tone === 'bad' ? 'bad' : 'warn'}`} /><span>{i.text}</span></div>
                <div className="note-actions">
                  {acts.map((a, n) => <button key={a.do + a.id} className={n === 0 ? 'btn primary small' : 'btn small'} onClick={() => doAction(a)}>{a.do === 'add' ? 'Add' : a.do === 'unmove' ? 'Put back' : 'Remove'} {name(a.id)}</button>)}
                  {i.tone === 'warn' && <button className="btn ghost small" title="Hide this note – you keep the playset as it is" onClick={() => dismiss(i.text)}>Keep as it is</button>}
                  {!acts.length && i.tone === 'bad' && <span className="muted small">{i.mods.filter((x) => !canRemove(x)).length ? 'needed by another mod – remove that one' : ''}</span>}
                </div>
              </div>
            )
          })}
        </section>
      )}
      {hiddenIssues.length > 0 && <p id="sec-hidden" className="muted small">{hiddenIssues.length} note{hiddenIssues.length > 1 ? 's' : ''} you chose to keep as they are – <a href="#" onClick={(e) => { e.preventDefault(); setDismissed([]) }}>show again</a></p>}

      {extrasN > 0 && (
        <section id="sec-extras" className="section" aria-labelledby="extras">
          <div className="section-head">
            <h2 id="extras">Worth adding <span className="muted">· optional</span></h2>
            <span className="muted small">Your playset works without them. Take one only if you want what it does.</span>
          </div>
          {resolved.recommended.length > 0 && (
            <details className="suggestions" open>
              <summary>Extras your mods' authors suggest ({resolved.recommended.length})</summary>
              <ul>
                {resolved.recommended.map(({ mod: m, by }) => (
                  <li key={m.id}>
                    <label className="check">
                      <input type="checkbox" checked={patches.includes(m.id)} onChange={() => togglePatch(m.id)} />
                      <span><ModName mod={m} /> <span className="muted">{by.length ? `suggested by ${by.map(name).join(', ')}` : 'your addition'}</span>
                        <WhatItDoes mod={m} />
                        {(() => { const more = m.relations.filter((r) => r.type === 'requires').map((r) => [r.target].flat()).filter((ts) => !ts.some((t) => inPlayset.has(t))).map((ts) => name(ts[0])); return more.length ? <span className="sugg-why warn-text">also adds {more.join(', ')}</span> : null })()}</span>
                    </label>
                    <VerdictBadge kind={m.verdict?.kind} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <Suggestions title="Patches that make your mods work together" mods={multi} patches={patches} toggle={togglePatch} name={name} forIn={forIn} open />
          <Suggestions title="Fixes and add-ons for one of your mods" mods={single} patches={patches} toggle={togglePatch} name={name} forIn={forIn} />
          <Suggestions title="Translations" mods={translations} patches={patches} toggle={togglePatch} name={name} forIn={forIn} />
        </section>
      )}

      <section id="sec-know" className="section" aria-labelledby="know">
        <h2 id="know">Good to know</h2>
        {infoNotes.length > 0 && <div className="info-row"><span>{infoNotes.length} mod{infoNotes.length > 1 ? 's are' : ' is'} not confirmed for {catalog.game.version} yet</span><span className="muted small">{VERDICT.check.label} – they load; not tested in a game</span></div>}
        {resolved.overlaps > 0 && <div className="info-row"><span>{resolved.overlaps} pair{resolved.overlaps > 1 ? 's' : ''} of mods change the same files or objects</span><span className="muted small">the load order decides; the merge patch combines what it can</span></div>}
        {kept.length > 0 && <div className="info-row"><span>{kept.length} mod{kept.length > 1 ? 's' : ''} the catalog does not know</span><span className="muted small">kept at the end of the load order, not checked</span></div>}
        {mine.length > 0 && (
          <div className="info-row">
            <span>Your recommendations ({mine.length}): {mine.map(name).join(', ')}</span>
            <button className="btn small" onClick={copyRecs}>{copiedRecs ? 'Copied' : 'Copy them'}</button>
          </div>
        )}
      </section>

      <div className="page-foot">
        <button className="btn primary" onClick={() => goTo('install')}>Continue to Install &amp; play</button>
        <button className="btn ghost" onClick={reset}>Start over</button>
      </div>
      </div>
      <aside className="col-right" aria-label="Load order">{loadOrder}</aside>
    </div>
  )

  const getN = missing + olderN
  const updatesShown = !!scan && (patchNeeds || mergedNeeds || mainNeeds || mergedSetNeeds || !!upd)
  // what is downloading now (LoversLab installs, Steam downloads) – the right column
  const busy = [...resolved.entries.filter((e) => llPhase[e.mod.id] && llPhase[e.mod.id] !== 'installed').map((e) => ({ mod: e.mod, phase: llPhase[e.mod.id] })),
    ...wsMissing.filter((m) => steamPhase[wsIdOf(m)] && steamPhase[wsIdOf(m)] !== 'installed').map((m) => ({ mod: m, phase: steamPhase[wsIdOf(m)] }))]
  const pct = (p: string) => Number(/(\d+)%/.exec(p)?.[1] ?? 0)
  return (
    <div className="cols three review-cols">
      <nav className="col-side slist" aria-label="On this page">
        <div className="head"><span className="kicker">Install &amp; play</span></div>
        {updatesShown && item('task-upd', <>↻ Updates for what you made</>)}
        {scan && item('task-1', <><span className={`no-s${getN || choose.length || needLogin ? '' : ' done'}`}>{getN || choose.length || needLogin ? '1' : '✓'}</span> Get the mods</>, getN || undefined)}
        {scan && item('task-2', <><span className={`no-s${patchId ? ' done' : ''}`}>{patchId ? '✓' : '2'}</span> Merge patch</>)}
        {scan && item('task-3', <><span className={`no-s${mergedCurrent ? ' done' : ''}`}>{mergedCurrent ? '✓' : '3'}</span> One mod instead of {withPatch.length}</>)}
        {scan && item('task-4', <><span className={`no-s${written || mainUpToDate ? ' done' : ''}`}>{written || mainUpToDate ? '✓' : '4'}</span> Into the launcher</>)}
        {updatesShown && <div className="side-action"><button className="btn wide" disabled={!!upd?.busy} onClick={() => void updateAll()}>{upd?.busy ?? 'Update everything'}</button></div>}
      </nav>
      <div className="col-main page review">
      <header className="page-head">
        <span className="eyebrow">Step 4 of 4 · Install &amp; play</span>
        <h1 className="page-title">Four things, then you play</h1>
        <p className="page-lead">Close the game and the Paradox launcher first. The app does each step for you; where it needs you, it says so.</p>
      </header>
      {!scan && <p className="needs-you">The game was not found on this PC – the app can only put a playset together once it finds Stellaris.</p>}
      {scan && patchHeld && (
        <p className="needs-you">
          Your game is Stellaris {installedGame}; this app's catalog and the merge patch are made for {catalog.game.version}. Until you go
          back to {catalog.game.version} (Steam → Stellaris → Properties → Betas) or a new version of the app checks the mods against{' '}
          {installedGame}, many mods may not work, and the merge patch is not written again on its own.
        </p>
      )}
      {scan && (patchNeeds || mergedNeeds || mainNeeds || mergedSetNeeds || upd) && (
        <div id="task-upd" className="update-box">
          <div className="task-head">
            <span className="task-no now">↻</span>
            <span className="task-text">
              <strong>{upd && !upd.busy && !upd.error ? 'Updated' : 'Updates for what you made before'}</strong>
              <span className="muted">The app updates them where they are – the same folders, the same launcher playsets – so nothing has to be made again by hand.</span>
            </span>
          </div>
          {!(upd && !upd.busy && !upd.error) && (
            <ul className="update-list">
              {patchNeeds && <li><strong>Merge patch</strong> <span className="muted small">– {patchOld ? 'written by an older version of the app: on Stellaris 4.6 it can make solar systems disappear (guardians, precursors, fallen empires)' : patchStale ? 'your playset changed since it was written' : `updated since it was written: ${patchChanged.slice(0, 4).join(', ')}${patchChanged.length > 4 ? ` and ${patchChanged.length - 4} more` : ''}`}</span></li>}
              {(mergedNeeds || (patchNeeds && mergedThere)) && <li><strong>One mod instead of {withPatch.length}</strong> <span className="muted small">– {patchNeeds ? 'built again after the merge patch' : !mergedCurrent ? 'your playset changed since it was built' : `${mergedDiff!.mods.length ? `updated since it was built: ${mergedDiff!.mods.slice(0, 4).join(', ')}` : 'files were removed from your mods'}`}</span></li>}
              {mainNeeds && <li><strong>Launcher playset "{mainTarget!.name}"</strong> <span className="muted small">– {mainTarget!.name !== playsetName ? `becomes "${playsetName}"` : 'its mods are not those of your playset any more'}</span></li>}
              {(mergedSetNeeds) && <li><strong>Launcher playset "{mergedTarget!.name}"</strong> <span className="muted small">– points at another merged mod</span></li>}
            </ul>
          )}
          {patchWanted && patchHeld && !upd && <p className="muted small task-note">The merge patch stays as it is: it is made for Stellaris {catalog.game.version}, your game is {installedGame} (step 2 can still write it if you want).</p>}
          {getN > 0 && !upd && <p className="warn-text small task-note">{getN} mod{getN > 1 ? 's are' : ' is'} still to get (step 1) – get them first, so the update takes them in.</p>}
          {(mainNeeds || mergedSetNeeds) && !(upd && !upd.busy && !upd.error) && (
            <div className="update-choice">
              <label className="check"><input type="radio" name="upd-launcher" checked={updReplace} onChange={() => setUpdReplace(true)} /> Replace the launcher playsets the app made – same names, your other playsets stay as they are</label>
              <label className="check"><input type="radio" name="upd-launcher" checked={!updReplace} onChange={() => setUpdReplace(false)} /> Keep them and create new ones next to them</label>
            </div>
          )}
          {upd?.done.map((d, i) => <p key={i} className="good-text small task-note">✓ {d}</p>)}
          {upd?.error && <p className="bad-text task-note">{upd.error}</p>}
          {!(upd && !upd.busy && !upd.error) && (
            <div className="task-actions">
              <button className="btn primary" disabled={!!upd?.busy} onClick={() => void updateAll()}>{upd?.busy ?? 'Update everything'}</button>
              <span className="muted small">close the game and the launcher first</span>
            </div>
          )}
        </div>
      )}
      {scan && (
        <ol className="tasks">
          <li id="task-1" className="task">
            <div className="task-head">
              <span className={`task-no${getN || choose.length || needLogin ? ' now' : ' done'}`}>{getN || choose.length || needLogin ? '1' : '✓'}</span>
              <span className="task-text">
                <strong>Get the mods</strong>
                <span className="muted">{getN ? [missing && `${missing} not on your PC yet`, olderN && `${olderN} in an older copy`].filter(Boolean).join(', ') + ` – ${[wsMissing.length && `${wsMissing.length} from the Steam Workshop`, llMissing.length && `${llMissing.length} from LoversLab`].filter(Boolean).join(', ')}.` : `Every mod of the playset is on your PC (${resolved.entries.length}).`}</span>
              </span>
            </div>
            {newerCopies.length > 0 && (
              <p className="warn-text small task-note">
                {newerCopies.length} of your mods {newerCopies.length > 1 ? 'were' : 'was'} already updated for a newer Stellaris than {catalog.game.version}: {newerCopies.slice(0, 6).join(', ')}{newerCopies.length > 6 ? ` and ${newerCopies.length - 6} more` : ''}.
                {' '}{patchHeld ? 'That fits your game.' : `On ${catalog.game.version} such a copy may not work – the catalog checked the version before it.`}
              </p>
            )}
            {(wsMissing.length > 0 || llMissing.length > 0) && (
              <div className="task-actions">
                {wsMissing.length > 0 && (steamRunning
                  ? (() => {
                      const ph = wsMissing.map((m) => steamPhase[wsIdOf(m)] ?? '')
                      const ready = ph.filter((s) => s === 'installed').length, loading = ph.filter((s) => s.startsWith('downloading')).length
                      return <span className="busy">Steam: {ready} of {wsMissing.length} downloaded{loading ? `, ${loading} downloading` : ''}… <button className="btn small" onClick={() => void window.api.stopSubscribing()}>Stop</button></span>
                    })()
                  : <button className="btn primary" onClick={() => void subscribeAll()}>Subscribe to {wsMissing.length} on Steam</button>)}
                {llMissing.length > 0 && !needLogin && <button className={wsMissing.length ? 'btn' : 'btn primary'} disabled={llRunning} onClick={() => void installAll()}>{llRunning ? 'Installing…' : `Install ${llMissing.length} from LoversLab`}</button>}
              </div>
            )}
            {wsMissing.length > 0 && <p className="muted small task-note">Steam must be running and logged in to the account that owns Stellaris. While it downloads, Steam shows Stellaris as running.</p>}
            {steamError && <p className="needs-you">{steamError}</p>}
            {needLogin && <div className="needs-you task-needs"><span><strong>Needs you:</strong> log in to LoversLab once – downloads need your account. Tick "Remember me"; then the app goes on by itself.</span><button className="btn small" onClick={() => void login()}>Log in</button></div>}
            {(choose.length > 0 || manual.length > 0 || Object.keys(steamFailed).length > 0 || Object.values(llError).some(Boolean)) && (
              <div className="needs-you task-needs">
                <strong>Needs you</strong>
                {choose.map((c) => (
                  <div key={c.id} className="needs-item">
                    <span>{name(c.id)}: the page has several files and the catalog does not say which one is the mod – pick one:</span>
                    <span>{c.files.map((f) => <button key={f.url} className="btn small" onClick={() => { setChoose((l) => l.filter((x) => x.id !== c.id)); void installLl(c.id, f.url) }}>{f.name}{f.size ? ` (${f.size})` : ''}</button>)}</span>
                  </div>
                ))}
                {Object.entries(steamFailed).filter(([sid]) => wsMissing.some((x) => wsIdOf(x) === sid)).map(([sid, err]) => { const m = wsMissing.find((x) => wsIdOf(x) === sid); const url = `https://steamcommunity.com/sharedfiles/filedetails/?id=${sid}`; const inSteam = `steam://url/CommunityFilePage/${sid}`; return (
                  <div key={sid} className="needs-item">{m?.name ?? sid}: {err} – <a href={inSteam} onClick={open_(inSteam)}>open it in Steam</a> (subscribe there) · <a href={url} onClick={open_(url)}>web page</a></div>
                ) })}
                {Object.entries(llError).filter(([, v]) => v).map(([id, v]) => { const st = states[resolved.entries.findIndex((e) => e.mod.id === id)]; return (
                  <div key={id} className="needs-item">{name(id)}: {v}{st?.url && <> – <a href={st.url} onClick={open_(st.url)}>get it from its page</a></>}</div>
                ) })}
                {manual.map((e) => { const st = states[resolved.entries.indexOf(e)]; return (
                  <div key={e.mod.id} className="needs-item">{e.mod.name}: the app cannot fetch it{st?.url ? <> – <a href={st.url} onClick={open_(st.url)}>get it by hand</a></> : ' – it is not installed'}.</div>
                ) })}
              </div>
            )}
            {getN > 0 && (
              <details className="more task-list">
                <summary>Which mods ({getN})</summary>
                <ul className="get-list">
                  {resolved.entries.map((e, i) => states[i].ok ? null : (
                    <li key={e.mod.id}>
                      <ModName mod={e.mod} strong={false} />
                      <span className="muted small">{states[i].text}</span>
                      {llError[e.mod.id] && <span className="bad-text small" title={llError[e.mod.id]}>install failed</span>}
                      {llPhase[e.mod.id]
                        ? <span className="install busy">{llPhase[e.mod.id]}</span>
                        : e.mod.sources.some((s) => s.site === 'loverslab')
                          ? <button className="btn small" onClick={() => void installLl(e.mod.id)}>{states[i].older ? 'Install current' : 'Install'}</button>
                          : e.mod.sources[0]?.site === 'workshop'
                            ? <span className={steamFailed[wsIdOf(e.mod)] ? 'bad-text small' : steamPhase[wsIdOf(e.mod)] ? 'busy small' : 'muted small'}>{steamFailed[wsIdOf(e.mod)] ?? steamPhase[wsIdOf(e.mod)] ?? 'to subscribe'}</span>
                            : null}
                      {states[i].url && <a className="small" href={states[i].url} onClick={open_(states[i].url!)}>page</a>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <OwnLocalMods catalog={catalog} scan={scan} picked={picked} setPicked={setPicked} kept={kept} setKept={setKept} inPlayset={new Set(resolved.entries.map((e) => e.mod.id))} />
          </li>

          <li id="task-2" className="task">
            <div className="task-head">
              <span className={`task-no${patchId ? ' done' : ''}`}>{patchId ? '✓' : '2'}</span>
              <span className="task-text">
                <strong>Merge patch <span className="tag-inline good">recommended</span></strong>
                <span className="muted">Combines what your mods change differently in the same game objects, so one mod does not silently undo another. Nothing has to be chosen.</span>
              </span>
            </div>
            {patchOld && !patchHeld && <p className="warn-text small task-note">This merge patch was written by an older version of the app. On Stellaris 4.6 such a patch can make solar systems disappear (guardians, precursors, fallen empires) – update it. A game you started with it keeps the galaxy it has.</p>}
            {patchStale && <p className="warn-text small task-note">Your playset changed since the merge patch was written – update it; until then it is left out of the launcher playset.</p>}
            <MergeBox ids={playsetIds} playsetName={patchName} update={patchWanted} held={patchHeld ? installedGame : undefined} target={catalog.game.version} onWritten={async (id) => { await onRescan?.(); setPatch({ id, made, at: Date.now(), name: patchName, v: PATCH_FORMAT }) }} />
            <UpdatedSince names={patchChanged} what="the merge patch was written" again="update it" />
          </li>

          <li id="task-3" className="task">
            <MergedModBox ids={withPatch} hasPatch={!!patchId} playsetName={playsetName} folderName={mergedName} onRescan={onRescan} state={merged} setState={setMerged} there={mergedThere} current={mergedCurrent} diff={mergedDiff}
              sets={madeSets} into={mergedInto} setInto={setMergedChoice} target={mergedTarget} onLauncher={(id) => setRec({ ...rec, merged: id })} />
          </li>

          <li id="task-4" className="task">
            <div className="task-head">
              <span className={`task-no${written || mainUpToDate ? ' done' : ''}`}>{written || mainUpToDate ? '✓' : '4'}</span>
              <span className="task-text">
                <strong>Into the Paradox launcher</strong>
                <span className="muted">Puts your playset into the launcher in this order{patchId ? ', the merge patch last' : ''} – as a new playset, or in place of one the app made before. Your own playsets are never changed, and the launcher's database is backed up first.</span>
              </span>
            </div>
            {(missing > 0 || olderN > 0) && <p className="warn-text small task-note">{[missing && `${missing} mod${missing > 1 ? 's are' : ' is'} not installed yet and would be left out`, olderN && `${olderN} would go in with an older copy`].filter(Boolean).join('; ')} – get them first (step 1).</p>}
            {mainUpToDate && !written && <p className="good-text small task-note">"{mainTarget!.name}" in the launcher is your playset as it is now.</p>}
            <div className="task-actions">
              <label className="field"><span className="muted small">Name</span><input value={playsetName} onChange={(e) => setPlaysetName(e.target.value)} aria-label="Name of the playset" /></label>
              <LauncherChoice sets={madeSets} value={mainInto} onChange={setMainChoice} />
              <button className="btn primary" disabled={writing || !playsetName.trim()} onClick={writeToLauncher}>{writing ? 'Writing…' : mainInto === 'new' ? 'Create the playset' : 'Update the playset'}</button>
            </div>
            {mainInto === 'new' && madeSets.some((p) => p.name === playsetName.trim()) && <p className="muted small task-note">A playset the app made is called "{playsetName.trim()}" already – the new one would get "(2)". Choose "Update" to reuse the name.</p>}
            {mainInto === 'new' && !madeSets.some((p) => p.name === playsetName.trim()) && (scan.playsets ?? []).some((p) => p.name === playsetName.trim()) && <p className="muted small task-note">One of your own playsets is called "{playsetName.trim()}" – the new one gets "(2)"; the app does not change your own playsets.</p>}
            {written && (
              <p className="good-text task-note">
                {written.replaced ? 'Updated' : 'Created'} "{written.name}" with {written.written} mods. Open the Paradox launcher and choose it under Playsets.
                {written.missing.length > 0 && <span className="warn-text"> Left out (not installed): {written.missing.join(', ')}.</span>}
                {(written.unseen?.length ?? 0) > 0 && <span className="warn-text"> Left out because the launcher has not seen them yet: {written.unseen!.join(', ')} – start the Paradox launcher once (it registers new Workshop mods), close it, and create the playset again.</span>}
                <span className="muted small"> Backup of the launcher database: {written.backup}</span>
              </p>
            )}
            {writeError && <p className="bad-text task-note">{writeError}</p>}
          </li>
        </ol>
      )}
      <div className="play-hint">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>
        <span>Then open the Paradox launcher, pick <strong>{written?.name ?? playsetName}</strong> and play.</span>
      </div>
      </div>
      <aside className="col-right install-right">
        <div className="kicker">Now downloading</div>
        {busy.length
          ? busy.map(({ mod: m, phase }) => <div key={m.id} className="mrow">{m.images?.[0] ? <img className="th" src={m.images[0]} alt="" referrerPolicy="no-referrer" /> : <span className="th" />}<div className="grow"><div className="small">{m.name}</div><div className="bar"><i style={{ width: `${pct(phase)}%` }} /></div><span className="st">{phase}</span></div></div>)
          : <p className="muted small">{getN ? 'Nothing right now – step 1 gets the mods.' : 'Every mod of your playset is on your PC.'}</p>}
        <SupportCreators mods={resolved.entries.map((e) => e.mod)} />
        <OtherApps />
      </aside>
    </div>
  )
}

/** A suggestion's first sentence of what it does (its summary), so a list of names does not read as "you need all of these". */
function WhatItDoes({ mod }: { mod: Mod }) {
  // Workshop summaries carry markup leftovers: "## Heading", "<note>", "✔️"
  const s = (mod.summary ?? '').replace(/#+\s*/g, '').replace(/<[^>]*>/g, ' ').replace(/[✔✅❌⭐️]/gu, '').replace(/\s+/g, ' ').trim()
  if (!s) return null
  // the first sentence that says what the mod does – not an apology, an advert, a version or load-order note
  const JUNK = /^(sorry|check out|please|thanks?|credits?|updated? (to|for)|for \d|compatible with stellaris|(it )?(does )?requires?\b|load (it )?(after|before|order)|put (it )?at|subscribe|if you (like|enjoy)|join|note:|warning)/i
  const sentences = s.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean)
  const useful = sentences.map((x) => x.replace(/^(for \d[\d.x*]*\s*)/i, '')).find((x) => x.length >= 20 && !JUNK.test(x) && !/^it does require/i.test(x))
  if (!useful) return null
  const first = useful
  return <span className="sugg-why muted small">{first.length > 170 ? `${first.slice(0, 167)}…` : first}</span>
}

function Suggestions({ title, mods, patches, toggle, name, forIn, open = false }: { title: string; mods: Mod[]; patches: string[]; toggle: (id: string) => void; name: (id: string) => string; forIn: (m: Mod) => string[]; open?: boolean }) {
  if (!mods.length) return null
  return (
    <details className="suggestions" open={open}>
      <summary>{title} ({mods.length})</summary>
      <ul>
        {mods.map((m) => (
          <li key={m.id}>
            <label className="check">
              <input type="checkbox" checked={patches.includes(m.id)} onChange={() => toggle(m.id)} />
              <span><ModName mod={m} /> <span className="muted">for {(forIn(m).length ? forIn(m) : forWhat(m)).map(name).join(' + ')}</span><WhatItDoes mod={m} /></span>
            </label>
            <VerdictBadge kind={m.verdict?.kind} />
          </li>
        ))}
      </ul>
    </details>
  )
}

/** A LoversLab mod's choice of file: the variant (file name; default the catalog's main file) and extras. */
export interface FileChoice { file?: string; extras?: string[] }

const fileLabel = (f: string) => f.replace(/\.(zip|rar|7z)$/i, '').replace(/^\d{6,}_/, '')

/** On a card: which variant of the mod to install, and which extras from the same page. */
function FilePicker({ mod, choice, setChoice }: { mod: Mod; choice?: FileChoice; setChoice: (c: FileChoice) => void }) {
  const d = mod.download!
  const extras = choice?.extras ?? []
  return (
    <div className="file-picker" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {d.alternatives?.length ? (
        <label className="small">Version{' '}
          <select value={choice?.file ?? d.file} onChange={(e) => setChoice({ ...choice, file: e.target.value === d.file ? undefined : e.target.value })}>
            {[{ file: d.file, size: d.size }, ...d.alternatives].map((f) => <option key={f.file} value={f.file}>{fileLabel(f.file)}</option>)}
          </select>
        </label>
      ) : null}
      {d.extras?.length ? (
        <details className="small">
          <summary>{extras.length ? `${extras.length} extra${extras.length > 1 ? 's' : ''} chosen` : `${d.extras.length} optional extra${d.extras.length > 1 ? 's' : ''}`}</summary>
          {d.extras.map((f) => (
            <label key={f.file} className="check small">
              <input type="checkbox" checked={extras.includes(f.file)} onChange={() => setChoice({ ...choice, extras: extras.includes(f.file) ? extras.filter((x) => x !== f.file) : [...extras, f.file] })} />
              {fileLabel(f.file)} <span className="muted">{f.size?.split('/')[0]}</span>
            </label>
          ))}
        </details>
      ) : null}
    </div>
  )
}

/** All pictures of a mod, large; arrows and the keyboard (←, →, Esc) move through them. */
function Lightbox({ title, images, start, close }: { title: string; images: string[]; start: number; close: () => void }) {
  const [i, setI] = useState(start)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowRight') setI((x) => (x + 1) % images.length)
      if (e.key === 'ArrowLeft') setI((x) => (x - 1 + images.length) % images.length)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [images.length, close])
  // drawn at the top of the page (a portal), not inside the card: the card's picture styles and clicks stay out of it
  return createPortal(
    <div className="lightbox" role="dialog" aria-label={title} onClick={(e) => { e.stopPropagation(); close() }}>
      <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-head"><strong>{title}</strong><span className="muted">{i + 1} / {images.length}</span><button className="btn small" onClick={close}>Close</button></div>
        <div className="lightbox-img">
          {images.length > 1 && <button className="gal-btn prev" aria-label="Previous picture" onClick={() => setI((x) => (x - 1 + images.length) % images.length)}>‹</button>}
          <img src={images[i]} alt="" referrerPolicy="no-referrer" />
          {images.length > 1 && <button className="gal-btn next" aria-label="Next picture" onClick={() => setI((x) => (x + 1) % images.length)}>›</button>}
        </div>
        {images.length > 1 && (
          <div className="lightbox-thumbs">
            {images.map((u, k) => <img key={u} src={u} alt="" referrerPolicy="no-referrer" className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

/**
 * The merge patch for the playset: game objects several mods change differently are combined into a small mod that the
 * game uses instead; where the mods contradict each other the player picks a version (or leaves it to the load order).
 */
function MergeBox({ ids, playsetName, update, held, target, onWritten }: { ids: string[]; playsetName: string; update?: boolean; held?: string; target: string; onWritten: (modId: string) => Promise<void> }) {
  // held: the installed game is a newer version than the catalog's – the patch is written only when the player says so
  const [anyway, setAnyway] = useState(false)
  const [plan, setPlan] = useState<MergePlan>()
  const [busy, setBusy] = useState<string>()
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [error, setError] = useState<string>()
  const [written, setWritten] = useState<MergeWriteResult>()
  const [choices, setChoices] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem('mergeChoices') ?? '{}') } catch { return {} } })
  useEffect(() => { try { localStorage.setItem('mergeChoices', JSON.stringify(choices)) } catch { /* not kept */ } }, [choices])
  useEffect(() => window.api.onMergeProgress(setProgress), [])
  const [folder, setFolder] = useState<string>()
  const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const make = async () => {
    setBusy('Reading your game and mods…'); setError(undefined); setWritten(undefined)
    try { setPlan(await window.api.mergePlan(ids, {})) } catch (e) { setError(clean(e)) } finally { setBusy(undefined); setProgress(undefined) }
  }
  const write = async () => {
    setBusy('Writing the patch…'); setError(undefined)
    try {
      const r = await window.api.mergeWrite(ids, choices, playsetName, anyway)
      setWritten(r)
      await onWritten(r.modId)
    } catch (e) { setError(clean(e)) } finally { setBusy(undefined); setProgress(undefined) }
  }
  const decisions = plan?.decisions ?? []
  // worth a look: real contradictions and objects a check held back (both stay with the load order unless the player
  // picks a version); everything else was decided automatically and is folded away (2026-11-18: 409 choices at once read
  // as "you have to decide all of these")
  const LOOK = ['conflict', 'held back by a check']
  const attention = decisions.filter((d) => LOOK.includes(d.outcome))
  const rest = decisions.filter((d) => !LOOK.includes(d.outcome))
  const shown = rest.filter((d) => !folder || d.folder === folder)
  const folders = [...new Set(rest.map((d) => d.folder))].sort()
  const decided = decisions.filter((d) => choices[d.key]).length
  // "prefer this mod": its version wherever it is one of the contradicting ones (single choices made before stay)
  const modsInConflicts = [...new Map(decisions.flatMap((d) => d.versions.mods.map((m) => [m.id, m.label] as [string, string]))).entries()]
    .map(([id, label]) => ({ id, label, n: decisions.filter((d) => d.versions.mods.some((m) => m.id === id)).length })).sort((a, b) => b.n - a.n)
  const prefer = (id: string) => setChoices((c) => { const n = { ...c }; for (const d of decisions) if (!n[d.key] && d.versions.mods.some((m) => m.id === id)) n[d.key] = id; return n })
  const s = plan?.summary ?? {}
  const auto = decisions.filter((d) => d.outcome === 'merged').length
  // pairs of mods that contradict each other in many objects: usually alternatives (two versions, two overhauls)
  const heavy = (() => {
    const n = new Map<string, { a: { id: string; label: string }; b: { id: string; label: string }; count: number }>()
    for (const d of decisions.filter((x) => x.outcome === 'conflict' || x.detail?.includes('contradict each other') || (x.outcome === 'left to load order' && x.detail?.includes('alternatives')))) {
      const ms = d.versions.mods
      for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
        const [a, b] = [ms[i], ms[j]].sort((x, y) => x.id.localeCompare(y.id))
        const k = `${a.id}|${b.id}`
        n.set(k, { a, b, count: (n.get(k)?.count ?? 0) + 1 })
      }
    }
    return [...n.values()].filter((p) => p.count >= 50).sort((x, y) => y.count - x.count).slice(0, 5)
  })()
  const intended = (s['left to patch'] ?? 0) + (s['left to add-on'] ?? 0)
  if (held && !anyway) return (
    <div className="task-body">
      <p className="warn-text small">
        On hold: your game is Stellaris {held}, the merge patch is made for {target}. Its rules, its repairs and what it knows about
        older game versions are for {target}; against {held} it may combine your mods' old versions with the new game's objects.
      </p>
      <div className="task-actions">
        <button className="btn" onClick={() => setAnyway(true)}>Write it anyway</button>
        <span className="muted small">not checked for {held} – go back to {target} instead, or wait for a new version of the app</span>
      </div>
    </div>
  )
  return (
    <div className="task-body">
      {held && <p className="warn-text small">Made for Stellaris {target} – your game is {held}. Not checked for it.</p>}
      {!plan && (
        <div className="task-actions">
          {/* an update writes the patch again in its folder, with the choices made before – no need to look at it first */}
          {update && <button className="btn primary" disabled={!!busy || ids.length < 2} onClick={() => void write()}>{busy ?? 'Update the merge patch'}</button>}
          <button className="btn" disabled={!!busy || ids.length < 2} onClick={() => void make()}>{busy && !update ? busy : update ? 'Look at it first' : 'Look for objects to merge'}</button>
          <span className="muted small">reads your installed copies – nothing is changed in them</span>
        </div>
      )}
      {!plan && written && <p className="good-text small">Updated "{written.folder}" ({written.objects} objects in {written.files} files).</p>}
      {busy && progress && <span className="muted small"> {progress.done} / {progress.total}</span>}
      {error && <p className="bad-text">{error}</p>}
      {plan && (
        <>
          {plan.problems.map((p, i) => <p key={i} className="warn-text small">{p}</p>)}
          <p>
            {plan.objects} game objects are changed differently by two or more of your {plan.mods} mods:{' '}
            <strong>{s.merged ?? 0} combined</strong>{auto > 0 && <> ({auto} of them without a version that is outdated or broke a check)</>},{' '}
            <strong>{(s.conflict ?? 0) + (s.chosen ?? 0) + (s['held back by a check'] ?? 0)} contradict each other or did not pass the checks</strong>
            {(s.restored ?? 0) > 0 && <>, {s.restored} put back that the game no longer used (a replaced file, or an unchanged copy read later)</>}
            {intended > 0 && <>, {intended} left to a patch or add-on that overrides on purpose</>}
            {(s['two versions of one mod'] ?? 0) > 0 && <>, {s['two versions of one mod']} two versions of one mod</>}
            {(s['broke in a launch test'] ?? 0) > 0 && <>, {s['broke in a launch test']} left out because combining them gave errors in our tests</>}.
          </p>
          {plan.repairs.mods > 0 && (
            <details className="suggestions">
              <summary>Repairs for {plan.repairs.mods} mod{plan.repairs.mods > 1 ? 's' : ''}: names the game renamed since they were made and files it no longer reads ({plan.repairs.rules.reduce((n, r) => n + r.places, 0)} places in {plan.repairs.files} files)</summary>
              <ul>{plan.repairs.rules.map((r) => <li key={r.id}><strong>{r.places}</strong> in {r.mods} mod{r.mods > 1 ? 's' : ''} – <span className="muted small">{r.why}</span></li>)}</ul>
              <p className="muted small">Only 1:1 renames are repaired; mods that rely on removed mechanics still need their authors. The repaired files go into the same patch.</p>
            </details>
          )}
          {plan.texts.keys > 0 && (
            <details className="suggestions">
              <summary>{plan.texts.keys} texts put back that would show as bare keys</summary>
              <ul>{plan.texts.files.map((f, i) => <li key={i}><strong>{f.keys}</strong> of {f.of} ({f.language}) – <span className="muted small">{f.replacedBy} ships its own {f.file.slice(f.file.lastIndexOf('/') + 1)}, which replaces the whole file and lacks them</span></li>)}</ul>
            </details>
          )}
          {heavy.length > 0 && (
            <div className="issues">
              {heavy.map((p) => (
                <p key={`${p.a.id}|${p.b.id}`} className="warn-text small">
                  {p.a.label} and {p.b.label} contradict each other in {p.count} game objects. Mods that clash this much are usually alternatives
                  (two versions of one mod, or two overhauls) – keep only one of them, or prefer one:{' '}
                  <button className="btn small" onClick={() => prefer(p.a.id)}>{p.a.label}</button>{' '}
                  <button className="btn small" onClick={() => prefer(p.b.id)}>{p.b.label}</button>
                </p>
              ))}
            </div>
          )}
          <p className="good-text">You do not have to choose anything: where mods contradict each other, the patch keeps what the game would use anyway
            (the load order) and combines the rest. Write it as it is, or look at the points below first.</p>
          <p>
            <button className="btn primary" disabled={!!busy} onClick={() => void write()}>{busy ?? (written ? 'Write the patch again' : 'Write the patch')}</button>
            {decided > 0 && <span className="muted small"> with {decided} choice{decided > 1 ? 's' : ''} of yours</span>}
          </p>
          {attention.length > 0 && (
            <details className="suggestions">
              <summary>Worth a look: {attention.length} object{attention.length > 1 ? 's' : ''} where mods contradict each other or a check held the combination back</summary>
              <p className="muted small">Without a choice the load order decides, as in the game without a patch. Pick a mod's version only if you know you want it (Compare shows them side by side).</p>
              <ul className="merge-list">
                {attention.map((d) => <MergeChoice key={d.key} d={d} choice={choices[d.key]} set={(v) => setChoices((c) => { const n = { ...c }; if (v) n[d.key] = v; else delete n[d.key]; return n })} />)}
              </ul>
            </details>
          )}
          {rest.length > 0 && (
            <details className="suggestions">
              <summary>Decided automatically: {rest.length} more – change only if you want another mod's version</summary>
              <div className="filters">
                <span className="muted small">Prefer one mod wherever it is involved:</span>
                <select value="" onChange={(e) => e.target.value && prefer(e.target.value)} aria-label="Prefer a mod">
                  <option value="">choose a mod…</option>
                  {modsInConflicts.map((m) => <option key={m.id} value={m.id}>{m.label} ({m.n})</option>)}
                </select>
                <button className="btn small" onClick={() => setChoices({})}>Clear choices</button>
                <select value={folder ?? ''} onChange={(e) => setFolder(e.target.value || undefined)} aria-label="Folder">
                  <option value="">all folders ({rest.length})</option>
                  {folders.map((f) => <option key={f} value={f}>{f} ({rest.filter((d) => d.folder === f).length})</option>)}
                </select>
              </div>
              <ul className="merge-list">
                {shown.slice(0, 200).map((d) => <MergeChoice key={d.key} d={d} choice={choices[d.key]} set={(v) => setChoices((c) => { const n = { ...c }; if (v) n[d.key] = v; else delete n[d.key]; return n })} />)}
              </ul>
              {shown.length > 200 && <p className="muted small">Showing 200 of {shown.length} – pick a folder to see the others.</p>}
            </details>
          )}
          <p><button className="btn" disabled={!!busy} onClick={() => void make()}>Read your mods again</button></p>
          {written && (
            <p className="good-text">
              Wrote "{written.folder}" ({written.objects} objects in {written.files} files{written.parseErrors ? `, ${written.parseErrors} read-back problems` : ''}) into your Stellaris mod folder.
              It goes last when you create the playset below.
            </p>
          )}
        </>
      )}
    </div>
  )
}

/**
 * One mod instead of many (2026-11-18, the maintainer merged with Irony Mod Manager for faster loading; Irony's merge was
 * exactly the files the game reads). Built from the installed mods in load order – the merge patch last –, as hard links
 * where possible; out of date as soon as the list changes. A launcher playset with only this mod is the one to play.
 */
function MergedModBox({ ids, hasPatch, playsetName, folderName, onRescan, state, setState, there, current, diff, sets, into, setInto, target, onLauncher }: {
  ids: string[]; hasPatch: boolean; playsetName: string; folderName: string; onRescan?: () => Promise<void>; state?: MergedState; setState: (s?: MergedState) => void
  there: boolean; current: boolean; diff?: MergedModCheck; sets: Scan['playsets']; into: string; setInto: (v: string) => void; target?: Scan['playsets'][number]; onLauncher: (playsetId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [error, setError] = useState<string>()
  const [ask, setAsk] = useState<MergedModAsk['ask']>()
  const [written, setWritten] = useState<WritePlaysetResult>()
  useEffect(() => window.api.onMergedModProgress(setProgress), [])
  const made = ids.join('|')
  const differs = diff ? diff.changed + diff.missing + diff.extra : 0
  const stale = there && (!current || differs > 0)
  // the launcher playset with only the merged mod: up to date when it holds exactly this merged mod
  const setUpToDate = !!target && !!state && current && into === target.id && sameMods(target, [state.id]) && target.name === `${playsetName} (merged)`
  const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0)} GB`
  const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const build = async (confirmed = false) => {
    setBusy(true); setError(undefined); setWritten(undefined); setProgress(undefined); setAsk(undefined)
    try {
      // built again in the folder it was built in (the name it was first made with)
      const r = await window.api.buildMergedMod(ids, there ? folderName : playsetName, confirmed)
      if ('ask' in r) { setAsk(r.ask); return }
      setState({ id: r.modId, made, files: r.files, linked: r.linked, copied: r.copied, copiedBytes: r.copiedBytes, at: Date.now(), name: there ? folderName : playsetName })
      await onRescan?.()
    } catch (e) { setError(clean(e)) } finally { setBusy(false) }
  }
  const toLauncher = async () => {
    setBusy(true); setError(undefined)
    try {
      const r = await window.api.writePlayset(`${playsetName} (merged)`, [state!.id], into === 'new' ? undefined : into)
      setWritten(r); onLauncher(r.playsetId)
      await onRescan?.()
    } catch (e) { setError(clean(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <div className="task-head">
        <span className={`task-no${current && !differs ? ' done' : ''}`}>{current && !differs ? '✓' : '3'}</span>
        <span className="task-text">
          <strong>One mod instead of {ids.length} <span className="tag-inline">optional</span></strong>
          <span className="muted">The game loads one mod instead of {ids.length} and reaches the menu much faster – the files the game would read, like Irony Mod Manager's merge, as links that take no extra space. {hasPatch ? 'The merge patch goes in last.' : 'Write the merge patch first if you want it in.'}</span>
        </span>
      </div>
      {state && there && !current && <p className="warn-text small">Your playset or the merge patch changed since the merged mod was built – update it.</p>}
      {current && differs > 0 && (
        <p className="warn-text small">
          {diff!.mods.length ? <>Updated since the merged mod was built: {diff!.mods.slice(0, 5).join(', ')}{diff!.mods.length > 5 ? ` and ${diff!.mods.length - 5} more` : ''}</> : <>Files were removed from your mods since the merged mod was built</>}
          {' '}({differs.toLocaleString()} file{differs > 1 ? 's' : ''} differ) – update it.
        </p>
      )}
      {ask && (
        <div className="needs-you">
          {ask.synced && !ask.syncthing && <p className="small">Your Stellaris folder is inside {ask.synced}: the merged mod ({gb(ask.bytes)}) would be uploaded there. Take the "mod" folder out of the sync first, or do without the merged mod.</p>}
          {ask.syncthing && (
            <p className="small">
              Syncthing syncs your Stellaris folder ({ask.syncthing.root}): it would read the whole merged mod and send {gb(ask.bytes)} to your other devices, and it renames some file names.
              To keep merged mods out for good, add this to the folder's ignore patterns in Syncthing (a filter rule in UGREEN's SyncSpace, or a line in <code>{ask.syncthing.root}\.stignore</code>):{' '}
              <code>{ask.syncthing.ignore}</code>{' '}
              <button className="btn small" onClick={() => void navigator.clipboard.writeText(ask.syncthing!.ignore)}>Copy</button>
              {' '}Once it is there, the app no longer asks. Pausing Syncthing only while building is not enough – it sends the files when it runs again.
            </p>
          )}
          {ask.copyBytes > 0 && <p className="small">Your mods are on another drive than your Stellaris folder (or that drive cannot link files), so {gb(ask.copyBytes)} must be copied there{ask.freeBytes ? ` – ${gb(ask.freeBytes)} are free` : ''}. That takes a few minutes.</p>}
          <p><button className="btn" disabled={busy} onClick={() => void build(true)}>Build it anyway</button> <button className="btn" onClick={() => setAsk(undefined)}>Not now</button></p>
        </div>
      )}
      <div className="task-actions">
        <button className={stale ? 'btn primary' : 'btn'} disabled={busy || ids.length < 2} onClick={() => void build()}>{busy && !written ? (progress ? `Building… ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} files` : 'Building…') : stale ? 'Update it' : current ? 'Build it again' : 'Build it'}</button>
        <span className="muted small">close the game first</span>
      </div>
      {current && (
        <div className="task-actions">
          <LauncherChoice sets={sets} value={into} onChange={setInto} />
          <button className="btn" disabled={busy} onClick={() => void toLauncher()}>{into === 'new' ? 'Create a playset with only the merged mod' : 'Update that playset'}</button>
          {setUpToDate && !written && <span className="good-text small">✓ "{target!.name}" holds this merged mod</span>}
        </div>
      )}
      {current && (
        <p className="good-text small">
          Built: {state!.files.toLocaleString()} files ({state!.linked.toLocaleString()} as links{state!.copied ? `, ${state!.copied.toLocaleString()} copied – ${gb(state!.copiedBytes ?? 0)}` : ''}), each checked against the mod it comes from.
          {diff && !differs && ' It is what the game would read from your mods right now.'}
          <span className="muted"> A playset you created with it before uses the new build – no need to create it again.</span>
        </p>
      )}
      {written && <p className="good-text">{written.replaced ? 'Updated' : 'Created'} "{written.name}" with the merged mod. Choose it in the Paradox launcher. <span className="muted small">Backup of the launcher database: {written.backup}</span></p>}
      {error && <p className="bad-text">{error}</p>}
    </>
  )
}

/** The merged mod built last: the mod, the list it was built from, what it holds, the name its folder was made with. */
type MergedState = { id: string; made: string; files: number; linked: number; copied?: number; copiedBytes?: number; at?: number; name?: string }

/** Where a launcher playset goes: in place of one the app made before (named in the list), or a new one. */
function LauncherChoice({ sets, value, onChange }: { sets: Scan['playsets']; value: string; onChange: (v: string) => void }) {
  if (!sets.length) return null
  return (
    <label className="field">
      <span className="muted small">In the launcher</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Update a playset the app made, or create a new one">
        {sets.map((p) => <option key={p.id} value={p.id}>Replace "{p.name}"</option>)}
        <option value="new">Create a new playset</option>
      </select>
    </label>
  )
}

/** A launcher playset holds exactly these mods, in this order, all enabled. */
function sameMods(p: Scan['playsets'][number], ids: string[]) {
  const on = p.mods.filter((m) => m.enabled)
  return on.length === ids.length && on.every((m, i) => m.id === ids[i])
}

/** The playset name a merge patch or merged mod was made with, from its folder ("App Merge Patch (<name>)", "App Merged (<name>) 2"). */
function madeName(scan: Scan | undefined, id?: string) {
  const dir = id && scan?.mods.find((m) => m.id === id)?.dir
  return dir ? dir.replace(/\\/g, '/').split('/').pop()!.match(/^App Merge(?:d| Patch) \((.*)\)(?: \d+)?$/)?.[1] : undefined
}

function stored<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined } catch { return undefined }
}
function store(key: string, v: unknown) {
  try { if (v === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)) } catch { /* not kept */ }
}

/** Mods updated since something was built from them (Steam updates Workshop mods by itself; file times). */
function useChangedSince(ids: string[], at?: number) {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => { let live = true; if (!at) { setNames([]); return } void window.api.modsChangedSince(ids, at).then((n) => { if (live) setNames(n) }).catch(() => undefined); return () => { live = false } }, [ids.join('|'), at])
  return names
}

/** Is the merged mod still what the game would read from the mods? (compared file by file) */
function useMergedDiff(ids: string[], state: MergedState | undefined, current: boolean) {
  const [diff, setDiff] = useState<MergedModCheck>()
  useEffect(() => {
    let live = true
    setDiff(undefined)
    if (current && state) void window.api.checkMergedMod(ids, state.id).then((d) => { if (live) setDiff(d) }).catch(() => undefined)
    return () => { live = false }
  }, [ids.join('|'), current, state?.id, state?.at])
  return diff
}

/** Mods updated since something was built from them: it must be built again. */
function UpdatedSince({ names, what, again }: { names: string[]; what: string; again: string }) {
  if (!names.length) return null
  return <p className="warn-text small">Updated since {what}: {names.slice(0, 5).join(', ')}{names.length > 5 ? ` and ${names.length - 5} more` : ''} – {again}.</p>
}

function MergeChoice({ d, choice, set }: { d: MergeDecision; choice?: string; set: (v?: string) => void }) {
  const [open, setOpen] = useState(false)
  const winner = d.versions.mods.find((m) => m.id === d.winner)?.label ?? (d.winner === 'game' ? 'the game' : d.winner)
  return (
    <li>
      <div className="merge-row">
        <code>{d.id}</code> <span className="muted small">{d.folder}</span>
        {d.detail && <span className="muted small"> · {d.detail}</span>}
        <button className="btn small" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Compare'}</button>
      </div>
      <div className="merge-options">
        <label className="check"><input type="radio" name={d.key} checked={!choice} onChange={() => set(undefined)} /> {d.outcome === 'merged' ? 'automatic: combined without the version above' : `load order (${winner})`}</label>
        {d.versions.mods.map((m) => <label key={m.id} className="check"><input type="radio" name={d.key} checked={choice === m.id} onChange={() => set(m.id)} /> {m.label}</label>)}
      </div>
      {open && (
        <div className="merge-compare">
          <div><strong>Game</strong><pre>{d.versions.game}</pre></div>
          {d.versions.mods.map((m) => <div key={m.id}><strong>{m.label}</strong><pre>{m.text}</pre></div>)}
        </div>
      )}
    </li>
  )
}

/** How a mod stands to Lustful Void, the base of every playset. */
function LvBadge({ mod }: { mod: Mod }) {
  const r = lvRelation(mod)
  if (r === 'center') return null
  const text = { made: 'Made for Lustful Void', older: 'Made for an older Lustful Void', tested: 'Tested with Lustful Void', untested: 'Not tested with LV yet' }[r]
  const title = { made: 'It requires Lustful Void or is one of its add-ons.', older: mod.olderThan?.note ?? '', tested: 'It was in a test game together with Lustful Void.', untested: 'Nothing known against it, but it has not been played together with Lustful Void yet.' }[r]
  return <span className={`lv-badge ${r}`} title={title}>{text}</span>
}

/**
 * A merger / universal patch: take it, or leave the job to the merge patch at the end of the setup ("Your playset") –
 * said on its card (the maintainer, 2026-11-18).
 */
function MergerNote({ merger }: { merger: NonNullable<Mod['merger']> }) {
  const head = merger.mergePatch === 'covers'
    ? <>Combines <b>{merger.what}</b> of many mods. The app's merge patch at the end does this for exactly your mods – take this one only when a mod you have needs it.</>
    : merger.mergePatch === 'partly'
      ? <>Combines <b>{merger.what}</b> of many mods, and brings more. Without it the app's merge patch at the end combines them; with it, the merge patch leaves them to this mod.</>
      : <>Combines <b>{merger.what}</b> of many mods – something the app's merge patch does not do. Take it when your mods need it.</>
  return <div className={`card-merger ${merger.mergePatch}`} title={merger.note}>{head}<span className="muted"> {merger.note}</span></div>
}

/**
 * Install & play → Get the mods: the player's own mods (catalog entries only they have – their updates, packs, name
 * lists) and local mods the catalog does not know (own fixes), to add to the playset right here instead of going back to
 * Start (2026-11-19, the maintainer: "Add your own local mods and fixes" under Get the mods). Ticking adds a pick (own
 * mods) or keeps the local mod (unknown ones go at the end of the load order, unchecked); nothing else of the playset
 * changes.
 */
function OwnLocalMods({ catalog, scan, picked, setPicked, kept, setKept, inPlayset }: {
  catalog: Catalog; scan: Scan; picked: string[]; setPicked: (f: (p: string[]) => string[]) => void
  kept: InstalledMod[]; setKept: (f: (k: string[]) => string[]) => void; inPlayset: Set<string>
}) {
  const lookup = useMemo(() => catalogIndex(catalog, scan.installs), [catalog, scan])
  const { own, unknown } = useMemo(() => {
    const own = new Map<string, { mod: Mod; copies: InstalledMod[] }>()
    const unknown: InstalledMod[] = []
    for (const m of scan.mods) {
      if (m.made) continue // the app's own merge patch / merged mod
      const e = lookup(m)
      if (e && isOwn(e)) { const o = own.get(e.id) ?? { mod: e, copies: [] }; o.copies.push(m); own.set(e.id, o) }
      else if (m.source === 'local' && (!e || e.hidden)) unknown.push(m)
    }
    return { own: [...own.values()].sort((a, b) => a.mod.name.localeCompare(b.mod.name)), unknown: unknown.sort((a, b) => a.name.localeCompare(b.name)) }
  }, [scan, lookup])
  if (!own.length && !unknown.length) return null
  const isKept = (m: InstalledMod) => kept.some((k) => k.id === m.id)
  const nIn = own.filter((o) => inPlayset.has(o.mod.id)).length + unknown.filter(isKept).length
  return (
    <details className="more task-list">
      <summary>Add your own local mods and fixes <span className="muted">· {nIn} of {own.length + unknown.length} in the playset</span></summary>
      <p className="muted small">Mods only you have. Your own mods are known to the catalog; local mods it does not know go at the end of the load order and are not checked. After adding one, write the merge patch and build the merged mod again.</p>
      <ul className="get-list own-list">
        {own.map(({ mod, copies }) => {
          const on = inPlayset.has(mod.id)
          return (
            <li key={mod.id}>
              <label className="own-check"><input type="checkbox" checked={on} disabled={on && !picked.includes(mod.id)} onChange={() => setPicked((p) => (p.includes(mod.id) ? p.filter((x) => x !== mod.id) : [...p, mod.id]))} /> <strong>{mod.name}</strong></label>
              <span className="muted small">your own mod{copies.length > 1 ? ` · ${copies.length} copies installed, the newest goes in` : ''}{mod.summary ? ` · ${mod.summary}` : ''}</span>
            </li>
          )
        })}
        {unknown.map((m) => {
          const on = isKept(m)
          return (
            <li key={m.id}>
              <label className="own-check"><input type="checkbox" checked={on} onChange={() => setKept((k) => (k.includes(m.id) ? k.filter((x) => x !== m.id) : [...k, m.id]))} /> {m.name}</label>
              <span className="muted small">local{m.version ? ` · v${m.version}` : ''}{m.supportedVersion ? ` · declares ${m.supportedVersion}` : ''} · not in the catalog</span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

/** A note's place on the Check page, by its text (an index would move to another note once one is kept as it is). */
function noteId(text: string): string {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return `note-${(h >>> 0).toString(36)}`
}

/** Changing the load order by hand (WizardView's `order`). */
interface OrderEdit { moved: string[]; moveTo: (id: string, to: number) => void; putBack: (id: string) => void; reset: () => void; recommendedAt: (id: string) => number }

/**
 * The load order as a list the player can change (2026-12-11, as in the WH3 app): drag a mod by its grip – the pointer is
 * followed directly (HTML drag and drop starts selecting text in a list), the row under it shows where the mod lands, the
 * column scrolls near its edges – or move it one place with ▲ / ▼.
 */
function LoadOrderList({ entries, order, render }: { entries: ResolvedPlayset['entries']; order: OrderEdit; render: (e: ResolvedPlayset['entries'][number], i: number) => React.ReactNode }) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null)
  const dropRef = useRef<{ id: string; after: boolean } | null>(null)
  const ids = entries.map((e) => e.mod.id)
  const dragMove = (ev: React.PointerEvent<HTMLElement>) => {
    if (!dragging) return
    const row = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('li[data-id]')
    let box: HTMLElement | null = ev.currentTarget.parentElement
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
    if (box) {
      const r = box.getBoundingClientRect()
      if (ev.clientY < r.top + 50) box.scrollTop -= 14
      else if (ev.clientY > r.bottom - 50) box.scrollTop += 14
    }
    if (!row?.dataset.id) return
    const r = row.getBoundingClientRect()
    const at = { id: row.dataset.id, after: ev.clientY > r.top + r.height / 2 }
    if (dropRef.current?.id !== at.id || dropRef.current.after !== at.after) { dropRef.current = at; setDropAt(at) }
  }
  const dragEnd = (drop: boolean) => {
    const at = dropRef.current
    if (drop && dragging && at && at.id !== dragging) order.moveTo(dragging, ids.indexOf(at.id) + (at.after ? 1 : 0))
    dropRef.current = null
    setDragging(null)
    setDropAt(null)
  }
  return (
    <ol className={`lo-list editable${dragging ? ' is-dragging' : ''}`}>
      {entries.map((e, i) => {
        const id = e.mod.id
        const drop = dropAt?.id === id && dragging && dragging !== id ? (dropAt.after ? ' drop-after' : ' drop-before') : ''
        return (
          <li key={id} data-id={id} className={`${e.reason.kind}${order.moved.includes(id) ? ' moved' : ''}${dragging === id ? ' dragging' : ''}${drop}`}>
            <span className="grip" title="Drag to move" aria-hidden="true"
              onPointerDown={(ev) => {
                if (ev.button !== 0) return
                ev.preventDefault()
                window.getSelection()?.removeAllRanges()
                ev.currentTarget.setPointerCapture(ev.pointerId)
                dropRef.current = null
                setDragging(id)
              }}
              onPointerMove={dragMove}
              onPointerUp={() => dragEnd(true)}
              onPointerCancel={() => dragEnd(false)}
              onLostPointerCapture={() => dragging && dragEnd(true)}>⠿</span>
            <span className="lo-n">{i + 1}</span>
            {render(e, i)}
            <span className="lo-arrows">
              <button aria-label={`Move ${e.mod.name} up`} title="One place up" disabled={i === 0} onClick={() => order.moveTo(id, i - 1)}>▲</button>
              <button aria-label={`Move ${e.mod.name} down`} title="One place down" disabled={i === entries.length - 1} onClick={() => order.moveTo(id, i + 2)}>▼</button>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
