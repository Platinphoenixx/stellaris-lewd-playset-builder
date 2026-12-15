import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '@shared/api'

const api: Api = {
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  catalogStatus: () => ipcRenderer.invoke('catalog:status'),
  getAnnouncements: () => ipcRenderer.invoke('announcements:get'),
  getUploads: () => ipcRenderer.invoke('uploads:get'),
  onAnnouncements: (cb) => {
    const h = () => cb()
    ipcRenderer.on('announcements:changed', h)
    return () => { ipcRenderer.removeListener('announcements:changed', h) }
  },
  onCatalogNewer: (cb) => {
    const h = () => cb()
    ipcRenderer.on('catalog:newer', h)
    return () => { ipcRenderer.removeListener('catalog:newer', h) }
  },
  appUpdate: () => ipcRenderer.invoke('app:update'),
  autoUpdate: () => ipcRenderer.invoke('update:auto'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateReady: (cb) => {
    const f = (_e: unknown, u: { version: string }) => cb(u)
    ipcRenderer.on('update:ready', f)
    return () => { ipcRenderer.removeListener('update:ready', f) }
  },
  appVersion: () => ipcRenderer.invoke('app:version'),
  winMinimize: () => ipcRenderer.invoke('win:minimize'),
  winToggleMax: () => ipcRenderer.invoke('win:toggleMax'),
  winClose: () => ipcRenderer.invoke('win:close'),
  winIsMax: () => ipcRenderer.invoke('win:isMax'),
  onWinMax: (cb) => {
    const h = (_e: unknown, max: boolean) => cb(max)
    ipcRenderer.on('win:max', h)
    return () => { ipcRenderer.removeListener('win:max', h) }
  },
  scan: () => ipcRenderer.invoke('game:scan'),
  chooseFolder: (kind, reset) => ipcRenderer.invoke('folders:choose', kind, reset === true),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  writePlayset: (name, modIds, replace) => ipcRenderer.invoke('launcher:writePlayset', name, modIds, replace),
  llStatus: () => ipcRenderer.invoke('ll:status'),
  llLogin: () => ipcRenderer.invoke('ll:login'),
  llInstall: (catalogId, opts) => ipcRenderer.invoke('ll:install', catalogId, opts ?? {}),
  onLlProgress: (cb) => {
    const h = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
    ipcRenderer.on('ll:progress', h)
    return () => { ipcRenderer.removeListener('ll:progress', h) }
  },
  subscribeWorkshop: (ids) => ipcRenderer.invoke('steam:subscribe', ids),
  stopSubscribing: () => ipcRenderer.invoke('steam:stop'),
  buildMergedMod: (modIds, playsetName, confirmed) => ipcRenderer.invoke('mergemod:build', modIds, playsetName, confirmed),
  checkMergedMod: (modIds, mergedId) => ipcRenderer.invoke('mergemod:check', modIds, mergedId),
  modsChangedSince: (modIds, since) => ipcRenderer.invoke('mods:changedSince', modIds, since),
  onMergedModProgress: (cb) => {
    const h = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
    ipcRenderer.on('mergemod:progress', h)
    return () => { ipcRenderer.removeListener('mergemod:progress', h) }
  },
  onSteamProgress: (cb) => {
    const h = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
    ipcRenderer.on('steam:progress', h)
    return () => { ipcRenderer.removeListener('steam:progress', h) }
  },
  mergePlan: (modIds, choices) => ipcRenderer.invoke('merge:plan', modIds, choices),
  mergeWrite: (modIds, choices, playsetName, newerGame) => ipcRenderer.invoke('merge:write', modIds, choices, playsetName, newerGame === true),
  getZoom: () => ipcRenderer.invoke('ui:getZoom'),
  setZoom: (zoom) => ipcRenderer.invoke('ui:setZoom', zoom),
  onZoom: (cb) => {
    const h = (_e: unknown, z: Parameters<typeof cb>[0]) => cb(z)
    ipcRenderer.on('ui:zoom', h)
    return () => { ipcRenderer.removeListener('ui:zoom', h) }
  },
  onMergeProgress: (cb) => {
    const h = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
    ipcRenderer.on('merge:progress', h)
    return () => { ipcRenderer.removeListener('merge:progress', h) }
  }
}

contextBridge.exposeInMainWorld('api', api)
