import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import type { AgentId } from '../../shared/types.js'
import { cliEnvironment } from './detect.js'
import { parseCliStreamLine, type CliEvent } from './parser.js'

export interface CliRunOptions {
  agent: AgentId
  workspacePath: string
  prompt: string
  resumeSessionId?: string
  mcpConfigPath?: string
  mcpServerCommand?: { command: string; args?: string[]; env?: Record<string, string> }
  signal?: AbortSignal
  timeoutMs?: number
  onEvent?: (event: CliEvent) => void
}

export interface CliRunResult {
  text: string
  sessionId?: string
  exitCode: number | null
  error?: string
}

export interface CliRunner {
  run(options: CliRunOptions): Promise<CliRunResult>
}

export function buildArgs(options: CliRunOptions): string[] {
  const { agent, prompt, workspacePath, resumeSessionId, mcpConfigPath, mcpServerCommand } = options
  switch (agent) {
    case 'claude': {
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'plan']
      if (mcpConfigPath) args.push('--mcp-config', mcpConfigPath)
      if (resumeSessionId) args.push('--resume', resumeSessionId)
      return args
    }
    case 'codex': {
      // The resume subcommand accepts config overrides but has no --sandbox or -C flags.
      const args = resumeSessionId
        ? ['exec', 'resume', '--json', '-c', 'sandbox_mode="read-only"']
        : ['exec', '--json', '--sandbox', 'read-only', '-C', workspacePath]
      args.push('--skip-git-repo-check')
      if (mcpServerCommand) {
        const { command, args: serverArgs = [], env = {} } = mcpServerCommand
        const key = 'mcp_servers.council_canvas'
        args.push('-c', `${key}.command=${JSON.stringify(command)}`)
        args.push('-c', `${key}.args=${JSON.stringify(serverArgs)}`)
        const entries = Object.entries(env).map(([name, value]) =>
          `${JSON.stringify(name)} = ${JSON.stringify(value)}`)
        if (entries.length) args.push('-c', `${key}.env={ ${entries.join(', ')} }`)
      }
      if (resumeSessionId) args.push(resumeSessionId)
      return [...args, '-']
    }
    case 'agy': {
      const args = ['-p', prompt, '--output-format', 'stream-json', '--mode', 'plan', '--sandbox']
      if (resumeSessionId) args.push('--conversation', resumeSessionId)
      return [...args, '--add-dir', workspacePath]
    }
  }
}

export class LocalCliRunner implements CliRunner {
  async run(options: CliRunOptions): Promise<CliRunResult> {
    const { agent, workspacePath, prompt, signal, timeoutMs = 180_000, onEvent } = options
    const cancelled = `${agent} 已中止`
    if (signal?.aborted) return { text: '', exitCode: null, error: cancelled }
    if (options.resumeSessionId?.startsWith('-')) {
      return { text: '', exitCode: null, error: '无效的会话 ID' }
    }

    // A separate process group also lets us stop CLI helpers holding the pipes open.
    const grouped = process.platform !== 'win32'
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(agent, buildArgs(options), {
        cwd: workspacePath, env: cliEnvironment(), detached: grouped, stdio: 'pipe',
      })
    } catch (cause) {
      return { text: '', exitCode: null, error: `${agent} 启动失败：${String(cause)}` }
    }

    return new Promise((resolve) => {
      let text = ''
      let sessionId: string | undefined
      let stderr = ''
      let error: string | undefined
      let stopped: string | undefined
      let killTimer: NodeJS.Timeout | undefined

      function kill(signal: NodeJS.Signals) {
        if (!child.pid) return
        try {
          if (grouped) process.kill(-child.pid, signal)
          else child.kill(signal)
        } catch {
          // The process may already have exited while readline drains its output.
        }
      }

      function stop(reason: string) {
        if (stopped) return
        stopped = reason
        kill('SIGTERM')
        killTimer = setTimeout(() => kill('SIGKILL'), 2000)
      }

      const abort = () => stop(cancelled)
      signal?.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(() => stop(`${agent} 运行超时（${timeoutMs} ms）`), timeoutMs)

      function emit(event: CliEvent) {
        if (stopped) return
        switch (event.type) {
          case 'session_id': sessionId = event.sessionId; break
          case 'text_delta': text += event.text; break
          case 'final_text': text = event.text; break
          case 'error': error = event.text; break
        }
        try {
          onEvent?.(event)
        } catch (cause) {
          stop(`事件处理失败：${String(cause)}`)
        }
      }

      const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity })
      const diagnostics = createInterface({ input: child.stderr, crlfDelay: Infinity })
      stdout.on('error', (cause) => stop(`读取 stdout 失败：${cause.message}`))
      diagnostics.on('error', (cause) => stop(`读取 stderr 失败：${cause.message}`))
      stdout.on('line', (line) => {
        for (const event of parseCliStreamLine(agent, line)) emit(event)
      })
      diagnostics.on('line', (line) => {
        const message = stripVTControlCharacters(line).trim()
        if (!message) return
        stderr = `${stderr}\n${message}`.slice(-4096)
        emit({ type: 'raw', text: message })
      })

      child.on('error', (cause) => { error = `${agent} 启动失败：${cause.message}` })
      child.stdin.on('error', (cause) => { error ??= `写入提示词失败：${cause.message}` })
      child.once('close', (exitCode, exitSignal) => {
        clearTimeout(timeout)
        clearTimeout(killTimer)
        signal?.removeEventListener('abort', abort)
        if (exitCode !== 0) {
          const reason = exitSignal ? `信号 ${exitSignal}` : `退出码 ${exitCode}`
          const detail = [error, stderr.trim()].filter(Boolean).join('\n')
          error = `${agent} 运行失败（${reason}）${detail ? '：' + detail : ''}`
        }
        resolve({ text, sessionId, exitCode, error: stopped ?? error })
      })

      child.stdin.end(agent === 'agy' ? undefined : prompt)
    })
  }
}
