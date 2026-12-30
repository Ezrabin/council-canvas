import { memo, useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, CircleAlert, Info, PenLine, Square, X } from 'lucide-react'
import type { AgentId, ChatMessage, DiscussionMode } from '../../../shared/types'
import { api, type Council } from '../hooks/useCouncilWs'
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
  return <div className="process">
    <button className="process-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronRight className={open ? 'rotate-90' : ''} />
      {live && <span aria-hidden="true" className="star pulse">✻</span>}
      <span className="truncate">{live ? '正在处理 ' : ''}{events.length} 步思考与调用</span>
      <span className="ml-auto">{(duration / 1000).toFixed(1)}s</span>
    </button>
    {open && <ol className="space-y-2 py-2 pl-2">
      {!events.length && <li>{live ? '等待席位响应…' : '暂无过程记录'}</li>}
      {events.map(e => <li key={e.id}>
        <b className={e.kind === 'error' ? 'error-text' : 'event-title'}>
          <span aria-hidden="true">● </span>{e.title} {e.toolName}
        </b>
        {e.detail && <div className={'event-detail ' + (e.kind === 'thinking' ? 'italic' : '')}>
          <span aria-hidden="true">⎿</span><span>{e.detail}</span>
        </div>}
      </li>)}
    </ol>}
  </div>
}

const Message = memo(function Message({ message: m, synced }: { message: ChatMessage; synced: boolean }) {
  if (m.role === 'system') return <div className="secondary">{m.content}</div>
  if (m.role === 'user') return <div className="user-message">
    <span aria-hidden="true" className="prompt-sign">&gt;</span><span>{m.content}</span>
  </div>
  return <article className="reply">
    <div className="flex items-center gap-2">
      {m.agentId && <strong className={'flex items-center gap-2 ' + m.agentId}>
        <i className={m.status === 'streaming' ? 'dot pulse' : 'dot'} />{names[m.agentId]}
      </strong>}
      {m.phase && <span className="phase">{phases[m.phase]}</span>}
      <time dateTime={m.startedAt} className="secondary ml-auto font-mono text-xs">{new Date(m.startedAt).toLocaleTimeString('zh-CN')}</time>
    </div>
    <Process message={m} />
    {m.content && <div className="whitespace-pre-wrap">{splitReply(m.content).map((part, i) =>
      i % 2 ? <div key={i} className="diagram-status"><span aria-hidden="true">⎿</span>
        {m.status === 'streaming' ? '正在生成架构图…' : synced ? '已同步最新架构图至右侧画布' : '已收起图稿，未确认同步'}
      </div> : part)}</div>}
    {m.status === 'error' && <div className="notice danger"><CircleAlert />{m.error || '席位响应失败'}</div>}
  </article>
})

function FileList({ sessionId, workspacePath, selected, toggle, close }: {
  sessionId: string
  workspacePath: string
  selected: string[]
  toggle: (path: string) => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [status, setStatus] = useState('正在搜索…')
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (!panel.current?.contains(event.target as Node) && !(event.target as Element).closest('#file-toggle')) close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [close])

  useEffect(() => {
    let active = true
    setStatus('正在搜索…')
    const timer = setTimeout(async () => {
      try {
        const result = await api<{ files: string[]; workspacePath: string }>(
          'sessions/' + sessionId + '/files?q=' + encodeURIComponent(query))
        if (!active || result.workspacePath !== workspacePath) return
        setFiles(result.files)
        setStatus(result.files.length ? '' : '未找到匹配文件')
      } catch (error) { if (active) setStatus(String(error)) }
    }, query ? 150 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [query, sessionId, workspacePath])

  return <div ref={panel} className="panel outlined absolute bottom-full left-0 z-10 mb-2 w-full max-w-110 p-2 shadow-xl"
    role="dialog" aria-label="引用工作区文件" onKeyDown={e => { if (e.key === 'Escape') close() }}>
    <div className="mb-1 flex gap-1">
      <input id="file-search" name="fileSearch" type="search" aria-label="搜索工作区文件" autoFocus
        placeholder="搜索工作区文件…" className="min-w-0 flex-1" value={query} onChange={e => setQuery(e.target.value)} />
      <button className="accent" onClick={close}>完成</button>
    </div>
    <div className="max-h-[min(32dvh,18rem)] overflow-auto font-mono text-xs" key={query}>
      {status ? <p role="status" className="secondary p-2 wrap-anywhere">{status}</p> : files.map(path =>
        <label className="file-row" key={path} title={path}>
          <input type="checkbox" checked={selected.includes(path)} onChange={() => toggle(path)} />
          <span className="truncate">{path}</span>
        </label>)}
    </div>
  </div>
}

export default function DiscussionPane({ council: c, flush }: { council: Council; flush: () => boolean }) {
  const { mode, scribe, messages, canvasVersions, isRunning } = c.session
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [showFiles, setShowFiles] = useState(false)
  useEffect(() => {
    setFiles([])
    setShowFiles(false)
  }, [c.session.id, c.session.workspacePath])
  function toggleFile(path: string) {
    setFiles(list => list.includes(path) ? list.filter(file => file !== path) : [...list, path])
  }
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
    const paths = files.map(file => /[,\r\n"]/.test(file) ? JSON.stringify(file) : file)
    const question = paths.length ? '请重点参考工作区文件：' + paths.join(', ') + '\n\n' + prompt : prompt
    if (c.sendPrompt(question, mentions.includes('all') || !selected.length ? undefined : selected)) {
      setFiles([])
      setShowFiles(false)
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
      <label className="ml-auto flex items-center gap-1 text-xs secondary" title="执笔可写画布，其余只读审图">
        <PenLine />执笔
        <select id="scribe-select" name="scribe" className={scribe} value={scribe} disabled={!c.connected}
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
        {!messages.length && <div className="panel welcome">
          <h2><span className="star" aria-hidden="true">✻</span> 欢迎使用 Council Canvas</h2>
          <dl>
            <dt>工作区</dt><dd className="font-mono">{c.session.workspacePath}</dd>
            <dt>模式</dt><dd><strong>{modes[mode]}</strong> · {hints[mode]}</dd>
            <dt>席位</dt><dd className="flex flex-wrap gap-2">{agents.map(id => {
              const provider = c.providers.find(p => p.id === id)
              return <span key={id} className={'badge ' + (provider?.available ? id : 'secondary')}>
                <i className="dot" />{names[id]} {!provider ? '探测中' : provider.available ? '就绪' : '不可用'}
              </span>
            })}</dd>
          </dl>
        </div>}
        {messages.map(m => <Message key={m.id} message={m} synced={m.content.includes('drawio-xml') &&
          canvasVersions.some(v => v.author === m.agentId && v.createdAt >= m.startedAt && v.createdAt <= (m.finishedAt ?? ''))} />)}
      </div>
    </div>
    <div className="prompt">
      {!!files.length && <div className="mb-2 flex max-h-24 flex-wrap gap-1 overflow-auto">
        {files.map(path => <button key={path} className="pill max-w-full" title={path} aria-label={'移除 ' + path}
          onClick={() => toggleFile(path)}><span className="truncate">{path}</span><X /></button>)}
      </div>}
      <div className="flex gap-2">
        <span aria-hidden="true" className="prompt-sign">&gt;</span>
        <textarea id="discussion-input" name="prompt" ref={field} rows={3} className="min-w-0 flex-1 resize-none" value={draft}
          placeholder="描述需求或提出问题，Shift + Enter 换行" aria-label="讨论内容"
          onChange={e => setDraft(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              submit()
            }
          }} />
      </div>
      <div className="prompt-actions relative">
        {showFiles && <FileList sessionId={c.session.id} workspacePath={c.session.workspacePath}
          selected={files} toggle={toggleFile} close={() => setShowFiles(false)} />}
        {['all', ...agents].map(id => <button className={'pill ' + id} key={id} onClick={() => {
          const input = field.current!
          const start = input.selectionStart
          const text = (start && !/\s$/.test(draft.slice(0, start)) ? ' ' : '') + '@' + id + ' '
          setDraft(draft.slice(0, start) + text + draft.slice(input.selectionEnd))
          input.focus()
          requestAnimationFrame(() => input.setSelectionRange(start + text.length, start + text.length))
        }}>@{id}</button>)}
        <button id="file-toggle" className="pill accent" aria-expanded={showFiles}
          onClick={() => setShowFiles(!showFiles)}>+ 文件</button>
        {isRunning ? <button className="ml-auto stop" disabled={!c.connected} onClick={c.stopRun}><Square />停止讨论</button>
          : <button className="primary ml-auto" disabled={!draft.trim() || !c.connected} onClick={submit}><ArrowUp />发送</button>}
      </div>
    </div>
  </section>
}
