export type AgentId = 'claude' | 'codex' | 'agy'
export type DiscussionMode = 'independent' | 'roundtable' | 'chat'
export type CanvasEngineId = 'drawio' | 'excalidraw' | 'mermaid'

export interface ProviderStatus {
  id: AgentId
  name: string
  available: boolean
  commandPath: string | null
  version: string | null
  error?: string
}

export interface ProcessEvent {
  id: string
  timestamp: string
  kind: 'thinking' | 'tool_use' | 'tool_result' | 'status' | 'raw' | 'error'
  title: string
  detail?: string
  toolName?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'agent' | 'system'
  agentId?: AgentId
  phase?: 'initial' | 'critique' | 'synthesis' | 'reply'
  content: string
  status: 'streaming' | 'done' | 'error'
  processEvents: ProcessEvent[]
  startedAt: string
  finishedAt?: string
  durationMs?: number
  error?: string
}

export interface CanvasVersion {
  version: number
  engine: CanvasEngineId
  xml: string
  author: AgentId | 'user' | 'system'
  summary: string
  changedCellIds: string[]
  createdAt: string
}

export interface SessionState {
  id: string
  title: string
  workspacePath: string
  mode: DiscussionMode
  scribe: AgentId
  engine: CanvasEngineId
  agentSessionIds: Partial<Record<AgentId, string>>
  messages: ChatMessage[]
  canvasVersions: CanvasVersion[]
  activeCanvasVersion: number
  isRunning: boolean
  createdAt: string
  updatedAt: string
}

export type WsServerEvent =
  | { type: 'session.snapshot'; session: SessionState }
  | { type: 'message.start'; sessionId: string; message: ChatMessage }
  | { type: 'message.delta'; sessionId: string; messageId: string; delta: string }
  | { type: 'message.process'; sessionId: string; messageId: string; event: ProcessEvent }
  | { type: 'message.done'; sessionId: string; message: ChatMessage }
  | { type: 'canvas.updated'; sessionId: string; version: CanvasVersion }
  | { type: 'run.status'; sessionId: string; isRunning: boolean }
  | { type: 'error'; sessionId?: string; message: string }

export type WsClientCommand =
  | { type: 'session.subscribe'; sessionId: string }
  | { type: 'session.update'; sessionId: string; workspacePath?: string; mode?: DiscussionMode; scribe?: AgentId; engine?: CanvasEngineId }
  | { type: 'run.start'; sessionId: string; prompt: string; agents?: AgentId[] }
  | { type: 'run.stop'; sessionId: string }
  | { type: 'canvas.update'; sessionId: string; xml: string; summary?: string }
  | { type: 'canvas.rollback'; sessionId: string; version: number }
