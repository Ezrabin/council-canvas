import { useRef, useState } from 'react'
import { AlertCircle, FolderOpen, Plus, X } from 'lucide-react'
import type { AgentId, DiscussionMode } from '../../shared/types'
import CanvasPane from './components/CanvasPane'
import FolderPickerDialog, { folderName } from './components/FolderPickerDialog'
import DiscussionPane from './components/DiscussionPane'
import type { Editor } from './components/DrawioEmbed'
import { useCouncilWs } from './hooks/useCouncilWs'
import { agents, names, modes } from './labels'

export default function App() {
  const c = useCouncilWs()
  const { session, connected } = c
  const editor = useRef<Editor>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [newPath, setNewPath] = useState('')
  const [picker, setPicker] = useState<'new' | 'current'>()
  const [creating, setCreating] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [width, setWidth] = useState(46)
  const resize = (value: number) => setWidth(Math.min(70, Math.max(30, value)))
  const flush = () => editor.current?.flush() ?? true
  const error = c.error && <div role="alert" className="notice danger"><AlertCircle />
    {c.error}<button className="ml-auto" aria-label="关闭提示" onClick={c.dismissError}><X /></button>
  </div>

  return <div className="flex h-dvh flex-col">
    <header className="app-header">
      <h1 className="brand"><span aria-hidden="true" className="star">✻</span>Council Canvas</h1>
      <select id="session-select" name="sessionId" aria-label="当前会话" value={session?.id ?? ''} disabled={!connected}
        title={session?.workspacePath} onChange={e => { if (flush()) c.selectSession(e.target.value) }}>
        {!session && <option value="">正在加载…</option>}
        {c.sessions.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
      <button className="outlined" disabled={!connected} onClick={() => dialog.current?.showModal()}>
        <Plus />新建会话
      </button>
      <button className="outlined max-w-[20vw] font-mono" aria-label="切换工作区" title={session?.workspacePath}
        disabled={!connected || !session || session.isRunning} onClick={() => setPicker('current')}>
        <FolderOpen className="accent" /><span className="truncate">{session ? folderName(session.workspacePath) : '工作区'}</span>
      </button>
      <div className="providers">
        {agents.map(id => {
          const p = c.providers.find(item => item.id === id)
          const status = !p ? '探测中' : p.available ? '可用 · ' + p.version : p.commandPath ? '探测失败' : '未安装'
          return <div key={id} className="flex items-center gap-1.5" title={p?.error || status}>
            <i className={'dot ' + (!p ? 'muted' : p.available ? id : 'error-text')} />
            <span>{names[id]}</span><span className="secondary">{p?.available ? p.version || '可用' : status}</span>
          </div>
        })}
      </div>
    </header>
    {error}
    {!connected && <div role="status" className="notice">{session ? '正在重新连接会话…' : '正在连接本地服务…'}</div>}
    {session && <main className={'flex min-h-0 flex-1 ' + (dragging ? 'select-none' : '')}>
      <div className="left" style={{ width: width + '%' }}>
        <DiscussionPane key={session.id} council={{ ...c, session }} flush={flush} />
      </div>
      <div className="divider" data-dragging={dragging} role="separator" aria-label="调整分屏宽度" aria-orientation="vertical"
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
        onLostPointerCapture={() => setDragging(false)} onDoubleClick={() => resize(46)} />
      {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      <div className="min-w-0 flex-1">
        <CanvasPane key={session.id} council={{ ...c, session }} editor={editor} />
      </div>
    </main>}
    <dialog ref={dialog} className="panel m-auto w-100 max-w-[94vw] p-5 backdrop:bg-black/65"
      aria-labelledby="new-title" onClose={() => setNewPath('')} onCancel={e => { if (creating) e.preventDefault() }}>
      <form className="space-y-4" onSubmit={async e => {
        e.preventDefault()
        if (!flush() || creating) return
        const form = e.currentTarget
        const data = new FormData(form)
        setCreating(true)
        const ok = await c.createSession({
          title: String(data.get('title')).trim() || undefined,
          workspacePath: newPath || undefined,
          mode: data.get('mode') as DiscussionMode, scribe: data.get('scribe') as AgentId,
        })
        setCreating(false)
        if (ok) {
          form.reset()
          dialog.current?.close()
        }
      }}>
        <h2 id="new-title"><span aria-hidden="true" className="star">✻</span> 新建会话</h2>
        {error}
        <label>会话标题<input id="new-session-title" name="title" placeholder="新建圆桌" autoFocus /></label>
        <div>
          <label htmlFor="new-session-path">工作区路径</label>
          <div className="mt-1 flex gap-2">
            <input id="new-session-path" name="path" className="min-w-0 flex-1" placeholder="默认使用服务启动目录"
              value={newPath} onChange={e => setNewPath(e.target.value)} />
            <button type="button" className="outlined" disabled={creating} onClick={() => setPicker('new')}>
              <FolderOpen />选择文件夹
            </button>
          </div>
        </div>
        <label>讨论模式<select id="new-session-mode" name="mode">{Object.entries(modes).map(([id, label]) =>
          <option key={id} value={id}>{label}</option>)}</select></label>
        <label>执笔席位<select id="new-session-scribe" name="scribe">{agents.map(id => <option key={id} value={id}>{names[id]}</option>)}</select></label>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={creating} onClick={() => dialog.current?.close()}>取消</button>
          <button className="primary" disabled={creating || !connected}>{creating ? '正在创建…' : '创建会话'}</button>
        </div>
      </form>
    </dialog>
    {picker && <FolderPickerDialog initialPath={(picker === 'new' ? newPath : session?.workspacePath) || '~'}
      onClose={() => setPicker(undefined)} onSelect={workspacePath => {
        if (picker === 'new') setNewPath(workspacePath)
        else c.updateSettings({ workspacePath })
      }} />}
  </div>
}
