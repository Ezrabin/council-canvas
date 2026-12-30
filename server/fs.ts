import { execFile } from 'node:child_process'
import { accessSync, constants, opendirSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

export function expandHome(input: string): string {
  if (input === '~') return homedir()
  return input.startsWith('~/') ? join(homedir(), input.slice(2)) : input
}

export function validateDirectory(input: string): string {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('文件夹路径无效')
  const dir = resolve(expandHome(input))
  let stat
  try {
    stat = statSync(dir, { throwIfNoEntry: false })
  } catch {
    throw new Error('无法访问文件夹：' + dir)
  }
  if (!stat) throw new Error('文件夹不存在：' + dir)
  if (!stat.isDirectory()) throw new Error('路径不是文件夹：' + dir)
  return dir
}

function accessible(path: string, mode: number) {
  try { accessSync(path, mode); return true } catch { return false }
}

export function listDirectory(dirPath = homedir(), showHidden = false) {
  const path = validateDirectory(dirPath)
  const parent = dirname(path)
  const home = homedir()
  const shortcuts = [
    { name: '主目录', path: home },
    { name: '桌面', path: join(home, 'Desktop') },
    { name: '文稿', path: join(home, 'Documents') },
  ].filter(item => {
    try { return statSync(item.path).isDirectory() } catch { return false }
  })
  let children
  try { children = readdirSync(path, { withFileTypes: true }) }
  catch { throw new Error('无法读取文件夹：' + path) }
  const entries = children
    .filter(item => item.isDirectory() && (showHidden || !item.name.startsWith('.')))
    .map(({ name }) => ({ name, path: join(path, name) }))
    .filter(item => accessible(item.path, constants.R_OK | constants.X_OK))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { path, parent: parent === path ? null : parent, shortcuts, entries }
}

const ignored = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.council-canvas',
  'coverage', '__pycache__', '.venv', '.DS_Store'])

export function listWorkspaceFiles(workspacePath: string, query = '', limit = 120): string[] {
  const root = validateDirectory(workspacePath)
  const needle = query.toLowerCase()
  const files: string[] = []
  let remaining = 2500
  function scan(prefix: string, depth: number) {
    let dir
    try {
      dir = opendirSync(join(root, prefix))
      while (remaining > 0 && files.length < limit) {
        const item = dir.readSync()
        if (!item) break
        remaining--
        if (ignored.has(item.name)) continue
        const relative = prefix + item.name
        if (item.isDirectory() && depth < 5) scan(relative + '/', depth + 1)
        if (item.isFile() && relative.toLowerCase().includes(needle) &&
          accessible(join(root, relative), constants.R_OK)) files.push(relative)
      }
    } catch {
      // Skip unreadable or concurrently removed directories.
    } finally { dir?.closeSync() }
  }
  scan('', 0)
  return files
}

const script = `on run argv
  set startFolder to POSIX file (item 1 of argv) as alias
  set chosenFolder to choose folder default location startFolder
  return POSIX path of chosenFolder
end run`

export async function pickSystemFolder(initialPath?: string): Promise<{
  path?: string; cancelled: boolean; unsupported?: boolean
}> {
  if (process.platform !== 'darwin') return { cancelled: false, unsupported: true }
  let start = homedir()
  if (initialPath) {
    try { start = validateDirectory(initialPath) } catch { /* default to home */ }
  }
  try {
    const { stdout } = await promisify(execFile)('osascript', ['-e', script, '--', start], { timeout: 120_000 })
    const path = stdout.replace(/\r?\n$/, '').replace(/\/+$/, '') || '/'
    return { path, cancelled: false }
  } catch (error) {
    if (/-128|User canceled/i.test((error as { stderr?: string }).stderr ?? String(error))) return { cancelled: true }
    throw new Error('系统选择器无法打开或已超时，请使用下方目录浏览器')
  }
}
