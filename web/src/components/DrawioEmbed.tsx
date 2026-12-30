import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createEditBuffer } from './editBuffer'
import type { CanvasVersion } from '../../../shared/types'

const origin = 'https://embed.diagrams.net'
const url = origin + '/?embed=1&proto=json&spin=1&libraries=1&ui=dark&configure=1'
type Format = 'png' | 'svg'
export interface Editor {
  exportImage: (format: Format) => void
  flush: () => boolean
}

export function download(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
}

function parse(xml: string) {
  return new DOMParser().parseFromString(xml, 'application/xml')
}

const defaults: Record<string, string> = {
  grid: '1', gridSize: '10', guides: '1', tooltips: '1', connect: '1', arrows: '1',
  fold: '1', page: '1', pageScale: '1', pageWidth: '850', pageHeight: '1100', math: '0', shadow: '0',
}

// Ignore editor metadata, viewport offsets, attribute order and indentation.
export function fingerprint(xml: string) {
  const doc = parse(xml)
  if (doc.querySelector('parsererror')) return xml.trim()
  function visit(node: Element): unknown {
    const attributes = [...node.attributes].filter(a => {
      if (node.tagName === 'mxfile') return !['host', 'modified', 'agent', 'etag', 'version', 'type'].includes(a.name)
      if (node.tagName === 'mxGraphModel') {
        if (a.name === 'dx' || a.name === 'dy') return false
        return defaults[a.name] !== a.value
      }
      return true
    }).map(a => [a.name, a.value]).sort()
    return [node.tagName, attributes, [...node.childNodes].map(n => n instanceof Element
      ? visit(n) : n.textContent?.trim()).filter(Boolean)]
  }
  return JSON.stringify(visit(doc.documentElement))
}

export function highlight(canvas: CanvasVersion) {
  const doc = parse(canvas.xml)
  const ids = new Set(canvas.changedCellIds)
  for (const cell of doc.querySelectorAll('mxCell')) {
    if (ids.has(cell.id)) cell.setAttribute('style', (cell.getAttribute('style') ?? '') + ';strokeColor=#D97757;strokeWidth=4;')
  }
  return new XMLSerializer().serializeToString(doc)
}

interface Props {
  canvas: CanvasVersion
  readOnly: boolean
  highlighted: boolean
  onUserEdit: (xml: string) => boolean
}

export default forwardRef<Editor, Props>(function DrawioEmbed({ canvas, readOnly, highlighted, onUserEdit }, ref) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [warning, setWarning] = useState('')
  const [reload, setReload] = useState(0)
  const exporting = useRef<Format | null>(null)
  const edit = useRef(onUserEdit)
  const [buffer] = useState(() => createEditBuffer(fingerprint, xml => edit.current(xml)))
  useLayoutEffect(() => { edit.current = onUserEdit })

  function post(data: object) {
    frame.current?.contentWindow?.postMessage(JSON.stringify(data), origin)
  }
  useImperativeHandle(ref, () => ({
    flush: buffer.flush,
    exportImage(format) {
      if (!ready) return setWarning('编辑器尚未就绪')
      exporting.current = format
      post({ action: 'export', format, xml: buffer.pending || canvas.xml })
    },
  }))

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      let msg = event.data
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg) } catch { return }
      }
      switch (msg?.event) {
        case 'configure':
          setReady(false)
          if (!buffer.pending) buffer.reset()
          post({ action: 'configure', config: { compressXml: false } })
          break
        case 'init':
          setWarning('')
          setReady(true)
          break
        case 'save':
        case 'autosave':
          if (!readOnly && typeof msg.xml === 'string') buffer.change(msg.xml)
          break
        case 'export': {
          const format = exporting.current
          exporting.current = null
          if (!format) return
          const mime = format === 'svg' ? 'svg+xml' : 'png'
          if (typeof msg.data === 'string' && msg.data.startsWith('data:image/' + mime + ';')) {
            download(msg.data, 'canvas.' + format)
          } else setWarning('导出失败，请重试')
          break
        }
      }
    }
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
      buffer.reset()
    }
  }, [readOnly, buffer])

  useEffect(() => {
    if (!ready) {
      const timeout = setTimeout(() => setWarning('无法连接 Draw.io，请检查网络'), 15000)
      return () => clearTimeout(timeout)
    }
    const xml = highlighted ? highlight(canvas) : canvas.xml
    if (!buffer.load(xml)) return
    post({ action: 'load', xml, autosave: !readOnly, noSaveBtn: 1, noExitBtn: 1 })
  }, [canvas, ready, highlighted, readOnly, reload, buffer])

  return <>
    <iframe key={reload} ref={frame} title="Draw.io 架构图" src={url} tabIndex={readOnly ? -1 : 0}
      className={'editor h-full w-full ' + (readOnly ? 'pointer-events-none' : '')} />
    {warning && <button className="absolute left-3 top-3 outlined error-text" onClick={() => {
      if (!buffer.flush()) return
      buffer.reset()
      setReady(false)
      setWarning('')
      setReload(n => n + 1)
    }}>{warning} · 重新加载</button>}
  </>
})
