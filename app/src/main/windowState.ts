// The window opens where and how big it was last time (userData/window.json; sizes are the content's) – taken from the
// WH3 app (2026-12-11) with its lessons: a saved place counts only while its title bar is on a screen, and on a scaled
// screen the size comes back a few pixels off, so a size the player did not change is kept as it was (else the window
// grows a little at every start). The first start opens it as before: 1680 × 1080 at the player's interface size.
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { app, screen, type BrowserWindow, type Rectangle } from 'electron'

export interface WindowState { x?: number; y?: number; width: number; height: number; maximized: boolean }
export const MIN = { width: 1000, height: 640 }

const file = () => join(app.getPath('userData'), 'window.json')

/** Where the window opens: the saved place if it is still on a screen, else the first-start size (`first`) on the screen given. */
export function placeWindow(saved: WindowState | null, areas: Rectangle[], primary: Rectangle, first: { width: number; height: number }): WindowState {
  const on = (s: WindowState) => s.x === undefined || s.y === undefined ? undefined : areas.find((a) =>
    s.x! < a.x + a.width - 100 && s.x! + s.width > a.x + 100 && s.y! >= a.y - 10 && s.y! < a.y + a.height - 100)
  if (saved && saved.width >= MIN.width && saved.height >= MIN.height) {
    const area = on(saved)
    const width = Math.min(saved.width, (area ?? primary).width), height = Math.min(saved.height, (area ?? primary).height)
    // the whole window on that screen (a smaller resolution since would leave the menu at the bottom below it)
    return area
      ? { x: Math.max(area.x, Math.min(saved.x!, area.x + area.width - width)), y: Math.max(area.y, Math.min(saved.y!, area.y + area.height - height)), width, height, maximized: saved.maximized }
      : { width, height, maximized: saved.maximized }
  }
  return { width: Math.max(MIN.width, Math.min(first.width, primary.width)), height: Math.max(MIN.height, Math.min(first.height, primary.height)), maximized: false }
}

export function initialWindow(first: { width: number; height: number }): WindowState {
  let saved: WindowState | null = null
  try {
    const s = JSON.parse(readFileSync(file(), 'utf8'))
    if (typeof s?.width === 'number' && typeof s?.height === 'number') saved = { x: s.x, y: s.y, width: s.width, height: s.height, maximized: !!s.maximized }
  } catch { /* first start */ }
  return placeWindow(saved, screen.getAllDisplays().map((d) => d.workArea), screen.getPrimaryDisplay().workArea, first)
}

/** Keeps the window's place: its normal size and position, and whether it was maximized, written when it closes. */
export function keepWindowState(win: BrowserWindow, placed: WindowState): void {
  win.on('close', () => {
    try {
      // the content's size, not the window's: a frameless window on a scaled screen reports a few pixels of invisible frame
      const outer = win.getNormalBounds(), now = win.getBounds(), content = win.getContentBounds()
      const b = { x: outer.x, y: outer.y, width: outer.width - (now.width - content.width), height: outer.height - (now.height - content.height) }
      if (Math.abs(b.width - placed.width) <= 3 && Math.abs(b.height - placed.height) <= 3) { b.width = placed.width; b.height = placed.height }
      // written next to its place and moved there, so a crash leaves the old file and never a half one
      const tmp = file() + '.tmp', fd = openSync(tmp, 'w')
      try { writeSync(fd, JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() })); fsyncSync(fd) } finally { closeSync(fd) }
      renameSync(tmp, file())
    } catch { /* not worth stopping the close for */ }
  })
}
