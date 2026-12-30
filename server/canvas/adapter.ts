import type { CanvasEngineId } from '../../shared/types.js'

export type CanvasValidationResult = { ok: true; normalized: string } | { ok: false; error: string }

export interface CanvasAdapter {
  engineId: CanvasEngineId
  displayName: string
  supportedInMvp: boolean
  fileExtension: string
  defaultContent(): string
  validate(content: string): CanvasValidationResult
  diffCells(prev: string, next: string): string[]
}
