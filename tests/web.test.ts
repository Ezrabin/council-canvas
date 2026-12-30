import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../shared/types'
import { applyEvent, type Council } from '../web/src/hooks/useCouncilWs'
import { createEditBuffer } from '../web/src/components/editBuffer'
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
