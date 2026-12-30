import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../shared/types'
import { applyEvent, type Council } from '../web/src/hooks/useCouncilWs'
import { createEditBuffer } from '../web/src/components/editBuffer'
import App from '../web/src/App'
import DiscussionPane, { splitReply } from '../web/src/components/DiscussionPane'
import CanvasPane from '../web/src/components/CanvasPane'
import { blank, drawing, fixture } from './fixtures'

afterEach(() => { vi.useRealTimers() })

const message: ChatMessage = {
  id: 'm', role: 'agent', agentId: 'claude', phase: 'initial', content: '', status: 'streaming',
  processEvents: [], startedAt: new Date().toISOString(),
}

it('merges concurrent streams by id and replaces a streamed message with its final text', () => {
  const { session } = fixture()
  const sessionId = session.id
  let state = applyEvent(session, { type: 'run.status', sessionId, isRunning: true })
  state = applyEvent(state, { type: 'message.start', sessionId, message })
  state = applyEvent(state, { type: 'message.start', sessionId, message: { ...message, id: 'b', agentId: 'agy' } })
  state = applyEvent(state, { type: 'message.delta', sessionId, messageId: 'm', delta: '草稿' })
  state = applyEvent(state, { type: 'message.process', sessionId, messageId: 'b',
    event: { id: 'e', title: '调用工具', timestamp: message.startedAt, kind: 'tool_use' } })
  expect(state.isRunning).toBe(true)
  expect(state.messages[0].content).toBe('草稿')
  expect(state.messages[1].processEvents).toHaveLength(1)
  const done = { ...message, content: '定稿', status: 'done' as const }
  state = applyEvent(state, { type: 'message.done', sessionId, message: done })
  expect(state.messages[0]).toEqual(done)
  expect(session.messages).toHaveLength(0)
  expect(applyEvent(state, { type: 'session.snapshot', session })).toBe(session)
})

it('accepts user messages without a start event and rejects stale sessions or duplicate canvas updates', () => {
  const { session } = fixture()
  const sessionId = session.id
  const state = applyEvent(session, { type: 'message.done', sessionId, message: { ...message, role: 'user', status: 'done' } })
  expect(state.messages).toHaveLength(1)
  const version = { ...session.canvasVersions[0], version: 2, xml: drawing }
  const event = { type: 'canvas.updated' as const, sessionId, version }
  expect(applyEvent(state, { ...event, sessionId: 'other' })).toBe(state)
  const next = applyEvent(state, event)
  expect(next.activeCanvasVersion).toBe(2)
  expect(applyEvent(next, event)).toBe(next)
})

it('hides partial and complete drawing fences while retaining surrounding text', () => {
  const fence = '```drawio-xml\n' + drawing
  expect(splitReply('前' + fence)).toEqual(['前', fence, ''])
  expect(splitReply('前' + fence + '```后')).toEqual(['前', fence + '```', '后'])
})

it('filters load echoes and debounces editor changes for 1200 ms', () => {
  vi.useFakeTimers()
  const save = vi.fn(() => true)
  const buffer = createEditBuffer(xml => xml.trim(), save)
  buffer.load(blank)
  buffer.change('  ' + blank)
  vi.advanceTimersByTime(1300)
  expect(save).not.toHaveBeenCalled()
  buffer.change(drawing)
  vi.advanceTimersByTime(800)
  const moved = drawing.replace('x="2"', 'x="9"')
  buffer.change(moved)
  vi.advanceTimersByTime(1199)
  expect(save).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(save).toHaveBeenCalledExactlyOnceWith(moved)
  expect(buffer.load(moved)).toBe(false)
})

it('retains pending edits across disconnection and flushes before a new prompt', () => {
  const save = vi.fn(() => true).mockReturnValueOnce(false)
  const buffer = createEditBuffer(xml => xml, save)
  buffer.load(blank)
  buffer.change(drawing)
  expect(buffer.flush()).toBe(false)
  expect(buffer.load(blank)).toBe(false)
  expect(buffer.pending).toBe(drawing)
  expect(buffer.flush()).toBe(true)
  expect(buffer.pending).toBe('')
})

it('renders both panes with the initial version, editor, phase and per-seat error', () => {
  const { session } = fixture()
  session.messages.push({ ...message, status: 'error', error: '响应超时' })
  const council = { session, connected: true } as Council
  const left = renderToStaticMarkup(createElement(DiscussionPane, { council, flush: () => true }))
  const right = renderToStaticMarkup(createElement(CanvasPane, { council, editor: { current: null } }))
  expect(left).toContain('独立初评')
  expect(left).toContain('响应超时')
  expect(right).toContain('https://embed.diagrams.net/')
  expect(right).toContain('初始化')
  expect(right).toContain('/export/spec')
})

it('identifies the session selector and all new-session fields', () => {
  const html = renderToStaticMarkup(createElement(App))
  expect(html).toContain('aria-label="切换工作区"')
  expect(html).toContain('选择文件夹')
  expect(html).toContain('id="session-select" name="sessionId"')
  for (const name of ['title', 'path', 'mode', 'scribe']) {
    expect(html).toContain(`id="new-session-${name}"`)
    expect(html).toContain(`name="${name}"`)
  }
})

it('shows the current workspace, mode and detected seats beside the named prompt controls', () => {
  const { session } = fixture()
  session.mode = 'chat'
  const council = { session, connected: true, providers: [
    { id: 'claude', name: 'Claude', available: true, commandPath: 'claude', version: '1' },
    { id: 'agy', name: 'AGY', available: false, commandPath: null, version: null },
  ] } as Council
  const html = renderToStaticMarkup(createElement(DiscussionPane, { council, flush: () => true }))
  expect(html).toContain('欢迎使用 Council Canvas')
  expect(html).toContain(session.workspacePath)
  expect(html).toContain('输入 @ 点名席位')
  expect(html).toContain('Claude 就绪')
  expect(html).toContain('AGY 不可用')
  expect(html).toContain('Codex 探测中')
  expect(html).toContain('id="scribe-select" name="scribe"')
  expect(html).toContain('id="discussion-input" name="prompt"')
  expect(html).toContain('+ 文件')
  expect(html).toContain('发送')
})

it('renders the live process tree and collapses completed drawings into sync notices', () => {
  const { session } = fixture()
  session.isRunning = true
  session.messages.push(
    { ...message, id: 'user', role: 'user', status: 'done', content: '@all 讨论架构' },
    { ...message, processEvents: [
      { id: 'step', timestamp: message.startedAt, kind: 'tool_use', title: '调用工具', toolName: 'Read', detail: 'notes.md' },
    ] },
    { ...message, id: 'done', status: 'done', durationMs: 1500, finishedAt: message.startedAt,
      content: '方案\n```drawio-xml\n' + drawing + '\n```' },
  )
  const council = { session, connected: true } as Council
  const render = () => renderToStaticMarkup(createElement(DiscussionPane, { council, flush: () => true }))
  const html = render()
  expect(html).toContain('@all 讨论架构')
  expect(html).toContain('aria-expanded="true"')
  expect(html).toContain('正在处理 1 步思考与调用')
  expect(html).toContain('调用工具 Read')
  expect(html).toContain('notes.md')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('1.5s')
  expect(html).toContain('停止讨论')
  expect(html).not.toContain('mxCell')
  expect(html).toContain('已收起图稿，未确认同步')
  session.canvasVersions.push({ ...session.canvasVersions[0], version: 2, author: 'claude', createdAt: message.startedAt })
  expect(render()).toContain('已同步最新架构图至右侧画布')
})
