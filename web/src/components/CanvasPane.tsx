import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Check, CodeXml, Copy, Download, FileText, History, PanelsTopLeft, Sparkles, Undo2 } from 'lucide-react'
import type { Council } from '../hooks/useCouncilWs'
import { names } from '../labels'
import DrawioEmbed, { download, type Editor } from './DrawioEmbed'

const authors = { ...names, user: '手改', system: '初始化' }

function formatXml(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  function indent(element: Element, pad: string) {
    if (!element.children.length || [...element.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())) return
    for (const node of [...element.childNodes]) {
      if (node instanceof Element) {
        node.before('\n' + pad + '  ')
        indent(node, pad + '  ')
      } else if (node.nodeType === 3) node.remove()
    }
    element.append('\n' + pad)
  }
  indent(doc.documentElement, '')
  return new XMLSerializer().serializeToString(doc)
}

function Source({ xml }: { xml: string }) {
  const source = useMemo(() => formatXml(xml), [xml])
  const [label, setLabel] = useState('复制源码')
  async function copy() {
    try {
      await navigator.clipboard.writeText(source)
      setLabel('已复制')
    } catch { setLabel('复制失败，请手动复制') }
    setTimeout(() => setLabel('复制源码'), 2000)
  }
  return <div className="absolute inset-0 bg-[#0B0F17]">
    <button className="absolute top-2 right-3 bg-slate-800" onClick={copy}>{label === '已复制' ? <Check /> : <Copy />}{label}</button>
    <pre className="h-full overflow-auto p-5 pt-14 text-xs leading-6 text-sky-200">{source}</pre>
  </div>
}

export default function CanvasPane({ council: c, editor }: { council: Council; editor: RefObject<Editor | null> }) {
  const { canvasVersions, activeCanvasVersion, id } = c.session
  const [preview, setPreview] = useState<number>()
  const [source, setSource] = useState(false)
  const [engine, setEngine] = useState('')
  const [highlighted, setHighlighted] = useState(false)
  const timeline = useRef<HTMLDivElement>(null)
  const canvas = canvasVersions.find(v => v.version === (preview ?? activeCanvasVersion))!
  const count = canvas.changedCellIds.length
  useEffect(() => {
    if (c.connected) editor.current?.flush()
  }, [c.connected, editor])
  useEffect(() => {
    if (!preview) timeline.current!.scrollLeft = timeline.current!.scrollWidth
  }, [activeCanvasVersion, preview])
  useEffect(() => {
    if (!engine) return
    const timer = setTimeout(() => setEngine(''), 3500)
    return () => clearTimeout(timer)
  }, [engine])
  function select(version?: number) {
    if (editor.current && !editor.current.flush()) return
    setHighlighted(false)
    setPreview(version === activeCanvasVersion ? undefined : version)
  }
  function saveFile() {
    const url = URL.createObjectURL(new Blob([canvas.xml], { type: 'application/xml' }))
    download(url, 'canvas-v' + canvas.version + '.drawio')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const readOnly = !!preview || highlighted
  return <section className="pane" aria-label="共享画布">
    <div className="toolbar relative">
      <div className="switch">
        <button aria-pressed onClick={() => setEngine('')}>Draw.io</button>
        {['Excalidraw', 'Mermaid'].map(name => <button className="reserved" key={name}
          title={name + '（即将支持）'} onClick={() => setEngine(engine === name ? '' : name)}>{name}<small>即将支持</small></button>)}
      </div>
      {engine && <div role="status" className="panel absolute left-3 top-full z-10 p-3 shadow-xl">
        {engine} 将支持{engine === 'Mermaid' ? '文本语法生成图表' : '手绘风格草图'}，当前仅支持 Draw.io。
      </div>}
      <div className="switch ml-auto">
        <button aria-pressed={!source} onClick={() => setSource(false)}><PanelsTopLeft />画布</button>
        <button aria-pressed={source} onClick={() => { if (editor.current?.flush()) setSource(true) }}><CodeXml />XML 源码</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
      <b className="font-mono text-slate-200">v{canvas.version}</b>
      <span className={canvas.author}>{authors[canvas.author]}</span>
      <button className="pill" aria-pressed={highlighted} disabled={!count || source} title="高亮本轮变动（只读）"
        onClick={() => { if (editor.current?.flush()) setHighlighted(!highlighted) }}>
        <Sparkles />{count} 个变动{highlighted && ' · 取消高亮'}
      </button>
      {readOnly && <button className="ml-auto text-amber-300" onClick={() => select()}>只读预览 · 返回最新</button>}
      {!!preview && <button disabled={!c.connected} onClick={() => {
        if (c.rollbackCanvas(preview)) select()
      }}><Undo2 />回滚至此版本</button>}
    </div>
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <DrawioEmbed ref={editor} key={readOnly ? 'preview' : 'live'} canvas={canvas} highlighted={highlighted}
        readOnly={readOnly} onUserEdit={xml => c.syncUserCanvas(xml, '手动编辑画布')} />
      {source && <Source key={canvas.version} xml={canvas.xml} />}
    </div>
    <footer className="border-t border-slate-800 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-slate-400">
        <History />版本记录
        <button className="ml-auto" onClick={saveFile}><Download />.drawio</button>
        <button onClick={() => editor.current?.exportImage('png')}>PNG</button>
        <button onClick={() => editor.current?.exportImage('svg')}>SVG</button>
        <a href={'/api/sessions/' + id + '/export/spec'} download="SPEC.md" title="导出当前会话与最新画布记录"><FileText />SPEC.md</a>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1" ref={timeline}>
        {canvasVersions.map(v => <button key={v.version} className="version" title={v.summary}
          aria-pressed={v.version === canvas.version} onClick={() => select(v.version)}>
          <b className="font-mono">v{v.version}</b><span className={v.author}>{authors[v.author]}</span>
        </button>)}
      </div>
    </footer>
  </section>
}
