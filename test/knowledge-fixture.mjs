import { data, templateYaml } from '../dist/yaml-config.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tempProject } from './fixture.mjs'
import { repo, git, save, cli, text } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { install } from '../dist/install.js'

export const base =
  'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\nknowledge:\n  provider: local\n'
export function fixture(t, opts = [], commit = true) {
  const root = tempProject(t, 'aw local notes ')
  const f = (p) => path.join(root, p)
  const write = (p, s) => save(f(p), s)
  const read = (p) => text(f(p))
  git(root, 'init', '-q', '-b', 'main')
  write('src/editor.ts', 'test')
  git(root, 'add', 'src/editor.ts')
  if (commit)
    git(
      root,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=f@local.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'test',
    )
  const r = repo(root)
  install(r, 'init', opts, data(templateYaml()))
  const c = config(r)
  const call = (args, env = {}, status = 0, input = '') => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, ...env },
      input,
    })
    assert.equal(result.status, status, result.stderr + result.stdout)
    return result
  }
  return { r, f, write, read, c, call }
}
