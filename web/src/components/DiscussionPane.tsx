import { memo, useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, CircleAlert, GitFork, Info, MessagesSquare, PenLine, Square } from 'lucide-react'
import type { AgentId, ChatMessage, DiscussionMode } from '../../../shared/types'
import type { Council } from '../hooks/useCouncilWs'
import { agents, modes, names } from '../labels'

const phases = { initial: '独立初评', critique: '交叉挑刺', synthesis: '主席综合', reply: '自由回复' }
const hints = {
  roundtable: '各席独立初评、交叉挑刺，最后由执笔席综合方案。',
  independent: '各席独立回答同一问题，方便逐一比较方案。',
  chat: '输入 @ 点名席位，围绕当前画布继续讨论。',
}

export function splitReply(content: string) {
  return content.split(/(```drawio-xml[\s\S]*?(?:```|$))/gi)
}

function Process({ message }: { message: ChatMessage }) {
  const live = message.status === 'streaming'
  const [open, setOpen] = useState(live)
  const [now, setNow] = useState(Date.now)
  const events = message.processEvents
  useEffect(() => {
    setOpen(live)
    if (!live) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [live])
  const duration = message.durationMs ?? Math.max(0, now - Date.parse(message.startedAt))
  return <div className="rounded-lg bg-black/20 text-xs text-slate-400">
    <button className="w-full" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronRight className={open ? 'rotate-90' : ''} />
      {live && <i className="dot animate-pulse text-emerald-400" />}
      {live ? '正在处理' : '已展示'} {events.length} 步思考与调用
      <span className="ml-auto font-mono">{(duration / 1000).toFixed(1)}s</span>
    </button>
    {open && <ol className="space-y-2 px-3 pb-3">
      {!events.length && <li>{live ? '等待席位响应…' : '暂无过程记录'}</li>}
      {events.map(e => <li key={e.id} className="border-l border-slate-700 pl-3">
        <b className={e.kind === 'error' ? 'text-rose-300' : 'text-slate-300'}>{e.title} {e.toolName}</b>
        <div className="whitespace-pre-wrap font-mono leading-5">{e.detail}</div>
      </li>)}
    </ol>}
  </div>
}

const Message = memo(function Message({ message: m, synced }: { message: ChatMessage; synced: boolean }) {
  if (m.role !== 'agent') return <div className={m.role === 'user' ? 'user-message' : 'text-slate-400'}>{m.content}</div>
  return <article className="panel space-y-3 p-3.5">
    <div className="flex items-center gap-2 text-xs">
      {m.agentId && <strong className={'badge ' + m.agentId}>{names[m.agentId]}</strong>}
      <span className="text-slate-400">{m.phase && phases[m.phase]}</span>
      <time className="ml-auto font-mono text-slate-500">{new Date(m.startedAt).toLocaleTimeString('zh-CN')}</time>
    </div>
    <Process message={m} />
    {m.content && <div className="whitespace-pre-wrap leading-6">{splitReply(m.content).map((part, i) =>
      i % 2 ? <div key={i} className="notice my-1 text-sky-300"><GitFork />
        {m.status === 'streaming' ? '正在生成架构图…' : synced ? '已同步最新架构图至右侧画布' : '已收起图稿，未确认同步'}
      </div> : part)}</div>}
    {m.status === 'error' && <div className="notice danger"><CircleAlert />{m.error || '席位响应失败'}</div>}
  </article>
})

export default function DiscussionPane({ council: c, flush }: { council: Council; flush: () => boolean }) {
  const { mode, scribe, messages, canvasVersions, isRunning } = c.session
  const [draft, setDraft] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const box = feed.current!
    const observer = new ResizeObserver(() => {
      if (follow.current) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' })
    })
    observer.observe(box.firstElementChild!)
    return () => observer.disconnect()
  }, [])
  function submit() {
    const prompt = draft.trim()
    if (!prompt || isRunning || !c.connected || !flush()) return
    const mentions = [...prompt.matchAll(/(?<![\w@])@(all|claude|codex|agy)\b/gi)].map(m => m[1].toLowerCase())
    const selected = agents.filter(id => mentions.includes(id))
    if (c.sendPrompt(prompt, mentions.includes('all') || !selected.length ? undefined : selected)) {
      setDraft('')
      follow.current = true
    }
  }
  return <section className="pane" aria-label="讨论区">
    <div className="toolbar">
      <div className="switch">
        {Object.entries(modes).map(([id, label]) => <button key={id} disabled={isRunning || !c.connected}
          aria-pressed={mode === id} onClick={() => c.updateSettings({ mode: id as DiscussionMode })}>{label}</button>)}
      </div>
      <label className="ml-auto flex items-center gap-1 text-xs text-slate-400" title="执笔可写画布，其余只读审图">
        <PenLine />执笔
        <select className={scribe} value={scribe} disabled={!c.connected}
          onChange={e => c.updateSettings({ scribe: e.target.value as AgentId })}>
          {agents.map(id => <option key={id} value={id}>{names[id]}</option>)}
        </select><Info aria-label="执笔可写画布，其余只读审图" />
      </label>
    </div>
    <div ref={feed} className="min-h-0 flex-1 overflow-auto [overflow-anchor:none]"
      onWheel={e => { if (e.deltaY < 0) follow.current = false }}
      onScroll={e => {
        const el = e.currentTarget
        if (el.scrollHeight - el.clientHeight - el.scrollTop < 40) follow.current = true
        else if (el.scrollTop < Number(el.dataset.last)) follow.current = false
        el.dataset.last = String(el.scrollTop)
      }}>
      <div className="space-y-4 p-4 wrap-anywhere">
        {!messages.length && <div className="empty">
          <MessagesSquare /><h2>开始一场架构讨论</h2><p>{hints[mode]}</p>
          <div className="flex gap-2">{agents.map(id => <span key={id} className={'badge ' + id}>{names[id]}</span>)}</div>
        </div>}
        {messages.map(m => <Message key={m.id} message={m} synced={m.content.includes('drawio-xml') &&
          canvasVersions.some(v => v.author === m.agentId && v.createdAt >= m.startedAt && v.createdAt <= (m.finishedAt ?? ''))} />)}
      </div>
    </div>
    <div className="panel m-3 mt-0 p-2 focus-within:border-sky-600">
      <textarea ref={field} rows={3} className="w-full resize-none p-2 outline-none" value={draft}
        placeholder="描述需求或提出问题，Shift + Enter 换行" aria-label="讨论内容"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            submit()
          }
        }} />
      <div className="flex flex-wrap items-center gap-1">
        {['all', ...agents].map(id => <button className={'pill ' + id} key={id} onClick={() => {
          const input = field.current!
          const start = input.selectionStart
          const text = (start && !/\s$/.test(draft.slice(0, start)) ? ' ' : '') + '@' + id + ' '
          setDraft(draft.slice(0, start) + text + draft.slice(input.selectionEnd))
          input.focus()
          requestAnimationFrame(() => input.setSelectionRange(start + text.length, start + text.length))
        }}>@{id}</button>)}
        {isRunning ? <button className="ml-auto stop" disabled={!c.connected} onClick={c.stopRun}><Square />停止讨论</button>
          : <button className="primary ml-auto" disabled={!draft.trim() || !c.connected} onClick={submit}><ArrowUp />发送</button>}
      </div>
    </div>
  </section>
}
