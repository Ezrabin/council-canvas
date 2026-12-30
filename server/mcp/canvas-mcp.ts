const { COUNCIL_API_URL: origin, COUNCIL_SESSION_ID: session, COUNCIL_AGENT_ID: author } = process.env
const empty = { type: 'object', properties: {}, additionalProperties: false }
const tools = [
  { name: 'canvas_read', description: '读取当前版本、执笔人、修改说明及完整 XML', inputSchema: empty },
  { name: 'canvas_update', description: '执笔人提交完整 Draw.io XML 和修改说明', inputSchema: {
    type: 'object', required: ['xml', 'summary'], additionalProperties: false,
    properties: { xml: { type: 'string' }, summary: { type: 'string' } },
  } },
  { name: 'canvas_list_versions', description: '列出历史版本、作者及修改说明', inputSchema: empty },
]

async function call(name: string, args?: Record<string, unknown>) {
  try {
    if (!origin || !session || !author || !['claude', 'codex', 'agy'].includes(author)) {
      throw new Error('缺少有效的圆桌服务地址、会话或席位配置')
    }
    const update = name === 'canvas_update'
    if (update && (typeof args?.xml !== 'string' || typeof args.summary !== 'string')) {
      throw new Error('请提供完整 XML 和修改说明')
    }
    const response = await fetch(`${origin}/api/sessions/${encodeURIComponent(session)}/canvas`, {
      signal: AbortSignal.timeout(15000),
      ...(update ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author, xml: args?.xml, summary: args?.summary }),
      } : {}),
    })
    const data = await response.json()
    if (!response.ok || data.ok === false) throw new Error([data.code, data.error || response.statusText].filter(Boolean).join('：'))
    const { versions, ...current } = data
    return { content: [{ type: 'text', text: JSON.stringify(name === 'canvas_list_versions' ? versions : current) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: String(error) }] }
  }
}

async function dispatch(body: string, framed: boolean) {
  function send(id: unknown, payload: object) {
    const json = JSON.stringify({ jsonrpc: '2.0', id, ...payload })
    process.stdout.write(framed ? `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}` : json + '\n')
  }
  let request
  try { request = JSON.parse(body) } catch {
    return send(null, { error: { code: -32700, message: 'JSON 解析失败' } })
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return send(null, { error: { code: -32600, message: '无效请求' } })
  }
  const { id, method, params } = request
  if (id === undefined) return // Includes notifications/initialized.
  switch (method) {
    case 'initialize':
      return send(id, { result: { protocolVersion: '2024-11-05', capabilities: { tools: {} },
        serverInfo: { name: 'council_canvas', version: '0.1.0' } } })
    case 'ping': return send(id, { result: {} })
    case 'tools/list': return send(id, { result: { tools } })
    case 'tools/call':
      if (!tools.some(t => t.name === params?.name)) {
        return send(id, { error: { code: -32602, message: '未知画布工具' } })
      }
      return send(id, { result: await call(params.name, params.arguments) })
    default: return send(id, { error: { code: -32601, message: '未知方法' } })
  }
}

// Content-Length counts UTF-8 bytes, including when a chunk ends mid-character.
let buffer = Buffer.alloc(0)
for await (const chunk of process.stdin) {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length) {
    const newline = buffer.indexOf(10)
    if (newline < 0) break
    const line = buffer.toString('utf8', 0, newline).trim()
    const header = /^content-length:\s*(\d+)$/i.exec(line)
    if (header) {
      const separator = buffer.indexOf('\r\n\r\n')
      if (separator < 0) break
      const end = separator + 4 + Number(header[1])
      if (buffer.length < end) break
      await dispatch(buffer.toString('utf8', separator + 4, end), true)
      buffer = buffer.subarray(end)
    } else {
      buffer = buffer.subarray(newline + 1)
      if (line) await dispatch(line, false)
    }
  }
}
export {}
