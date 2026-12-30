import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { CanvasVersion, SessionState } from '../shared/types.js'
import { validateDirectory } from './fs.js'
import { getCanvasAdapter } from './canvas/stubs.js'

export const agents = ['claude', 'codex', 'agy'] as const
export type SessionOptions = Partial<Pick<SessionState, 'title' | 'workspacePath' | 'scribe' | 'mode' | 'engine'>>

function writeAtomic(file: string, data: string) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID()
  try {
    writeFileSync(tmp, data, { mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export class SessionStorage {
  private sessions = new Map<string, SessionState>()
  private index: Map<string, string>
  private indexFile: string

  private dataDir: string

  private directory(session: SessionState) {
    return join(this.dataDir, 'sessions', session.id)
  }

  constructor(defaultDataDir = process.env.COUNCIL_DATA_DIR ?? join(homedir(), '.council-canvas')) {
    this.dataDir = resolve(defaultDataDir)
    this.indexFile = join(this.dataDir, 'sessions-index.json')
    this.index = new Map(existsSync(this.indexFile) ? JSON.parse(readFileSync(this.indexFile, 'utf8')) : [])
  }

  createSession(options: SessionOptions = {}) {
    const engine = options.engine ?? 'drawio'
    const adapter = getCanvasAdapter(engine)
    if (!adapter.supportedInMvp) throw new Error('该画布引擎暂未支持')
    const now = new Date().toISOString()
    const initial: CanvasVersion = {
      version: 1, engine, author: 'system', xml: adapter.defaultContent(),
      summary: '初始化空白画布', changedCellIds: [], createdAt: now,
    }
    const session: SessionState = {
      id: randomUUID(), title: options.title?.trim() || '新建圆桌',
      workspacePath: validateDirectory(options.workspacePath === undefined ? process.cwd() : options.workspacePath),
      mode: options.mode ?? 'roundtable', scribe: options.scribe ?? 'claude', engine,
      agentSessionIds: {}, messages: [], canvasVersions: [initial], activeCanvasVersion: 1,
      isRunning: false, createdAt: now, updatedAt: now,
    }
    this.saveCanvasVersionFile(session, initial)
    this.saveSession(session)
    return session
  }

  getSession(id: string): SessionState | undefined {
    const cached = this.sessions.get(id)
    if (cached) return cached
    const file = this.index.get(id)
    if (!file || !existsSync(file)) return
    const session: SessionState = JSON.parse(readFileSync(file, 'utf8'))
    session.isRunning = false
    for (const message of session.messages) {
      if (message.status === 'streaming') {
        message.status = 'error'
        message.error = '服务重启，讨论中断'
      }
    }
    this.sessions.set(id, session)
    return session
  }

  saveSession(session: SessionState) {
    const file = join(this.directory(session), 'session.json')
    const updatedAt = new Date().toISOString()
    writeAtomic(file, JSON.stringify({ ...session, updatedAt }))
    if (this.index.get(session.id) !== file) {
      if (this.index.has(session.id)) {
        for (const version of session.canvasVersions) this.saveCanvasVersionFile(session, version)
      }
      const index = new Map(this.index).set(session.id, file)
      writeAtomic(this.indexFile, JSON.stringify([...index]))
      this.index = index
    }
    session.updatedAt = updatedAt
    this.sessions.set(session.id, session)
  }

  listSessions() {
    return [...this.index.keys()].map(id => this.getSession(id)).filter(s => s !== undefined)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  listRecentWorkspaces(limit = 8): string[] {
    const recent = new Set<string>()
    for (const session of this.listSessions()) {
      if (recent.size >= limit) break
      try { recent.add(validateDirectory(session.workspacePath)) } catch { /* workspace moved */ }
    }
    return [...recent]
  }

  saveCanvasVersionFile(session: SessionState, version: CanvasVersion) {
    const name = 'v' + String(version.version).padStart(3, '0') + getCanvasAdapter(version.engine).fileExtension
    writeAtomic(join(this.directory(session), 'canvas', name), version.xml)
  }

  exportSpecMarkdown(session: SessionState) {
    const messages = session.messages.filter(m => m.status === 'done')
    const lines = [`# ${session.title}`, '## 会话概览',
      `工作区：${session.workspacePath}  \n讨论模式：${session.mode}  \n执笔：${session.scribe}  \n当前画布：v${session.activeCanvasVersion}`,
      messages.filter(m => m.role === 'user').map(m => m.content).join('\n\n'), '## 三方最终观点']
    for (const id of agents) {
      const last = messages.findLast(m => m.agentId === id && m.phase !== 'synthesis')
      lines.push('### ' + id, last?.content || '暂无有效发言')
    }
    lines.push('## 共识与待拍板分歧', messages.findLast(m => m.phase === 'synthesis')?.content || '尚未汇总',
      '## 画布版本演变记录', ...session.canvasVersions.map(v =>
        `- v${v.version} · ${v.createdAt} · ${v.author}：${v.summary}`))
    return lines.join('\n\n') + '\n'
  }
}
