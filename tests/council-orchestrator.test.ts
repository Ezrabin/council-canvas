import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { WsServerEvent } from '../shared/types.js'
import type { CliRunner, CliRunOptions } from '../server/cli/runner.js'
import { CouncilOrchestrator } from '../server/orchestrator/council.js'
import { drawing, fixture } from './fixtures.js'

function setup(run: CliRunner['run'] = async o => ({ text: '回复-' + o.agent, exitCode: 0 })) {
  const state = fixture()
  const calls: CliRunOptions[] = []
  const events: WsServerEvent[] = []
  const council = new CouncilOrchestrator({
    ...state, getServerOrigin: () => 'http://127.0.0.1:4310',
    broadcast: e => events.push(e), runner: { run(o) { calls.push(o); return run(o) } },
  })
  return { ...state, calls, events, council }
}

it('dispatches independent prompts concurrently and cleans temporary config', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const { session, council, calls } = setup(async o => {
    await gate
    return { text: '私有-' + o.agent, exitCode: 0 }
  })
  session.mode = 'independent'
  const done = council.startRun(session, '方案', ['claude', 'codex'])
  expect(calls).toHaveLength(2)
  const file = calls[0].mcpConfigPath!
  const config = JSON.parse(readFileSync(file, 'utf8'))
  expect(config.mcpServers.council_canvas.env.COUNCIL_SESSION_ID).toBe(session.id)
  expect(calls[1].mcpServerCommand?.env?.COUNCIL_AGENT_ID).toBe('codex')
  release()
  await done
  expect(existsSync(file)).toBe(false)
  expect(calls.every(o => !o.prompt.includes('私有-'))).toBe(true)
})

it('runs three phases with latest XML, forwards events, deduplicates fallback and exports SPEC', async () => {
  const { session, council, calls, events, storage } = setup(async o => {
    o.onEvent?.({ type: 'thinking', text: '分析' })
    o.onEvent?.({ type: 'tool_use', toolName: 'canvas_read', text: '{}' })
    o.onEvent?.({ type: 'tool_result', toolName: 'canvas_read', text: '结果' })
    o.onEvent?.({ type: 'raw', text: '日志' })
    o.onEvent?.({ type: 'text_delta', text: '观点' })
    const answer = o.prompt.includes('你是 claude，当前执笔人是 claude。') && !o.prompt.includes('只读审图')
      ? '\n```drawio-xml\n' + drawing + '\n```' : ''
    return { text: '观点-' + o.agent + answer, exitCode: 0 }
  })
  await council.startRun(session, '架构设计')
  expect(session.messages.slice(1).map(m => m.phase)).toEqual([
    'initial', 'initial', 'initial', 'critique', 'critique', 'critique', 'synthesis',
  ])
  expect(calls[3].prompt).toContain('观点-agy')
  expect(calls[3].prompt).toContain(drawing)
  expect(calls[6].prompt).toContain('[codex critique]')
  expect(calls[6].agent).toBe('claude')
  expect(events.filter(e => e.type === 'canvas.updated')).toHaveLength(1)
  expect(events.some(e => e.type === 'message.delta')).toBe(true)
  expect(events.filter(e => e.type === 'message.process').slice(0, 4).map(e => e.event.kind))
    .toEqual(['thinking', 'tool_use', 'tool_result', 'raw'])
  const spec = storage.exportSpecMarkdown(session)
  for (const value of ['架构设计', '观点-codex', '共识', 'v2', 'claude 更新画布']) expect(spec).toContain(value)
})

it('routes chat mentions and shares recent history and manual edits', async () => {
  const { session, council, calls, canvasManager } = setup()
  session.mode = 'chat'
  await council.startRun(session, '@codex 请评审')
  canvasManager.update(session, { author: 'user', xml: drawing })
  await council.startRun(session, '@agy @claude 继续')
  expect(calls.map(o => o.agent)).toEqual(['codex', 'claude', 'agy'])
  expect(calls[1].prompt).toContain('回复-codex')
  expect(calls[1].prompt).toContain(drawing)
  await council.startRun(session, '@all')
  expect(calls).toHaveLength(6)
})

it('keeps file references in the prompt without treating filenames as mentions', async () => {
  const { session, council, calls } = setup()
  session.mode = 'chat'
  const prompt = '请重点参考工作区文件：docs/@codex.md, src/index.ts\n\n@claude 请评审'
  await council.startRun(session, prompt)
  expect(calls.map(call => call.agent)).toEqual(['claude'])
  expect(calls[0].prompt).toContain(prompt)
})

it('isolates rejected seats and nonzero exits', async () => {
  const { council, session } = setup(async o => {
    if (o.agent === 'codex') throw new Error('未安装')
    return { text: '完成', exitCode: o.agent === 'agy' ? 1 : 0 }
  })
  await council.startRun(session, '讨论')
  expect(session.messages[2].error).toBe('未安装')
  expect(session.messages[3].status).toBe('error')
  expect(session.messages.at(-1)).toMatchObject({ phase: 'synthesis', status: 'done' })
  expect(session.isRunning).toBe(false)
})

it('aborts all seats and skips later phases', async () => {
  const { council, session, calls } = setup(o => new Promise(resolve => {
    o.signal!.addEventListener('abort', () => resolve({ text: '', exitCode: null }))
  }))
  const done = council.startRun(session, '讨论', ['claude', 'agy'])
  council.stopRun(session.id)
  await done
  expect(calls).toHaveLength(2)
  expect(calls.every(o => o.signal?.aborted)).toBe(true)
  expect(session.isRunning).toBe(false)
})

it('checks scribe fences during critique and ignores other agents’ XML', async () => {
  const { session, council, calls } = setup(async ({ agent, prompt }) => {
    if (!prompt.includes('交叉挑刺')) return { text: '讨论', exitCode: 0 }
    const xml = drawing.replace('服务', agent)
    return { text: '```drawio-xml\n' + xml + '\n```', exitCode: 0 }
  })
  await council.startRun(session, '设计')
  expect(session.canvasVersions).toHaveLength(2)
  expect(session.canvasVersions[1].author).toBe('claude')
  expect(calls.at(-1)?.prompt).toContain('value="claude"')
})
