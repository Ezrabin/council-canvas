import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, parse } from 'node:path'
import { expect, it } from 'vitest'
import { expandHome, listDirectory, listWorkspaceFiles, validateDirectory } from '../server/fs.js'
import { fixture } from './fixtures.js'

it('expands home and rejects missing directories and regular files', () => {
  const { workspacePath, storage } = fixture()
  expect(expandHome('~')).toBe(homedir())
  expect(expandHome('~/docs')).toBe(join(homedir(), 'docs'))
  expect(validateDirectory('~/.')).toBe(homedir())
  expect(() => storage.createSession({ workspacePath: join(workspacePath, 'missing') })).toThrow('文件夹不存在')
  const file = join(workspacePath, 'file')
  writeFileSync(file, '')
  expect(() => validateDirectory(file)).toThrow('路径不是文件夹')
})

it('lists sorted folders with optional hidden entries and a root boundary', () => {
  const { workspacePath } = fixture()
  for (const name of ['b', '.hidden', 'a']) mkdirSync(join(workspacePath, name))
  writeFileSync(join(workspacePath, 'file'), '')
  const listing = listDirectory(workspacePath)
  expect(listing.entries.map(e => e.name)).toEqual(['a', 'b'])
  expect(listing.shortcuts.some(s => s.path === homedir())).toBe(true)
  expect(listDirectory(workspacePath, true).entries).toHaveLength(3)
  expect(listDirectory(parse(workspacePath).root).parent).toBeNull()
})

it('limits recursive searches, ignores generated files and avoids symlinks', () => {
  const { workspacePath, dataDir } = fixture()
  for (const name of ['.git', 'node_modules', 'src', '.council-canvas', '1/2/3/4/5/6']) {
    mkdirSync(join(workspacePath, name), { recursive: true })
    writeFileSync(join(workspacePath, name, 'Index.ts'), '')
  }
  writeFileSync(join(workspacePath, 'README.md'), '')
  symlinkSync(dataDir, join(workspacePath, 'outside'), 'dir')
  expect(listWorkspaceFiles(workspacePath).sort()).toEqual(['README.md', 'src/Index.ts'])
  expect(listWorkspaceFiles(workspacePath, 'SRC/ind')).toEqual(['src/Index.ts'])
  expect(listWorkspaceFiles(workspacePath, '', 1)).toHaveLength(1)
})
