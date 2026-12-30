import type { AgentId, DiscussionMode } from '../../shared/types'

export const agents = ['claude', 'codex', 'agy'] as const
export const names: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', agy: 'AGY' }
export const modes: Record<DiscussionMode, string> = {
  roundtable: '圆桌互怼', independent: '独立对比', chat: '自由群聊',
}
