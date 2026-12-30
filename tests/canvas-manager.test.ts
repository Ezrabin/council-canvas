import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SessionStorage } from '../server/storage.js'
import { blank, drawing, fixture } from './fixtures.js'

it('denies non-scribes and preserves the stable version on invalid XML', () => {
  const { session, canvasManager } = fixture()
  const before = structuredClone(session)
  expect(canvasManager.update(session, { author: 'agy', xml: drawing })).toMatchObject({ code: 'NOT_SCRIBE' })
  expect(canvasManager.update(session, { author: 'claude', xml: '<mxfile>' })).toMatchObject({ code: 'INVALID_XML' })
  expect(canvasManager.rollback(session, 9)).toMatchObject({ code: 'VERSION_NOT_FOUND' })
  expect(session).toEqual(before)
})
it('persists sequential snapshots and appends rollback across restarts', () => {
  const { session, canvasManager, workspacePath, dataDir } = fixture()
  expect(canvasManager.update(session, { author: 'claude', xml: drawing })).toMatchObject({
    ok: true, version: { version: 2, changedCellIds: ['a'] },
  })
  expect(canvasManager.update(session, { author: 'user', xml: blank }).ok).toBe(true)
  expect(canvasManager.rollback(session, 2, 'user')).toMatchObject({ version: { xml: drawing, version: 4 } })
  expect(existsSync(join(workspacePath, '.council-canvas'))).toBe(false)
  const path = join(dataDir, 'sessions', session.id, 'canvas')
  expect(JSON.parse(readFileSync(join(path, '..', 'session.json'), 'utf8'))).toEqual(session)
  expect([1, 2, 3, 4].map(i => readFileSync(join(path, `v00${i}.drawio`), 'utf8'))).toEqual([blank, drawing, blank, drawing])
  expect(new SessionStorage(dataDir).listSessions()).toEqual([session])
})
it('honors system, forced writes and a reassigned scribe', () => {
  const { session, canvasManager } = fixture()
  session.scribe = 'agy'
  expect(canvasManager.update(session, { author: 'system', xml: drawing }).ok).toBe(true)
  expect(canvasManager.update(session, { author: 'claude', xml: blank, force: true }).ok).toBe(true)
  expect(canvasManager.update(session, { author: 'agy', xml: drawing }).ok).toBe(true)
})

it('reads a legacy index and migrates snapshots and the index on save', () => {
  const { session, dataDir, workspacePath } = fixture()
  const folder = join(dataDir, 'sessions', session.id)
  const index = join(dataDir, 'sessions-index.json')
  const old = join(workspacePath, 'legacy')
  renameSync(folder, old)
  writeFileSync(index, JSON.stringify([[session.id, join(old, 'session.json')]]))
  const storage = new SessionStorage(dataDir)
  const restored = storage.getSession(session.id)!
  expect(restored).toEqual(session)
  storage.saveSession(restored)
  expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual([[session.id, join(folder, 'session.json')]])
  expect(readFileSync(join(folder, 'canvas/v001.drawio'), 'utf8')).toBe(blank)
  expect(new SessionStorage(dataDir).getSession(session.id)).toEqual(restored)
})
