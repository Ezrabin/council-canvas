import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { AgentId, ChatMessage, ProcessEvent, SessionState, WsServerEvent } from '../../shared/types.js'
import { activeCanvas, type CanvasManager } from '../canvas/manager.js'
import { getCanvasAdapter } from '../canvas/stubs.js'
import { extractDrawioXmlBlocks, type CliEvent } from '../cli/parser.js'
import type { CliRunner, CliRunOptions } from '../cli/runner.js'
import { agents, type SessionStorage } from '../storage.js'

interface Dependencies {
  runner: CliRunner
  canvasManager: CanvasManager
  storage: SessionStorage
  getServerOrigin: () => string
  broadcast: (event: WsServerEvent) => void
  availableAgents?: () => Promise<AgentId[]>
}

type Phase = NonNullable<ChatMessage['phase']>
const instructions: Record<Phase, string> = {
  initial: '独立初评，提出架构建议、依据和风险。',
  critique: '交叉挑刺，逐一审查各家初评和最新画布，提出具体修改意见。',
  synthesis: '综合初评和挑刺，列出共识、修改方案和待用户拍板的分歧，输出修订后的最终画布。',
  reply: '根据对话和当前画布回答用户。',
}

function context(messages: ChatMessage[], brief = false) {
  return messages.filter(m => m.status === 'done').map(m => {
    const text = m.content.replace(/```drawio-xml[\s\S]*?```/gi, '[画布见下文]')
    return `[${m.agentId ?? m.role} ${m.phase ?? ''}] ${brief ? text.slice(0, 800) : text}`
  }).join('\n')
}

export class CouncilOrchestrator {
  private runs = new Map<string, AbortController>()
  constructor(private deps: Dependencies) {}

  stopRun(sessionId: string) { this.runs.get(sessionId)?.abort() }

  async startRun(session: SessionState, prompt: string, selected?: AgentId[]) {
    const { id: sessionId, mode } = session
    const { storage, broadcast, availableAgents } = this.deps
    if (this.runs.has(sessionId)) throw new Error('本会话正在讨论中')
    if (!prompt.trim()) throw new Error('请输入讨论内容')
    const controller = new AbortController()
    const { signal } = controller
    this.runs.set(sessionId, controller)
    session.isRunning = true
    const history = mode === 'chat' ? context(session.messages.slice(-10), true) : ''
    const now = new Date().toISOString()
    const user: ChatMessage = { id: randomUUID(), role: 'user', content: prompt, status: 'done',
      processEvents: [], startedAt: now, finishedAt: now }
    session.messages.push(user)
    try {
      storage.saveSession(session)
      broadcast({ type: 'run.status', sessionId, isRunning: true })
      broadcast({ type: 'message.done', sessionId, message: user })
      // File paths may contain seat names such as @codex.
      const question = prompt.replace(/^请重点参考工作区文件：[^\n]*\n\n/, '')
      const mentions = mode === 'chat'
        ? [...question.matchAll(/(?<![\w@])@(all|claude|codex|agy)\b/gi)].map(m => m[1].toLowerCase()) : []
      const directed = mentions.length && !mentions.includes('all')
      const seats = directed ? agents.filter(id => mentions.includes(id))
        : selected?.length && !mentions.length ? [...new Set(selected)] : await availableAgents?.() ?? agents
      if (signal.aborted) return
      if (!seats.length) throw new Error('没有可用的 CLI 席位')

      const phase = async (name: Phase, targets: readonly AgentId[], discussion: string) => {
        if (signal.aborted) return []
        const { scribe } = session
        const canvas = activeCanvas(session)
        // Freeze all inputs before a concurrent phase can emit its first reply.
        return Promise.all(targets.map(agent => {
          const draw = agent === scribe && name !== 'critique'
          const task = [`你是 ${agent}，当前执笔人是 ${scribe}。仅做只读分析，不要修改工作区文件。`,
            mode === 'independent' ? instructions.initial : instructions[name],
            draw ? '你负责绘图。优先调用 council_canvas 的 canvas_update 提交完整未压缩 XML，若不可用，请以 ```drawio-xml 围栏输出完整 Draw.io XML。'
              : '只读审图，不得写入画布。',
            discussion && '讨论记录：\n' + discussion, `当前画布 v${canvas.version}：\n${canvas.xml}`,
            '用户问题：\n' + prompt].filter(Boolean).join('\n\n')
          return this.reply(session, agent, name, task, signal, agent === scribe, mode === 'chat')
        }))
      }

      if (mode === 'roundtable') {
        const initial = await phase('initial', seats, '')
        const critiques = await phase('critique', seats, context(initial))
        await phase('synthesis', [session.scribe], context([...initial, ...critiques]))
      } else {
        await phase('reply', seats, history)
      }
    } finally {
      session.isRunning = false
      this.runs.delete(sessionId)
      broadcast({ type: 'run.status', sessionId, isRunning: false })
      storage.saveSession(session)
    }
  }

  private async reply(session: SessionState, agent: AgentId, phase: Phase, prompt: string,
    signal: AbortSignal, wasScribe: boolean, resume: boolean) {
    const { broadcast, runner, getServerOrigin, canvasManager } = this.deps
    const sessionId = session.id
    const messageId = randomUUID()
    const started = Date.now()
    const message: ChatMessage = { id: messageId, role: 'agent', agentId: agent, phase,
      status: 'streaming', content: '', startedAt: new Date(started).toISOString(), processEvents: [] }
    session.messages.push(message)
    broadcast({ type: 'message.start', sessionId, message: { ...message, processEvents: [] } })
    function onEvent(e: CliEvent) {
      if (e.type === 'session_id') {
        if (resume) session.agentSessionIds[agent] = e.sessionId
      } else if (e.type === 'text_delta' || e.type === 'final_text') {
        const delta = e.type === 'text_delta' ? e.text :
          e.text.startsWith(message.content) ? e.text.slice(message.content.length) : ''
        message.content = e.type === 'text_delta' ? message.content + delta : e.text
        if (delta) broadcast({ type: 'message.delta', sessionId, messageId, delta })
      } else {
        const titles = { thinking: '思考', tool_use: '调用工具', tool_result: '工具结果', raw: '日志', error: '错误' }
        const event: ProcessEvent = { id: randomUUID(), timestamp: new Date().toISOString(),
          kind: e.type, title: titles[e.type], detail: e.text, toolName: 'toolName' in e ? e.toolName : undefined }
        message.processEvents.push(event)
        broadcast({ type: 'message.process', sessionId, messageId, event })
      }
    }

    let temp: string | undefined
    try {
      const options: CliRunOptions = { agent, workspacePath: session.workspacePath, prompt, signal, onEvent,
        resumeSessionId: resume ? session.agentSessionIds[agent] : undefined }
      if (agent !== 'agy') {
        const command = { command: process.execPath,
          args: ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href, fileURLToPath(new URL('../mcp/canvas-mcp.ts', import.meta.url))],
          env: { COUNCIL_API_URL: getServerOrigin(), COUNCIL_SESSION_ID: sessionId, COUNCIL_AGENT_ID: agent } }
        if (agent === 'codex') options.mcpServerCommand = command
        else {
          temp = mkdtempSync(join(tmpdir(), 'council-'))
          options.mcpConfigPath = join(temp, 'mcp.json')
          writeFileSync(options.mcpConfigPath, JSON.stringify({ mcpServers: { council_canvas: command } }))
        }
      }
      const result = await runner.run(options)
      if (signal.aborted) throw new Error('讨论已中止')
      if (result.text) onEvent({ type: 'final_text', text: result.text })
      if (result.error || result.exitCode !== 0) throw new Error(result.error || `退出码 ${result.exitCode}`)
      if (resume && result.sessionId) session.agentSessionIds[agent] = result.sessionId
      if (wasScribe && session.scribe === agent) {
        for (const xml of extractDrawioXmlBlocks(result.text)) {
          const check = getCanvasAdapter(session.engine).validate(xml)
          if (!check.ok) {
            onEvent({ type: 'error', text: check.error })
            continue
          }
          if (check.normalized === activeCanvas(session).xml) continue
          const saved = canvasManager.update(session, { author: agent, xml, summary: `${agent} 更新画布（${phase}）` })
          if (saved.ok) broadcast({ type: 'canvas.updated', sessionId, version: saved.version })
        }
      }
      message.status = 'done'
    } catch (error) {
      message.status = 'error'
      message.error = error instanceof Error ? error.message : String(error)
      if (message.processEvents.at(-1)?.detail !== message.error) onEvent({ type: 'error', text: message.error })
    } finally {
      if (temp) rmSync(temp, { recursive: true, force: true })
      message.finishedAt = new Date().toISOString()
      message.durationMs = Date.now() - started
      broadcast({ type: 'message.done', sessionId, message })
    }
    return message
  }
}
