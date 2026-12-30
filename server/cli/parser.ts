import { stripVTControlCharacters } from 'node:util'
import type { AgentId } from '../../shared/types.js'

export type CliEvent =
  | { type: 'session_id'; sessionId: string }
  | { type: 'thinking' | 'text_delta' | 'final_text' | 'raw' | 'error'; text: string }
  | { type: 'tool_use' | 'tool_result'; toolName: string; text: string }

type Data = Record<string, unknown>

function record(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
}

function firstString(...values: unknown[]): string {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0) ?? ''
}

function detail(value: unknown): string {
  if (value == null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function parseBlock(block: Data): CliEvent[] {
  const message = record(block.message)
  const text = firstString(
    block.text, block.content, block.delta, record(block.delta).text,
    block.message, message.content, message.text, block.value,
  )
  const toolName = firstString(block.name, block.tool_name, block.tool, block.tool_use_id, 'tool')
  switch (block.type) {
    case 'thinking':
    case 'thinking_delta':
    case 'thought':
    case 'reasoning': {
      const thought = firstString(block.thinking, block.thought, text)
      return thought ? [{ type: 'thinking', text: thought }] : []
    }
    case 'tool_call':
    case 'tool_use':
      return [{ type: 'tool_use', toolName, text: detail(block.input ?? block.arguments ?? block.args ?? text) }]
    case 'tool_result':
      return [{ type: 'tool_result', toolName, text: detail(block.output ?? block.result ?? block.content ?? text) }]
    case 'text':
    case 'text_delta':
    case 'delta':
    case 'content':
    case 'message':
      return text ? [{ type: 'text_delta', text }] : []
    default:
      return []
  }
}

function parseCodex(data: Data): CliEvent[] {
  if (data.type !== 'item.started' && data.type !== 'item.completed') return []
  const item = record(data.item)
  const completed = data.type === 'item.completed'
  switch (item.type) {
    case 'reasoning':
      return parseBlock(item)
    case 'agent_message': {
      const text = firstString(item.text)
      return text ? [{ type: completed ? 'final_text' : 'text_delta', text }] : []
    }
    case 'command_execution':
      return [{
        type: completed ? 'tool_result' : 'tool_use',
        toolName: 'command_execution',
        text: completed ? firstString(item.aggregated_output, item.output, item.command) : firstString(item.command),
      }]
    case 'mcp_tool_call':
      return [{
        type: completed ? 'tool_result' : 'tool_use',
        toolName: firstString(item.tool, item.name, 'mcp'),
        text: detail(completed ? item.error ?? item.result : item.arguments),
      }]
    default:
      return []
  }
}

// An empty array consumes a known protocol event. Undefined delegates to legacy parsing.
function parseAgy(data: Data): CliEvent[] | undefined {
  const { event } = data
  if (event !== 'init' && event !== 'step_update' && event !== 'result') return
  const payload = record(data[event])
  if (event === 'result' && typeof data.result === 'string') return

  const events: CliEvent[] = []
  const sessionId = firstString(payload.conversation_id, data.conversation_id, data.session_id)
  if (sessionId) events.push({ type: 'session_id', sessionId })
  if (event === 'init') return events

  if (event === 'result') {
    const { status, response, error } = payload
    if (error || (status != null && status !== 'SUCCESS')) {
      const text = firstString(record(error).message, error, payload.message, detail(error || status))
      events.push({ type: 'error', text: text || 'agy failed' })
    }
    if (typeof response === 'string' && response) events.push({ type: 'final_text', text: response })
    return events
  }

  const step = payload
  if (step.step_type === 'user_input') return events
  const thought = firstString(step.thinking_delta, step.thought_delta, step.thinking, step.thought)
  if (thought) events.push({ type: 'thinking', text: thought })
  if (typeof step.text_delta === 'string' && step.text_delta) {
    events.push({ type: 'text_delta', text: step.text_delta })
  }

  const kind = firstString(step.step_type)
  if (kind.includes('tool') || step.tool_name || step.tool || step.tool_call || step.tool_result != null) {
    const call = record(step.tool_call ?? step.tool)
    const result = record(step.tool_result)
    const completed = kind.includes('result') || step.tool_result != null ||
      step.output != null || step.result != null || step.state === 'DONE'
    events.push(...parseBlock({
      ...step, ...call, ...result,
      type: completed ? 'tool_result' : 'tool_use',
      name: firstString(step.tool_name, step.tool, call.tool_name, call.name, call.tool, result.name, step.name),
      output: result.output ?? result.result ?? result.content ?? step.tool_result ?? step.output ?? call.output,
    }))
  }
  return events
}

function parseContent(agent: AgentId, data: Data): CliEvent[] {
  if (data.type === 'error' || data.type === 'turn.failed' || data.is_error === true) {
    const error = record(data.error)
    const text = firstString(error.message, data.error, data.message, data.result)
    return [{ type: 'error', text: text || detail(data.errors ?? data) }]
  }
  if (agent === 'codex') return parseCodex(data)
  if (data.type === 'result' || (!data.type && typeof data.result === 'string')) {
    const text = firstString(data.result, data.text, data.content, record(data.result).text)
    return text ? [{ type: 'final_text', text }] : []
  }
  if (data.type === 'stream_event') {
    const event = record(data.event)
    return parseBlock(record(event.delta ?? event.content_block))
  }

  const message = record(data.message)
  const content = message.content ?? data.content
  const fromUser = data.type === 'user' || data.role === 'user' || message.role === 'user'
  if (Array.isArray(content) && data.type !== 'tool_result') {
    return content.flatMap((value) => {
      const block = record(value)
      // User text may echo the prompt. Only tool replies belong in the process stream.
      if (fromUser && block.type !== 'tool_result') return []
      return parseBlock(block)
    })
  }
  if (agent === 'agy') {
    if (fromUser && data.type !== 'tool_result') return []
    if (data.type === 'assistant') return parseBlock({ ...data, type: 'message' })
    if (data.type) return parseBlock(data)
    for (const type of ['tool_call', 'tool_use', 'tool_result']) {
      if (data[type] != null) return parseBlock({ ...data, ...record(data[type]), type, value: data[type] })
    }
    if (data.thinking || data.thought) return parseBlock({ ...data, type: 'thinking' })
    return parseBlock({ ...data, type: 'text' })
  }
  return []
}

export function parseCliStreamLine(agent: AgentId, rawLine: string): CliEvent[] {
  const line = stripVTControlCharacters(rawLine).trim()
  if (!line) return []
  const raw: CliEvent = { type: 'raw', text: line }
  try {
    const data = record(JSON.parse(line))
    if (agent === 'agy') {
      const parsed = parseAgy(data)
      if (parsed) return parsed
    }
    const events: CliEvent[] = []
    const sessionId = agent === 'codex' ? firstString(data.thread_id) : firstString(data.session_id, data.conversation_id)
    if (sessionId) events.push({ type: 'session_id', sessionId })
    events.push(...parseContent(agent, data))
    return events.length ? events : [raw]
  } catch {
    return [raw]
  }
}

export function extractDrawioXmlBlocks(markdown: string): string[] {
  const blocks: string[] = []
  const fence = /^[ \t]*```(drawio-xml|xml)[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gim
  for (const match of markdown.matchAll(fence)) {
    const xml = match[2].trim()
    if (xml && (match[1].toLowerCase() === 'drawio-xml' || /<(?:mxfile|mxGraphModel)(?=[\s/>])/.test(xml))) {
      blocks.push(xml)
    }
  }
  return blocks
}
