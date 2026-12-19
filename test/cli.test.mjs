import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { tmpdir } from 'node:os'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { cli, git, save } from '../dist/workspace.js'

test('独立后台进程在另一个 CLI 调用中取回结果（隔离的模拟 Codex）', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'agent cli 示例 ')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const f = (name) => path.join(root, name)
  const win = process.platform === 'win32'
  const bin = f('fake bin')
  const gitPath = spawnSync(win ? 'where.exe' : 'which', ['git'], { windowsHide: true, encoding: 'utf8' })
    .stdout.trim()
    .split(/\r?\n/)[0]
  const mock = 'require("fs").writeFileSync(process.argv[process.argv.indexOf("-o")+1],"mock-report")'
  const entry = path.join(bin, 'node_modules/@openai/codex/bin/codex.js')
  save(entry, mock)
  if (win) save(path.join(bin, 'codex.cmd'), '@exit /b 1')
  else
    save(path.join(bin, 'codex'), '#!/bin/sh\nexec "' + process.execPath + '" "' + entry + '" "$@"\n', 0o755)
  const dirs = [bin, path.dirname(gitPath)]
  if (win) dirs.push(path.join(process.env.SystemRoot, 'System32'))
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k]
  env.PATH = dirs.join(path.delimiter)
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      windowsHide: true,
      env,
      cwd: root,
      encoding: 'utf8',
      timeout: 45000,
    })
    assert.equal(result.status, 0, result.stderr || String(result.error))
    return result.stdout.trim()
  }
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'core.hooksPath', f('.git/hooks'))
  git(
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    'initial',
  )
  save(f('config.json'), JSON.stringify({ defaults: { primary: 'gpt' } }))
  run('init', '--config', 'config.json')
  save(f('task 中文.md'), '检查工作目录')
  assert.equal(JSON.parse(run('run', 'review', 'task 中文.md', '--dry-run')).command[0], 'codex')
  const id = run('run', 'review', 'task 中文.md')
  assert.match(id, /^[a-f0-9-]{36}$/)
  assert.match(run('wait', id), /mock-report/)
  assert.match(run('status'), /review/)
  run('done', id)
  assert.doesNotMatch(run('status'), new RegExp(id))
  save(f('task 中文.md'), 'A1: implement')
  const build = run('run', 'build', 'task 中文.md')
  run('wait', build)
  run('reject', build, 'change the implementation')
  const redo = run('retry', build)
  assert.notEqual(build, redo)
  run('wait', redo)
  run('done', redo)
  run('accept', redo, '--confirm')
  assert.doesNotMatch(run('status'), new RegExp(redo))
  save(entry, 'setTimeout(()=>{}, 60000)')
  const slow = run('run', 'build', 'task 中文.md')
  run('cancel', slow, '--confirm')
  const result = spawnSync(process.execPath, [cli, 'wait', slow], {
    windowsHide: true,
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 45000,
  })
  assert.equal(result.status, 1, result.stderr)
  assert.match(run('status'), /cancelled/)
  run('close', slow, 'no longer needed')
  run('uninstall')
})
