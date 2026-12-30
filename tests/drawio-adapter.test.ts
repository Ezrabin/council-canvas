import { expect, it } from 'vitest'
import { DrawioAdapter } from '../server/canvas/drawio.js'
import { getCanvasAdapter, listCanvasAdapters } from '../server/canvas/stubs.js'
import { blank, graph, drawing } from './fixtures.js'

const adapter = new DrawioAdapter()
it('validates the empty diagram and wraps bare models', () => {
  expect(adapter.validate(blank)).toEqual({ ok: true, normalized: blank })
  const model = drawing.match(/<mxGraphModel>.*<\/mxGraphModel>/)![0]
  expect(adapter.validate(model)).toEqual({ ok: true, normalized: drawing })
})
it.each(['', 'abc', '<svg/>', '<mxfile/>', blank.slice(0, -9), blank.replace('</mxGraphModel>', ''),
  blank.replace('id="0"', 'id="3"'), blank.replace('id="1"', 'id="2"'), graph('<mxCell>'),
  graph('<x></y>'), graph('<mxCell value="A&B"/>'), blank + blank])('rejects malformed XML %#', xml => {
  expect(adapter.validate(xml).ok).toBe(false)
})
it('detects additions and changes but ignores removals and root cells', () => {
  expect(adapter.diffCells(blank, drawing)).toEqual(['a'])
  expect(adapter.diffCells(drawing, blank)).toEqual([])
  expect(adapter.diffCells(drawing, drawing.replace('id="0"', 'id="0" style="x"'))).toEqual([])
  for (const attr of ['value', 'style', 'parent', 'source', 'target']) {
    const original = graph(`<mxCell id="a" ${attr}="old"/>`)
    expect(adapter.diffCells(original, original.replace('old', 'new'))).toEqual(['a'])
  }
  for (const attr of ['x', 'y', 'width', 'height']) {
    expect(adapter.diffCells(drawing, drawing.replace(attr + '="', attr + '="1'))).toEqual(['a'])
  }
  expect(adapter.diffCells(drawing, drawing.replace('x="2" y="5"', 'y="5" x="2"'))).toEqual([])
})
it('highlights only the display copy and restores it losslessly', () => {
  const copy = adapter.highlightCells(drawing, ['a'])
  expect(copy.xml).toContain('strokeColor')
  expect(adapter.validate(copy.xml).ok).toBe(true)
  expect(copy.restore()).toBe(drawing)
})
it('reserves both future engines', () => {
  expect(listCanvasAdapters().map(a => a.fileExtension)).toEqual(['.drawio', '.excalidraw', '.mmd'])
  expect(getCanvasAdapter('mermaid').supportedInMvp).toBe(false)
})
