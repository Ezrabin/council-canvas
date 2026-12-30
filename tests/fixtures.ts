import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach } from 'vitest'
import { DrawioAdapter } from '../server/canvas/drawio.js'
import { CanvasManager } from '../server/canvas/manager.js'
import { SessionStorage } from '../server/storage.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

export function fixture() {
  const workspacePath = mkdtempSync(join(tmpdir(), 'council-test-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'council-data-'))
  dirs.push(workspacePath, dataDir)
  const storage = new SessionStorage(dataDir)
  const session = storage.createSession({ workspacePath })
  const canvasManager = new CanvasManager(storage)
  return { session, storage, workspacePath, dataDir, canvasManager }
}

export const blank = new DrawioAdapter().defaultContent()
export const graph = (cells: string) => blank.replace('</root>', cells + '</root>')
export const drawing = graph('<mxCell id="a" value="服务" parent="1"><mxGeometry x="2" y="5" width="20" height="9"/></mxCell>')
