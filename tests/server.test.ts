import { spawn } from 'node:child_process'
import { once, EventEmitter } from 'node:events'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import type { WsServerEvent } from '../shared/types.js'
import type { CliRunOptions } from '../server/cli/runner.js'
import { createServer } from '../server/index.js'
import { blank, drawing, fixture } from './fixtures.js'

async function start() {
  const state = fixture()
  const calls: CliRunOptions[] = []
  const server = createServer({
    storage: state.storage, webRoot: state.workspacePath,
    runner: { async run(options) { calls.push(options); return { text: '完成', exitCode: 0 } } },
  })
  vi.spyOn(server, 'address').mockReturnValue({ address: '127.0.0.1', port: 4310, family: 'IPv4' })
  const origin = 'http://127.0.0.1:4310'
  // Drive Node's request listener without requiring permission to bind a port.
  function fetch(url: string, options?: { method?: string; body?: string }) {
    return new Promise<Response>(resolve => {
      const request = Object.assign(Readable.from([Buffer.from(options?.body ?? '')]), {
        headers: { host: '127.0.0.1:4310' }, method: options?.method ?? 'GET', url: new URL(url).pathname + new URL(url).search,
      })
      let status = 200
      server.emit('request', request, {
        writeHead(code: number) { status = code },
        setHeader() {},
        end(body: string | Buffer) { resolve(new Response(body.toString(), { status })) },
      })
    })
  }
  return { ...state, calls, server, origin, fetch, url: origin + '/api/sessions/' + state.session.id }
}

it('serves health, providers, sessions, snapshots, exports and SPA routes', async () => {
  const { origin, fetch, server, url, workspacePath, session } = await start()
  try {
    expect(await (await fetch(origin + '/api/health')).json()).toEqual({ ok: true })
    expect(await (await fetch(origin + '/api/providers')).json()).toHaveLength(3)
    const sessions = origin + '/api/sessions'
    const post = (path: string, data: object, method = 'POST') => fetch(path, { method, body: JSON.stringify(data) })
    expect((await post(sessions, { workspacePath })).status).toBe(201)
    expect(await (await fetch(sessions)).json()).toHaveLength(2)
    expect(await (await fetch(url)).json()).toEqual(session)
    expect(await (await post(url, { scribe: 'agy' }, 'PATCH')).json()).toMatchObject({ scribe: 'agy' })
    expect(await (await post(url + '/canvas', { author: 'codex', xml: drawing, force: true })).json())
      .toMatchObject({ code: 'NOT_SCRIBE' })
    expect((await post(url + '/canvas', { xml: drawing })).ok).toBe(true)
    expect(await (await fetch(url + '/export/drawio')).text()).toBe(drawing)
    expect(await (await post(url + '/canvas/rollback', { version: 1 })).json()).toMatchObject({ version: { xml: blank, version: 3 } })
    expect(await (await fetch(url + '/export/spec')).text()).toContain('回滚至 v1')
    writeFileSync(join(workspacePath, 'index.html'), '<main/>')
    expect(await (await fetch(origin + '/history')).text()).toBe('<main/>')
  } finally { server.ws.close() }
}, 15000)

it('routes WS commands by subscription and runs injected MCP over both wire formats', async () => {
  const { server, fetch, session, calls, storage, workspacePath } = await start()
  const events: WsServerEvent[] = []
  const client = Object.assign(new EventEmitter(), {
    readyState: 1, send(raw: string) { events.push(JSON.parse(raw)) },
  })
  server.ws.emit('connection', client)
  const send = (type: string, data = {}) => client.emit('message', JSON.stringify({ type, sessionId: session.id, ...data }))
  try {
    send('session.subscribe')
    const next = join(workspacePath, 'next')
    mkdirSync(next)
    session.agentSessionIds = { claude: 'previous' }
    send('session.update', { workspacePath: next })
    expect(events.at(-1)).toEqual({ type: 'session.snapshot', session })
    expect(session.agentSessionIds).toEqual({})
    expect(session.workspacePath).toBe(next)
    session.isRunning = true
    send('session.update', { workspacePath })
    expect(events.at(-1)).toMatchObject({ type: 'error', message: '请先停止当前讨论再切换工作区' })
    expect(session.workspacePath).toBe(next)
    session.isRunning = false
    send('session.update', { workspacePath })
    send('session.update', { mode: 'chat', scribe: 'codex' })
    send('canvas.update', { sessionId: storage.createSession({ workspacePath }).id, xml: drawing })
    send('run.start', { prompt: '@codex 讨论' })
    await expect.poll(() => events.at(-1)).toMatchObject({ type: 'run.status', isRunning: false })
    expect(events[0].type).toBe('session.snapshot')
    expect(events.some(e => e.type === 'canvas.updated')).toBe(false)
    const command = calls[0].mcpServerCommand!
    async function run(author: string) {
      // Forward the child process's fetch calls to the same in-memory HTTP handler.
      const bridge = join(workspacePath, 'bridge.mjs')
      writeFileSync(bridge, `
        globalThis.fetch = (url, options) => new Promise(resolve => {
          process.once('message', ({ status, body }) => resolve(new Response(body, { status })))
          process.send({ url, method: options.method, body: options.body })
        })
      `)
      const child = spawn(command.command, ['--import', pathToFileURL(bridge).href, ...command.args!], {
        stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
        cwd: workspacePath, env: { ...process.env, ...command.env, COUNCIL_AGENT_ID: author },
      })
      child.on('message', async (request: { url: string; method?: string; body?: string }) => {
        const response = await fetch(request.url, request)
        child.send({ status: response.status, body: await response.text() })
      })
      let stdout = ''
      let stderr = ''
      child.stdout!.setEncoding('utf8').on('data', data => { stdout += data })
      child.stderr!.on('data', data => { stderr += data })
      const closed = once(child, 'close')
      const rpc = (method: string, id?: number, params?: object) => JSON.stringify({ jsonrpc: '2.0', method, id, params })
      const update = rpc('tools/call', 3, { name: 'canvas_update', arguments: { xml: drawing, summary: '中文说明' } })
      child.stdin!.write(rpc('initialize', 1) + '\n' + rpc('notifications/initialized') + '\n' + rpc('tools/list', 2) + '\n')
      child.stdin!.write('Content-Length: ' + Buffer.byteLength(update) + '\r\n')
      child.stdin!.end('\r\n' + update + '\n' + rpc('tools/call', 4, { name: 'canvas_read' }) + '\n' +
        rpc('tools/call', 5, { name: 'canvas_list_versions' }) + '\n' +
        rpc('tools/call', 6, { name: 'canvas_update', arguments: { xml: '<mxfile>', summary: '错误' } }) + '\n')
      expect((await closed)[0], stderr).toBe(0)
      const [init, list, header] = stdout.split('\n')
      const size = Number(/^Content-Length: (\d+)/.exec(header)![1])
      const tail = Buffer.from(stdout.slice(stdout.indexOf('\r\n\r\n') + 4))
      const framed = tail.subarray(0, size).toString()
      const remaining = tail.subarray(size).toString().trim().split('\n')
      return [init, list, framed, ...remaining].map(line => JSON.parse(line).result)
    }
    const denied = await run('claude')
    expect(denied[2].isError).toBe(true)
    expect(denied[2].content[0].text).toContain('NOT_SCRIBE')
    const [init, list, update, read, versions, invalid] = await run('codex')
    expect(init.protocolVersion).toBe('2024-11-05')
    expect(list.tools).toHaveLength(3)
    expect(update.isError).toBeFalsy()
    expect(JSON.parse(read.content[0].text)).toMatchObject({ version: 2, xml: drawing, scribe: 'codex' })
    expect(JSON.parse(versions.content[0].text)[1]).toMatchObject({ summary: '中文说明', author: 'codex' })
    expect(invalid.isError).toBe(true)
    expect(invalid.content[0].text).toContain('INVALID_XML')
    expect(events.filter(e => e.type === 'canvas.updated')).toHaveLength(1)
    send('canvas.rollback', { version: 1 })
    await expect.poll(() => events.at(-1)).toMatchObject({ type: 'canvas.updated', version: { version: 3 } })
  } finally { client.emit('close'); server.ws.close() }
}, 15000)

it('browses directories, searches files and switches workspaces only while idle', async () => {
  const { server, fetch, origin, url, workspacePath, session, dataDir } = await start()
  try {
    const next = join(workspacePath, '.hidden')
    mkdirSync(next)
    writeFileSync(join(next, 'hello.ts'), '')
    writeFileSync(join(next, 'other.md'), '')
    expect(existsSync(join(workspacePath, '.council-canvas'))).toBe(false)
    expect(existsSync(join(dataDir, 'sessions', session.id, 'session.json'))).toBe(true)
    const listing = origin + '/api/fs/list?hidden=1&path=' + encodeURIComponent(workspacePath)
    expect(await (await fetch(listing)).json()).toMatchObject({
      path: workspacePath, entries: [{ name: '.hidden', path: next }], recentWorkspaces: [workspacePath],
    })
    const patch = (path: string) => fetch(url, { method: 'PATCH', body: JSON.stringify({ workspacePath: path }) })
    session.agentSessionIds = { codex: 'old' }
    expect((await patch(next + '/missing')).status).toBe(400)
    expect((await patch(workspacePath + '/.')).ok).toBe(true)
    expect(session.agentSessionIds).toEqual({ codex: 'old' })
    session.isRunning = true
    const blocked = await patch(next)
    expect(blocked.status).toBe(400)
    expect(await blocked.json()).toEqual({ error: '请先停止当前讨论再切换工作区' })
    expect(session.workspacePath).toBe(workspacePath)
    session.isRunning = false
    expect((await patch(next)).ok).toBe(true)
    expect(session.agentSessionIds).toEqual({})
    expect(await (await fetch(url + '/files?q=HELLO')).json()).toEqual({ workspacePath: next, files: ['hello.ts'] })
  } finally { server.ws.close() }
})
