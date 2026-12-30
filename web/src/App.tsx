import { useRef, useState } from 'react'
import { AlertCircle, Blocks, GripVertical, Plus, X } from 'lucide-react'
import type { AgentId, DiscussionMode } from '../../shared/types'
import CanvasPane from './components/CanvasPane'
import DiscussionPane from './components/DiscussionPane'
import type { Editor } from './components/DrawioEmbed'
import { useCouncilWs } from './hooks/useCouncilWs'
import { agents, names, modes } from './labels'

export default function App() {
  const c = useCouncilWs()
  const { session, connected } = c
  const editor = useRef<Editor>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [creating, setCreating] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [width, setWidth] = useState(46)
  const resize = (value: number) => setWidth(Math.min(70, Math.max(30, value)))
  const flush = () => editor.current?.flush() ?? true
  const error = c.error && <div role="alert" className="notice danger"><AlertCircle />
    {c.error}<button className="ml-auto" aria-label="关闭提示" onClick={c.dismissError}><X /></button>
  </div>

  return <div className="flex h-dvh flex-col">
    <header className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-4 py-3">
      <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight"><Blocks className="size-6 text-sky-400" />Council Canvas</h1>
      <select aria-label="当前会话" className="max-w-[28vw]" value={session?.id ?? ''} disabled={!connected}
        title={session?.workspacePath} onChange={e => { if (flush()) c.selectSession(e.target.value) }}>
        {!session && <option value="">正在加载…</option>}
        {c.sessions.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
      <button className="border border-slate-700" disabled={!connected} onClick={() => dialog.current?.showModal()}>
        <Plus />新建会话
      </button>
      <div className="ml-auto flex flex-wrap gap-3 text-xs">
        {agents.map(id => {
          const p = c.providers.find(item => item.id === id)
          const status = !p ? '探测中' : p.available ? '可用 · ' + p.version : p.commandPath ? '探测失败' : '未安装'
          return <div key={id} className="flex items-center gap-1.5" title={p?.error || status}>
            <i className={'dot ' + (!p ? 'text-slate-500' : p.available ? 'text-emerald-400' : 'text-rose-400')} />
            <span className={id}>{names[id]}</span><span className="font-mono text-slate-400">{p?.available ? p.version : status}</span>
          </div>
        })}
      </div>
    </header>
    {error}
    {!connected && <div role="status" className="notice text-amber-300">{session ? '正在重新连接会话…' : '正在连接本地服务…'}</div>}
    {session && <main className={'flex min-h-0 flex-1 ' + (dragging ? 'select-none' : '')}>
      <div className="left" style={{ width: width + '%' }}>
        <DiscussionPane key={session.id} council={{ ...c, session }} flush={flush} />
      </div>
      <div className="divider" role="separator" aria-label="调整分屏宽度" aria-orientation="vertical"
        aria-valuemin={30} aria-valuemax={70} aria-valuenow={Math.round(width)} tabIndex={0}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') resize(width - 2)
          if (e.key === 'ArrowRight') resize(width + 2)
        }}
        onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
        }}
        onPointerMove={e => {
          if (!dragging) return
          const rect = e.currentTarget.parentElement!.getBoundingClientRect()
          resize((e.clientX - rect.left) * 100 / rect.width)
        }}
        onLostPointerCapture={() => setDragging(false)} onDoubleClick={() => resize(46)}>
        <GripVertical />
      </div>
      {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      <div className="min-w-0 flex-1">
        <CanvasPane key={session.id} council={{ ...c, session }} editor={editor} />
      </div>
    </main>}
    <dialog ref={dialog} className="panel m-auto w-100 max-w-[94vw] p-5 text-slate-100 backdrop:bg-black/65"
      aria-labelledby="new-title" onCancel={e => { if (creating) e.preventDefault() }}>
      <form className="space-y-4" onSubmit={async e => {
        e.preventDefault()
        if (!flush() || creating) return
        const form = e.currentTarget
        const data = new FormData(form)
        setCreating(true)
        const ok = await c.createSession({
          title: String(data.get('title')).trim() || undefined,
          workspacePath: String(data.get('path')).trim() || undefined,
          mode: data.get('mode') as DiscussionMode, scribe: data.get('scribe') as AgentId,
        })
        setCreating(false)
        if (ok) {
          form.reset()
          dialog.current?.close()
        }
      }}>
        <h2 id="new-title">新建会话</h2>
        {error}
        <label>会话标题<input name="title" placeholder="新建圆桌" autoFocus /></label>
        <label>工作区路径<input name="path" placeholder="默认使用服务启动目录" /></label>
        <label>讨论模式<select name="mode">{Object.entries(modes).map(([id, label]) =>
          <option key={id} value={id}>{label}</option>)}</select></label>
        <label>执笔席位<select name="scribe">{agents.map(id => <option key={id} value={id}>{names[id]}</option>)}</select></label>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={creating} onClick={() => dialog.current?.close()}>取消</button>
          <button className="primary" disabled={creating || !connected}>{creating ? '正在创建…' : '创建会话'}</button>
        </div>
      </form>
    </dialog>
  </div>
}
