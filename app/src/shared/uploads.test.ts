import { describe, expect, it } from 'vitest'
import type { Mod } from '@catalog/schema'
import { newUpload, parseUploads } from './uploads'

const mod = (id: string, updated?: string, checked?: string) => ({ id, updated, checked }) as unknown as Mod

describe('new uploads (catalog/uploads.json)', () => {
  const file = parseUploads({
    checked: '2026-12-15T06:23:00Z',
    uploads: {
      'll:1': { site: 'loverslab', date: '2026-12-14T03:55:06Z' },
      'ws:2': { site: 'workshop', date: '2026-12-13T10:00:00Z' },
      'll:3': { site: 'ftp', date: '2026-12-14T00:00:00Z' },
      'll:4': { site: 'loverslab', date: 'yesterday' },
    },
  })

  it('reads the file and leaves out entries that are not uploads', () => {
    expect(Object.keys(file!.uploads)).toEqual(['ll:1', 'ws:2'])
    expect(parseUploads({ uploads: {} })).toBeUndefined()
    expect(parseUploads([])).toBeUndefined()
  })

  it('counts an upload only after the catalog last checked the copy', () => {
    expect(newUpload(mod('ll:1', '2026-07-12', '2026-12-12T00:00:00Z'), file)?.date).toBe('2026-12-14T03:55:06Z')
    // the source read after the upload: a newer catalog already has it
    expect(newUpload(mod('ll:1', '2026-12-14', '2026-12-14T23:50:00Z'), file)).toBeUndefined()
    // an upload later on the day of the check is new; with only a day known, an upload that day counts too (the safe side)
    expect(newUpload(mod('ll:1', '2026-07-12', '2026-12-14T01:00:00Z'), file)?.site).toBe('loverslab')
    expect(newUpload(mod('ll:1', '2026-07-12', '2026-12-14'), file)?.site).toBe('loverslab')
  })

  it('takes the check date over the copy date (that one is refreshed from the sites without a check)', () => {
    expect(newUpload(mod('ws:2', '2026-12-13', '2026-12-12'), file)?.site).toBe('workshop')
    expect(newUpload(mod('ws:2', '2026-12-01'), file)?.site).toBe('workshop')
    // only the copy's own day known: an upload that day is that copy
    expect(newUpload(mod('ws:2', '2026-12-13'), file)).toBeUndefined()
    expect(newUpload(mod('ws:2', '2026-12-13', '2026-12-13T10:00:00Z'), file)).toBeUndefined()
  })

  it('says nothing without the file or an entry', () => {
    expect(newUpload(mod('ll:9', '2020-01-01'), file)).toBeUndefined()
    expect(newUpload(mod('ll:1', '2020-01-01'), undefined)).toBeUndefined()
  })
})
