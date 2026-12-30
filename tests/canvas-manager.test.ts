import { readFileSync } from 'node:fs'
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
  const { session, canvasManager, workspacePath } = fixture()
  expect(canvasManager.update(session, { author: 'claude', xml: drawing })).toMatchObject({
    ok: true, version: { version: 2, changedCellIds: ['a'] },
  })
  expect(canvasManager.update(session, { author: 'user', xml: blank }).ok).toBe(true)
  expect(canvasManager.rollback(session, 2, 'user')).toMatchObject({ version: { xml: drawing, version: 4 } })
  const path = join(workspacePath, '.council-canvas', 'sessions', session.id, 'canvas')
  expect([1, 2, 3, 4].map(i => readFileSync(join(path, `v00${i}.drawio`), 'utf8'))).toEqual([blank, drawing, blank, drawing])
  expect(new SessionStorage(workspacePath).listSessions()).toEqual([session])
})
it('honors system, forced writes and a reassigned scribe', () => {
  const { session, canvasManager } = fixture()
  session.scribe = 'agy'
  expect(canvasManager.update(session, { author: 'system', xml: drawing }).ok).toBe(true)
  expect(canvasManager.update(session, { author: 'claude', xml: blank, force: true }).ok).toBe(true)
  expect(canvasManager.update(session, { author: 'agy', xml: drawing }).ok).toBe(true)
})
