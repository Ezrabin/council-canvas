import { useEffect, useRef, useState } from 'react'
import type { AgentId, ProviderStatus, SessionState, WsClientCommand, WsServerEvent } from '../../../shared/types'

type Settings = Partial<Pick<SessionState, 'mode' | 'scribe' | 'title'>>
type Input = Settings & { workspacePath?: string }
type Summary = Pick<SessionState, 'id' | 'title'>

async function api<T>(path: string, body?: object, method = 'POST'): Promise<T> {
  const response = await fetch('/api/' + path, body && {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || '请求失败')
  return value
}

export function applyEvent(state: SessionState, e: Exclude<WsServerEvent, { type: 'error' }>): SessionState {
  if (e.type === 'session.snapshot') return e.session.id === state.id ? e.session : state
  if (e.sessionId !== state.id) return state
  const { messages, canvasVersions } = state
  switch (e.type) {
    case 'message.start':
    case 'message.done':
      return { ...state, messages: messages.some(m => m.id === e.message.id)
        ? messages.map(m => m.id === e.message.id ? e.message : m) : [...messages, e.message] }
    case 'message.delta':
    case 'message.process':
      return { ...state, messages: messages.map(m => {
        if (m.id !== e.messageId || m.status !== 'streaming') return m
        return e.type === 'message.delta' ? { ...m, content: m.content + e.delta }
          : { ...m, processEvents: [...m.processEvents, e.event] }
      }) }
    case 'canvas.updated':
      if (e.version.version <= state.activeCanvasVersion) return state
      return { ...state, activeCanvasVersion: e.version.version, canvasVersions: [...canvasVersions, e.version] }
    case 'run.status': return { ...state, isRunning: e.isRunning }
  }
}

export function useCouncilWs() {
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [sessions, setSessions] = useState<Summary[]>([])
  const [session, setSession] = useState<SessionState>()
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  const socket = useRef<WebSocket | null>(null)
  const selected = useRef('')
  const sessionId = session?.id ?? ''

  function send(command: WsClientCommand) {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setError('连接已断开，请在重连后重试')
      return false
    }
    socket.current.send(JSON.stringify(command))
    return true
  }

  function selectSession(id: string) {
    selected.current = id
    setConnected(false)
    setError('')
    if (socket.current?.readyState === WebSocket.OPEN) send({ type: 'session.subscribe', sessionId: id })
  }

  async function createSession(input: Input) {
    try {
      const { id, title } = await api<SessionState>('sessions', input)
      setSessions(old => [{ id, title }, ...old])
      selectSession(id)
      return true
    } catch (cause) {
      setError('创建会话失败，' + String(cause))
      return false
    }
  }

  useEffect(() => {
    let disposed = false
    let retry: number
    let attempts = 0
    function connect() {
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws')
      socket.current = ws
      ws.onopen = () => {
        if (selected.current) send({ type: 'session.subscribe', sessionId: selected.current })
      }
      ws.onclose = () => {
        if (disposed) return
        setConnected(false)
        retry = window.setTimeout(connect, Math.min(30000, 500 * 2 ** attempts++))
      }
      ws.onmessage = ({ data }) => {
        if (disposed) return
        let event: WsServerEvent
        try { event = JSON.parse(data) } catch { return setError('无法解析服务端消息') }
        if (event.type === 'session.snapshot') {
          const { id, title } = event.session
          if (id !== selected.current) return
          attempts = 0
          setConnected(true)
          setSession(event.session)
          setSessions(list => list.map(s => s.id === id ? { id, title } : s))
        } else if (event.type === 'error') {
          if (!event.sessionId || event.sessionId === selected.current) setError(event.message)
        } else if (event.sessionId === selected.current) {
          setSession(old => old && applyEvent(old, event))
        }
      }
    }
    connect()
    const detect = () => api<ProviderStatus[]>('providers').then(setProviders).catch(() => setProviders([]))
    void detect()
    const timer = window.setInterval(detect, 60000)
    api<SessionState[]>('sessions').then(list => {
      if (disposed) return
      setSessions(list.map(({ id, title }) => ({ id, title })))
      if (list.length) selectSession(list[0].id)
      else void createSession({})
    }).catch(() => setError('无法加载会话，请检查本地服务并刷新页面'))
    return () => {
      disposed = true
      clearTimeout(retry)
      clearInterval(timer)
      socket.current?.close()
    }
  }, [])

  return {
    session, sessions, providers, connected, error, createSession, selectSession,
    dismissError: () => setError(''),
    sendPrompt: (prompt: string, agents?: AgentId[]) => send({ type: 'run.start', sessionId, prompt, agents }),
    stopRun: () => send({ type: 'run.stop', sessionId }),
    updateSettings(patch: Settings) {
      if (patch.title !== undefined) {
        void api('sessions/' + sessionId, patch, 'PATCH').catch(e => setError(String(e)))
      } else send({ type: 'session.update', sessionId, ...patch })
    },
    syncUserCanvas: (xml: string, summary?: string) => send({ type: 'canvas.update', sessionId, xml, summary }),
    rollbackCanvas: (version: number) => send({ type: 'canvas.rollback', sessionId, version }),
  }
}

export type Council = ReturnType<typeof useCouncilWs> & { session: SessionState }
