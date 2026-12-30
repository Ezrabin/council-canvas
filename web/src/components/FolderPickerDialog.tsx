import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, Folder, FolderOpen, X } from 'lucide-react'
import { api } from '../hooks/useCouncilWs'

type FolderItem = { name: string; path: string }
type Listing = {
  path: string
  parent: string | null
  shortcuts: FolderItem[]
  recentWorkspaces: string[]
  entries: FolderItem[]
}

export const folderName = (path: string) => path.split(/[\\/]/).pop() || path

export default function FolderPickerDialog({ initialPath, onSelect, onClose }: {
  initialPath: string
  onSelect: (path: string) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [input, setInput] = useState(initialPath)
  const [listing, setListing] = useState<Listing>()
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  async function browse(path: string, showHidden = hidden) {
    setBusy(true)
    setNotice('')
    try {
      const data = await api<Listing>('fs/list?' + new URLSearchParams({ path, hidden: showHidden ? '1' : '0' }))
      setListing(data)
      setInput(data.path)
      setHidden(showHidden)
    } catch (error) { setNotice(String(error)) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    dialog.current?.showModal()
    void browse(initialPath)
  }, [])

  function select(path: string) {
    if (!dialog.current?.open) return
    onSelect(path)
    dialog.current.close()
  }

  async function pick() {
    setBusy(true)
    setNotice('')
    try {
      const result = await api<{ path?: string; unsupported?: boolean }>('fs/pick-folder', { initialPath: input })
      if (result.unsupported) setNotice('当前系统不支持 Finder，请使用下方目录浏览器。')
      else if (result.path) select(result.path)
    } catch (error) { setNotice(String(error)) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} onClose={onClose} aria-labelledby="folder-title"
    className="panel m-auto w-180 max-w-[94vw] space-y-3 p-4 backdrop:bg-black/65">
    <div className="flex items-center gap-2">
      <FolderOpen className="accent" /><h2 id="folder-title">选择文件夹</h2>
      <button className="outlined ml-auto" onClick={pick} disabled={busy}>系统选择 (Finder)</button>
      <button aria-label="关闭" onClick={() => dialog.current?.close()}><X /></button>
    </div>
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (!busy) void browse(input) }}>
      <input id="folder-path" name="folderPath" aria-label="文件夹路径" placeholder="输入路径或 ~，回车前往"
        className="min-w-0 flex-1 font-mono" value={input} onChange={e => setInput(e.target.value)} />
      <button className="outlined" disabled={busy}>前往</button>
    </form>
    {notice && <div role="status" className="notice">{notice}</div>}
    <div className="flex h-[min(42dvh,24rem)] divide-x border-y">
      <nav className="w-1/3 max-w-48 overflow-auto py-2 pr-2" aria-label="快捷目录">
        {(listing?.shortcuts ?? [{ name: '主目录', path: '~' }]).map(item =>
          <button className="w-full justify-start" disabled={busy} key={item.path} onClick={() => browse(item.path)}>
            <Folder />{item.name}
          </button>)}
        {!!listing?.recentWorkspaces.length && <h3 className="secondary mt-3 px-2 text-xs">最近使用</h3>}
        {listing?.recentWorkspaces.map(path =>
          <button className="w-full justify-start font-mono" key={path} title={path} disabled={busy}
            aria-pressed={listing.path === path} onClick={() => browse(path)}>
            <span className="truncate">{folderName(path)}</span>
          </button>)}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col pl-2">
        <div className="flex flex-wrap items-center justify-between border-b py-1">
          <button disabled={busy || !listing?.parent} onClick={() => listing?.parent && browse(listing.parent)}>
            <ArrowUp />.. 返回上级
          </button>
          <label className="flex-row items-center"><input type="checkbox" checked={hidden} disabled={busy || !listing}
            onChange={e => listing && browse(listing.path, e.target.checked)} />显示隐藏文件夹</label>
        </div>
        <div className="overflow-auto py-1" key={listing?.path} aria-busy={busy}>
          {listing?.entries.map(item =>
            <button key={item.path} className="flex w-full justify-start" title={item.name}
              disabled={busy} onClick={() => browse(item.path)}>
              <Folder className="accent" /><span className="truncate">{item.name}</span><ChevronRight className="secondary ml-auto" />
            </button>)}
          {!busy && listing && !listing.entries.length && <p className="secondary p-3">没有可显示的子文件夹</p>}
        </div>
      </div>
    </div>
    <div className="flex items-center gap-3">
      <span className="secondary min-w-0 flex-1 truncate font-mono text-xs" title={listing?.path}>{listing?.path}</span>
      <button className="primary" disabled={busy || !listing || input !== listing.path}
        onClick={() => listing && select(listing.path)}>使用此文件夹</button>
    </div>
  </dialog>
}
