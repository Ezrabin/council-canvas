import type { CanvasVersion, SessionState } from '../../shared/types.js'
import type { SessionStorage } from '../storage.js'
import { getCanvasAdapter } from './stubs.js'

type Author = CanvasVersion['author']
type Result = { ok: true; version: CanvasVersion } |
  { ok: false; code: 'NOT_SCRIBE' | 'INVALID_XML' | 'VERSION_NOT_FOUND'; error: string }

export function activeCanvas(session: SessionState) {
  return session.canvasVersions.find(v => v.version === session.activeCanvasVersion)!
}

export class CanvasManager {
  constructor(private storage: SessionStorage) {}

  update(session: SessionState, input: { author: Author; xml: string; summary?: string; force?: boolean }): Result {
    const { author, xml, summary, force } = input
    if (author !== 'user' && author !== 'system' && author !== session.scribe && force !== true) {
      return { ok: false, code: 'NOT_SCRIBE', error: `当前执笔人为 ${session.scribe}，请提出审图意见，由执笔人修改。` }
    }
    const adapter = getCanvasAdapter(session.engine)
    const result = adapter.validate(xml)
    if (!result.ok) return { ok: false, code: 'INVALID_XML', error: result.error }
    const version: CanvasVersion = {
      version: session.activeCanvasVersion + 1, engine: session.engine, author, xml: result.normalized,
      changedCellIds: adapter.diffCells(activeCanvas(session).xml, result.normalized),
      summary: summary?.trim() || '更新画布', createdAt: new Date().toISOString(),
    }
    this.storage.saveCanvasVersionFile(session, version)
    const previous = session.activeCanvasVersion
    session.canvasVersions.push(version)
    session.activeCanvasVersion = version.version
    try {
      this.storage.saveSession(session)
    } catch (error) {
      session.canvasVersions.pop()
      session.activeCanvasVersion = previous
      throw error
    }
    return { ok: true, version }
  }

  rollback(session: SessionState, targetVersion: number, actor: Author = 'user'): Result {
    const target = session.canvasVersions.find(v => v.version === targetVersion)
    if (!target) return { ok: false, code: 'VERSION_NOT_FOUND', error: '目标版本不存在' }
    return this.update(session, { author: actor, xml: target.xml, summary: `回滚至 v${targetVersion}` })
  }
}
