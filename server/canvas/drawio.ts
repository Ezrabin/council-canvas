import { SaxesParser } from 'saxes'
import type { CanvasAdapter, CanvasValidationResult } from './adapter.js'

function wrap(model: string) {
  return `<mxfile><diagram id="council-main" name="Architecture">${model}</diagram></mxfile>`
}

function parse(xml: string, highlight?: Set<string>) {
  const parser = new SaxesParser()
  const stack: string[] = []
  const cells = new Map<string, string[]>()
  const roots = new Set<string>()
  let models = 0
  let bare = false
  let current: string[] | undefined
  let output = ''
  let offset = 0
  parser.on('doctype', () => { throw new Error('不支持 DTD') })
  parser.on('opentag', ({ name, attributes }) => {
    const parent = stack.at(-1)
    if (!parent) {
      bare = name === 'mxGraphModel'
      if (!bare && name !== 'mxfile') throw new Error('需要 mxfile 或 mxGraphModel')
    }
    if (name === 'mxGraphModel') {
      if (parent && stack.join('/') !== 'mxfile/diagram') throw new Error('图模型位置错误')
      models++
      roots.clear()
    }
    if (name === 'mxCell') {
      const id = attributes.id
      if (parent === 'root' && stack.at(-2) === 'mxGraphModel' && (id === '0' || id === '1')) {
        roots.add(id)
      } else if (id && id !== '0' && id !== '1') {
        current = []
        cells.set(id, current)
        if (highlight?.has(id)) {
          const end = parser.position
          const start = xml.lastIndexOf('<', end - 1)
          const tag = xml.slice(start, end)
          const accent = ';strokeColor=#f59e0b;strokeWidth=3;'
          output += xml.slice(offset, start) + (attributes.style === undefined
            ? tag.replace('<mxCell', `<mxCell style="${accent}"`)
            : tag.replace(/(\sstyle\s*=\s*)(["'])(.*?)\2/s, `$1$2$3${accent}$2`))
          offset = end
        }
      }
    }
    current?.push(JSON.stringify([name, Object.entries(attributes).sort()]))
    stack.push(name)
  })
  parser.on('closetag', ({ name }) => {
    if (name === 'mxGraphModel' && roots.size !== 2) throw new Error('缺少 id="0" 或 id="1" 根单元格')
    if (name === 'mxCell') current = undefined
    stack.pop()
  })
  parser.write(xml).close()
  if (!models) throw new Error('需要未压缩的 mxGraphModel')
  return { bare, cells, highlighted: output + xml.slice(offset) }
}

export class DrawioAdapter implements CanvasAdapter {
  readonly engineId = 'drawio'
  readonly displayName = 'Draw.io'
  readonly supportedInMvp = true
  readonly fileExtension = '.drawio'

  defaultContent() {
    return wrap('<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>')
  }

  validate(content: string): CanvasValidationResult {
    const xml = content.trim()
    if (!xml) return { ok: false, error: '画布 XML 不能为空' }
    try {
      const { bare } = parse(xml)
      return { ok: true, normalized: bare ? wrap(xml.replace(/^<\?xml\s.*?\?>/s, '')) : xml }
    } catch (error) {
      return { ok: false, error: `无效的 Draw.io XML，请提交完整图：${String(error)}` }
    }
  }

  diffCells(prev: string, next: string) {
    const before = prev ? parse(prev).cells : new Map<string, string[]>()
    return [...parse(next).cells].filter(([id, value]) =>
      before.get(id)?.join() !== value.join()).map(([id]) => id)
  }

  // Keep display-only styles out of snapshots and restore the exact original bytes.
  highlightCells(xml: string, ids: string[]) {
    return { xml: parse(xml, new Set(ids)).highlighted, restore: () => xml }
  }
}
