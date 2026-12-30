import { expect, it } from 'vitest'
import { buildArgs } from '../server/cli/runner.js'

const options = { agent: 'codex', workspacePath: '/new project', prompt: 'hello' } as const

it('allows Codex to start in a non-Git directory with a read-only sandbox', () => {
  expect(buildArgs(options)).toEqual([
    'exec', '--json', '--sandbox', 'read-only', '-C', options.workspacePath, '--skip-git-repo-check', '-',
  ])
})

it('allows Codex to resume outside Git without using exec-only sandbox flags', () => {
  expect(buildArgs({ ...options, resumeSessionId: 'thread' })).toEqual([
    'exec', 'resume', '--json', '-c', 'sandbox_mode="read-only"', '--skip-git-repo-check', 'thread', '-',
  ])
})
