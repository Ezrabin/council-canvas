import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer as httpServer, type IncomingMessage } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import type { AgentId, SessionState, WsClientCommand, WsServerEvent } from '../shared/types.js'
import { activeCanvas, CanvasManager } from './canvas/manager.js'
import { detectProviders } from './cli/detect.js'
import { LocalCliRunner, type CliRunner } from './cli/runner.js'
import { listDirectory, listWorkspaceFiles, pickSystemFolder, validateDirectory } from './fs.js'
import { CouncilOrchestrator } from './orchestrator/council.js'
import { agents, SessionStorage, type SessionOptions } from './storage.js'

const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 4310)
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
}
const isAgent = (value: unknown): value is AgentId => agents.some(id => id === value)
const describe = (error: unknown) => error instanceof Error ? error.message : String(error)

function settings(input: SessionOptions) {
  const { mode, engine, scribe, title } = input
  const patch: SessionOptions = {}
  if (mode !== undefined) {
    if (!['independent', 'roundtable', 'chat'].includes(mode)) throw new Error('讨论模式无效')
    patch.mode = mode
  }
  if (scribe !== undefined) {
    if (!isAgent(scribe)) throw new Error('执笔席位无效')
    patch.scribe = scribe
  }
  if (engine !== undefined) {
    if (engine !== 'drawio') throw new Error('该画布引擎暂未支持')
    patch.engine = engine
  }
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) throw new Error('会话标题无效')
    patch.title = title.trim()
  }
  return patch
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16 * 1024 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString() || '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要 JSON 对象')
  return value
}

function allowed(req: IncomingMessage) {
  const local = ['localhost', '127.0.0.1', '[::1]', host]
  try {
    return local.includes(new URL('http://' + req.headers.host).hostname) &&
      (!req.headers.origin || local.includes(new URL(req.headers.origin).hostname))
  } catch { return false }
}

export function createServer(options: {
  storage?: SessionStorage
  runner?: CliRunner
  providers?: typeof detectProviders
  webRoot?: string
} = {}) {
  const storage = options.storage ?? new SessionStorage()
  const canvasManager = new CanvasManager(storage)
  const providers = options.providers ?? detectProviders
  const webRoot = resolve(options.webRoot ?? fileURLToPath(new URL('../dist/web', import.meta.url)))
  const subscriptions = new Map<WebSocket, string>()
  function broadcast(event: WsServerEvent) {
    const id = event.type === 'session.snapshot' ? event.session.id : event.sessionId
    const json = JSON.stringify(event)
    for (const [client, subscribed] of subscriptions) {
      if (subscribed === id && client.readyState === WebSocket.OPEN) client.send(json)
    }
  }
  function patch(session: SessionState, input: SessionOptions) {
    const changes = settings(input)
    if (input.workspacePath !== undefined) {
      if (session.isRunning) throw new Error('请先停止当前讨论再切换工作区')
      changes.workspacePath = validateDirectory(input.workspacePath)
      if (changes.workspacePath !== session.workspacePath) session.agentSessionIds = {}
    }
    Object.assign(session, changes)
    storage.saveSession(session)
    broadcast({ type: 'session.snapshot', session })
    return session
  }
  function change(session: SessionState, input: { author?: AgentId | 'user'; xml?: string; summary?: string; version?: number }, rollback: boolean) {
    const { author = 'user', xml, summary, version } = input
    if (author !== 'user' && !isAgent(author)) throw new Error('作者无效')
    if (summary !== undefined && typeof summary !== 'string') throw new Error('摘要无效')
    const result = rollback ? canvasManager.rollback(session, version ?? -1, author)
      : canvasManager.update(session, { author, xml: typeof xml === 'string' ? xml : '', summary })
    if (result.ok) broadcast({ type: 'canvas.updated', sessionId: session.id, version: result.version })
    return result
  }

  const server = httpServer(async (req, res) => {
    function json(data: unknown, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    try {
      if (!allowed(req)) return json({ error: '来源无效' }, 403)
      const method = req.method
      const { pathname: path, searchParams } = new URL(req.url!, 'http://localhost')
      if (method === 'GET' && path === '/api/fs/list') {
        const listing = listDirectory(searchParams.get('path') || undefined, searchParams.get('hidden') === '1')
        return json({ ...listing, recentWorkspaces: storage.listRecentWorkspaces() })
      }
      if (method === 'POST' && path === '/api/fs/pick-folder') {
        return json(await pickSystemFolder((await readBody(req)).initialPath))
      }
      if (method === 'GET' && path === '/api/health') return json({ ok: true })
      if (method === 'GET' && path === '/api/providers') return json(await providers())
      if (path === '/api/sessions') {
        if (method === 'GET') return json(storage.listSessions())
        if (method === 'POST') {
          const data = await readBody(req)
          return json(storage.createSession({ ...settings(data), workspacePath: data.workspacePath }), 201)
        }
      }
      const route = /^\/api\/sessions\/([^/]+)(.*)$/.exec(path)
      if (route) {
        const session = storage.getSession(route[1])
        if (!session) return json({ error: '会话不存在' }, 404)
        const action = method + ' ' + route[2]
        switch (action) {
          case 'GET ': return json(session)
          case 'PATCH ': return json(patch(session, await readBody(req)))
          case 'GET /files': return json({ workspacePath: session.workspacePath,
            files: listWorkspaceFiles(session.workspacePath, searchParams.get('q') ?? '') })
          case 'GET /canvas': return json({ ...activeCanvas(session), scribe: session.scribe,
            versions: session.canvasVersions.map(({ xml, ...meta }) => meta) })
          case 'POST /canvas':
          case 'POST /canvas/rollback': {
            const result = change(session, await readBody(req), route[2].endsWith('/rollback'))
            return json(result, result.ok ? 200 : result.code === 'NOT_SCRIBE' ? 403 : 400)
          }
          case 'GET /export/spec':
          case 'GET /export/drawio': {
            const spec = route[2].endsWith('/spec')
            res.setHeader('Content-Disposition', 'attachment; filename="' + (spec ? 'SPEC.md' : 'canvas.drawio') + '"')
            res.setHeader('Content-Type', spec ? 'text/markdown; charset=utf-8' : 'application/xml; charset=utf-8')
            res.end(spec ? storage.exportSpecMarkdown(session) : activeCanvas(session).xml)
            return
          }
        }
      }
      const index = join(webRoot, 'index.html')
      if (method === 'GET' && !path.startsWith('/api/') && existsSync(index)) {
        const file = resolve(webRoot, '.' + decodeURIComponent(path))
        const target = file.startsWith(webRoot + sep) && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : index
        res.setHeader('Content-Type', types[extname(target)] ?? 'application/octet-stream')
        res.end(readFileSync(target))
        return
      }
      json({ error: '路径不存在' }, 404)
    } catch (error) { json({ error: describe(error) }, 400) }
  })

  const council = new CouncilOrchestrator({
    runner: options.runner ?? new LocalCliRunner(), storage, canvasManager, broadcast,
    availableAgents: async () => (await providers()).filter(p => p.available).map(p => p.id),
    getServerOrigin() {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('服务尚未监听')
      const hostname = address.family === 'IPv6' ? `[${address.address === '::' ? '::1' : address.address}]`
        : address.address === '0.0.0.0' ? '127.0.0.1' : address.address
      return `http://${hostname}:${address.port}`
    },
  })
  const ws = new WebSocketServer({ server, path: '/ws', verifyClient: (info: { req: IncomingMessage }) => allowed(info.req) })
  ws.on('connection', client => {
    client.on('error', () => client.terminate())
    client.on('close', () => subscriptions.delete(client))
    client.on('message', async raw => {
      let sessionId: string | undefined
      try {
        const cmd: WsClientCommand = JSON.parse(raw.toString())
        sessionId = cmd.sessionId
        const session = storage.getSession(sessionId)
        if (!session) throw new Error('会话不存在')
        switch (cmd.type) {
          case 'session.subscribe':
            subscriptions.set(client, sessionId)
            client.send(JSON.stringify({ type: 'session.snapshot', session }))
            break
          case 'session.update': patch(session, cmd); break
          case 'run.start':
            if (cmd.agents !== undefined && (!Array.isArray(cmd.agents) || !cmd.agents.every(isAgent))) {
              throw new Error('席位无效')
            }
            await council.startRun(session, cmd.prompt, cmd.agents)
            break
          case 'run.stop': council.stopRun(sessionId); break
          case 'canvas.update':
          case 'canvas.rollback': {
            const result = change(session, { ...cmd, author: 'user' }, cmd.type === 'canvas.rollback')
            if (!result.ok) throw new Error(result.error)
            break
          }
          default: throw new Error('未知命令')
        }
      } catch (error) {
        if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ type: 'error', sessionId, message: describe(error) }))
      }
    })
  })
  return Object.assign(server, { ws })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(port, host, () => console.log(`Council Canvas http://${host}:${port}`))
}
