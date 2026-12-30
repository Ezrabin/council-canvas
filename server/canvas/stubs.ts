import type { CanvasEngineId } from '../../shared/types.js'
import type { CanvasAdapter, CanvasValidationResult } from './adapter.js'
import { DrawioAdapter } from './drawio.js'

abstract class ReservedAdapter implements CanvasAdapter {
  abstract engineId: CanvasEngineId
  abstract displayName: string
  abstract fileExtension: string
  readonly supportedInMvp = false
  defaultContent() { return '' }
  validate(_content: string): CanvasValidationResult {
    return { ok: false, error: `${this.displayName} 暂未支持` }
  }
  diffCells(_prev: string, _next: string): string[] { return [] }
}

export class ExcalidrawAdapter extends ReservedAdapter {
  readonly engineId = 'excalidraw'
  readonly displayName = 'Excalidraw'
  readonly fileExtension = '.excalidraw'
}

export class MermaidAdapter extends ReservedAdapter {
  readonly engineId = 'mermaid'
  readonly displayName = 'Mermaid'
  readonly fileExtension = '.mmd'
}

const adapters: Record<CanvasEngineId, CanvasAdapter> = {
  drawio: new DrawioAdapter(), excalidraw: new ExcalidrawAdapter(), mermaid: new MermaidAdapter(),
}
export function getCanvasAdapter(engine: CanvasEngineId) { return adapters[engine] }
export function listCanvasAdapters() { return Object.values(adapters) }
