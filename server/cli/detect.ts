import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import type { AgentId, ProviderStatus } from '../../shared/types.js'

const exec = promisify(execFile)

export function cliEnvironment(): NodeJS.ProcessEnv {
  const path = [process.env.PATH, join(homedir(), '.local', 'bin')].filter(Boolean)
  return { ...process.env, PATH: path.join(delimiter) }
}

async function detect(id: AgentId, name: string): Promise<ProviderStatus> {
  const options = { env: cliEnvironment(), timeout: 5000, killSignal: 'SIGKILL' as const }
  let commandPath: string | null = null
  try {
    const location = await exec('/usr/bin/which', [id], options)
    commandPath = location.stdout.trim()
    if (!commandPath) throw new Error(`找不到 ${id}`)

    const { stdout, stderr } = await exec(commandPath, ['--version'], options)
    const output = stripVTControlCharacters(stdout.trim() || stderr.trim())
    const version = output.match(/\bv?(\d+\.\d+(?:\.\d+)*(?:[-+][\w.-]+)?)/)?.[1]
    if (!version) throw new Error(`无法识别 ${id} 的版本号`)
    return { id, name, available: true, commandPath, version }
  } catch (cause) {
    const error = cause instanceof Error && 'killed' in cause && cause.killed
      ? `${name} 探测超时`
      : commandPath ? String(cause) : `未找到命令 ${id}`
    return { id, name, available: false, commandPath, version: null, error }
  }
}

export function detectProviders(): Promise<ProviderStatus[]> {
  return Promise.all([
    detect('claude', 'Claude Code'),
    detect('codex', 'Codex'),
    detect('agy', 'Antigravity'),
  ])
}
