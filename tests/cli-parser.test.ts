import { describe, expect, it } from 'vitest'
import { extractDrawioXmlBlocks, parseCliStreamLine } from '../server/cli/parser.js'
import type { AgentId } from '../shared/types.js'

function parse(agent: AgentId, data: unknown) {
  return parseCliStreamLine(agent, JSON.stringify(data))
}

describe('Claude Code stream-json', () => {
  it('extracts the session from init and the authoritative reply from result', () => {
    const session = { type: 'session_id', sessionId: 'c1' }
    expect(parse('claude', { type: 'system', subtype: 'init', session_id: 'c1' })).toEqual([session])
    expect(parse('claude', { type: 'result', session_id: 'c1', result: '完成' })).toEqual([
      session, { type: 'final_text', text: '完成' },
    ])
  })

  it('preserves the order of assistant blocks and structured tool input', () => {
    const content = [
      { type: 'thinking', thinking: '检查版本' },
      { type: 'tool_use', name: 'canvas_read', input: { version: 3 } },
      { type: 'text', text: '第三版' },
    ]
    expect(parse('claude', { type: 'assistant', message: { content } })).toEqual([
      { type: 'thinking', text: '检查版本' },
      { type: 'tool_use', toolName: 'canvas_read', text: '{"version":3}' },
      { type: 'text_delta', text: '第三版' },
    ])
  })

  it('keeps user tool results without copying user prompts into the reply', () => {
    const content = [
      { type: 'text', text: 'original prompt' },
      { type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' },
    ]
    expect(parse('claude', { type: 'user', message: { content } })).toEqual([
      { type: 'tool_result', toolName: 'tool-1', text: 'ok' },
    ])
  })

  it('preserves whitespace in text and thinking deltas', () => {
    const stream = (delta: unknown) => parse('claude', {
      type: 'stream_event', event: { type: 'content_block_delta', delta },
    })
    expect(stream({ type: 'text_delta', text: ' \n' })).toEqual([{ type: 'text_delta', text: ' \n' }])
    expect(stream({ type: 'thinking_delta', thinking: ' first' })).toEqual([{ type: 'thinking', text: ' first' }])
  })

  it('does not interpret an error result as a final reply', () => {
    expect(parse('claude', { type: 'result', is_error: true, result: 'denied' }))
      .toEqual([{ type: 'error', text: 'denied' }])
  })
})

describe('Codex exec --json', () => {
  const started = (item: unknown) => parse('codex', { type: 'item.started', item })
  const completed = (item: unknown) => parse('codex', { type: 'item.completed', item })

  it('distinguishes thread, reasoning, and agent message events', () => {
    expect(parse('codex', { type: 'thread.started', thread_id: 't1' }))
      .toEqual([{ type: 'session_id', sessionId: 't1' }])
    expect(completed({ type: 'reasoning', text: 'review' }))
      .toEqual([{ type: 'thinking', text: 'review' }])
    expect(started({ type: 'agent_message', text: 'par' }))
      .toEqual([{ type: 'text_delta', text: 'par' }])
    expect(completed({ type: 'agent_message', text: 'paragraph' }))
      .toEqual([{ type: 'final_text', text: 'paragraph' }])
  })

  it('separates command invocation and output', () => {
    const item = { type: 'command_execution', command: 'pwd' }
    expect(started(item)).toEqual([{ type: 'tool_use', toolName: 'command_execution', text: 'pwd' }])
    expect(completed({ ...item, aggregated_output: '/project\n' }))
      .toEqual([{ type: 'tool_result', toolName: 'command_execution', text: '/project\n' }])
  })

  it('normalizes MCP arguments, results and tool errors', () => {
    const item = { type: 'mcp_tool_call', server: 'council_canvas', tool: 'canvas_read', arguments: {} }
    expect(started(item)).toEqual([{ type: 'tool_use', toolName: 'canvas_read', text: '{}' }])
    expect(completed({ ...item, result: { content: [] } }))
      .toEqual([{ type: 'tool_result', toolName: 'canvas_read', text: '{"content":[]}' }])
    expect(completed({ ...item, error: { message: 'locked' } }))
      .toEqual([{ type: 'tool_result', toolName: 'canvas_read', text: '{"message":"locked"}' }])
  })

  it('reads both error shapes', () => {
    expect(parse('codex', { type: 'turn.failed', error: { message: 'offline' } }))
      .toEqual([{ type: 'error', text: 'offline' }])
    expect(parse('codex', { type: 'error', message: 'aborted' }))
      .toEqual([{ type: 'error', text: 'aborted' }])
  })
})

describe('Antigravity stream-json', () => {
  const step = (step_update: unknown) => parse('agy', { event: 'step_update', step_update })
  const result = (result: unknown) => parse('agy', { event: 'result', result })

  it('replays the agy 1.6.5 stream including the last newline without raw metadata', () => {
    const conversation_id = '156b4251-5310-422d-a74d-6ed1dbd4f247'
    const session = { type: 'session_id', sessionId: conversation_id }
    const reply = { conversation_id, step_index: 1, step_type: 'agent_response' }
    expect([
      parse('agy', { event: 'init', conversation_id,
        init: { cwd: '...', tools: ['canvas_read'], permission_mode: 'request-review' } }),
      step({ conversation_id, step_index: 0, state: 'DONE', step_type: 'user_input' }),
      step({ ...reply, state: 'ACTIVE', text_delta: '连通' }),
      step({ ...reply, state: 'DONE', text_delta: '\n', duration_seconds: 5.148609,
        usage: { input_tokens: 31395, output_tokens: 178, thinking_tokens: 176 } }),
      result({ conversation_id, status: 'SUCCESS', response: '连通\n', duration_seconds: 24.85081, num_turns: 1 }),
    ]).toEqual([
      [session],
      [session],
      [session, { type: 'text_delta', text: '连通' }],
      [session, { type: 'text_delta', text: '\n' }],
      [session, { type: 'final_text', text: '连通\n' }],
    ])
  })

  it('consumes heartbeats and echoed prompts even without a session ID', () => {
    expect(step({ state: 'DONE' })).toEqual([])
    expect(step({ step_type: 'user_input', text_delta: 'prompt' })).toEqual([])
    expect(result({ status: 'SUCCESS', response: '' })).toEqual([])
  })

  it.each(['thinking_delta', 'thought_delta', 'thinking', 'thought'])('streams %s before text', key => {
    expect(step({ [key]: 'plan', text_delta: 'reply' })).toEqual([
      { type: 'thinking', text: 'plan' }, { type: 'text_delta', text: 'reply' },
    ])
  })

  it('distinguishes nested tool calls from tool output', () => {
    expect(step({ step_type: 'tool_call', tool_call: { name: 'read', arguments: { id: 1 } } }))
      .toEqual([{ type: 'tool_use', toolName: 'read', text: '{"id":1}' }])
    expect(step({ step_type: 'tool_result', tool_name: 'read', tool_result: 'ok' }))
      .toEqual([{ type: 'tool_result', toolName: 'read', text: 'ok' }])
  })

  it('reports a failed status or explicit error and preserves any response', () => {
    expect(result({ status: 'FAILED' })).toEqual([{ type: 'error', text: 'FAILED' }])
    expect(result({ status: 'SUCCESS', error: { message: 'offline' }, response: 'partial' })).toEqual([
      { type: 'error', text: 'offline' }, { type: 'final_text', text: 'partial' },
    ])
  })

  it('accepts both session keys and thought variants', () => {
    expect(parse('agy', { conversation_id: 'a1', type: 'thought', content: 'plan' })).toEqual([
      { type: 'session_id', sessionId: 'a1' }, { type: 'thinking', text: 'plan' },
    ])
    expect(parse('agy', { session_id: 'a1', type: 'thinking', thinking: 'plan' })).toEqual([
      { type: 'session_id', sessionId: 'a1' }, { type: 'thinking', text: 'plan' },
    ])
  })

  it.each(['tool_call', 'tool_use'])('matches %s and tool_result', (type) => {
    expect(parse('agy', { type, tool_name: 'read', args: { id: 1 } }))
      .toEqual([{ type: 'tool_use', toolName: 'read', text: '{"id":1}' }])
    expect(parse('agy', { type: 'tool_result', name: 'read', output: 'ok' }))
      .toEqual([{ type: 'tool_result', toolName: 'read', text: 'ok' }])
  })

  it.each(['text', 'content', 'message', 'delta'])('accepts %s payloads', (type) => {
    expect(parse('agy', { type, [type]: 'part' })).toEqual([{ type: 'text_delta', text: 'part' }])
  })

  it('extracts nested message content and final results', () => {
    expect(parse('agy', { type: 'message', message: { content: 'hello' } }))
      .toEqual([{ type: 'text_delta', text: 'hello' }])
    expect(parse('agy', { type: 'result', result: 'hello world' }))
      .toEqual([{ type: 'final_text', text: 'hello world' }])
  })

  it('accepts untyped tool envelopes and skips echoed user content', () => {
    expect(parse('agy', { tool_call: { name: 'read', arguments: { id: 1 } } }))
      .toEqual([{ type: 'tool_use', toolName: 'read', text: '{"id":1}' }])
    expect(parse('agy', { tool_result: { name: 'read', content: 'ok' } }))
      .toEqual([{ type: 'tool_result', toolName: 'read', text: 'ok' }])
    expect(parse('agy', { type: 'message', role: 'user', content: 'prompt', session_id: 'a1' }))
      .toEqual([{ type: 'session_id', sessionId: 'a1' }])
  })
})

describe('mixed CLI output', () => {
  it('ignores blank lines and strips ANSI before parsing', () => {
    expect(parseCliStreamLine('agy', ' \x1b[0m\r\n')).toEqual([])
    expect(parseCliStreamLine('codex', '\x1b[31mwarning\x1b[0m'))
      .toEqual([{ type: 'raw', text: 'warning' }])
    expect(parseCliStreamLine('agy', '\x1b[32m{"text":"hello"}\x1b[0m'))
      .toEqual([{ type: 'text_delta', text: 'hello' }])
  })

  it.each(['starting...', '{"type":', 'null', '[]', '{"message":{"content":[null]}}'])
    ('preserves unrecognized or truncated lines as raw output: %s', (line) => {
      expect(parseCliStreamLine('claude', line)).toEqual([{ type: 'raw', text: line }])
    })
})

describe('extractDrawioXmlBlocks', () => {
  it('returns complete fenced blocks in order and preserves the XML declaration', () => {
    const xml = '<?xml version="1.0"?>\n<mxfile><diagram /></mxfile>'
    const markdown = [
      'diagram', '```drawio-xml', '<mxfile/>', '```',
      '```xml', xml, '```',
      '  ```XML ', '<mxGraphModel />', '  ```',
    ].join('\n')
    expect(extractDrawioXmlBlocks(markdown)).toEqual(['<mxfile/>', xml, '<mxGraphModel />'])
  })

  it('handles CRLF and ignores other XML, unrelated code and incomplete fences', () => {
    const markdown = [
      '<mxfile/>', '```xml', '<config/>', '```',
      '```xml', '<mxfileExtra/>', '```',
      '```html', '<mxfile/>', '```',
      '```xml', '<mxGraphModel/>', '```',
      '```drawio-xml', '<mxfile/>',
    ].join('\r\n')
    expect(extractDrawioXmlBlocks(markdown)).toEqual(['<mxGraphModel/>'])
  })
})
