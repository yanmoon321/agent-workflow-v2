import { tempProject } from './fixture.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { cli, git, json, repo, save, text } from '../dist/workspace.js'
import { config } from '../dist/config.js'
import { latest, prepare } from '../dist/handoff.js'
import { hook } from '../dist/document-session.js'
import { validate } from '../dist/docs.js'
function fixture(t) {
  const root = tempProject(t, 'handoff-')
  git(root, 'init', '-b', 'main')
  const f = (n) => path.join(root, n)
  const run = (...args) => {
    const p = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    })
    assert.equal(p.status, 0, p.stderr)
    return p.stdout.trim()
  }
  run('init')
  return { r: repo(root), c: config(root), f, run }
}
test('交接按本地分钟分档，重名保留两份，Comet 根目录可跟随也可覆盖', (t) => {
  const { r, c, f } = fixture(t)
  const date = new Date(2026, 11, 18, 8, 7)
  const first = prepare(r, c, '订单去重', date)
  assert.equal(first.target, 'docs/workflow/handoff/HANDOFF_20261218_0807_订单去重.md')
  save(f(first.target), 'preserve')
  const next = prepare(r, c, '订单去重', date)
  assert.match(next.target, /_2\.md$/)
  assert.equal(text(f(first.target)), 'preserve')
  assert.ok(validate(r, 'handoff', next.target).length)
  save(f('.comet/config.yaml'), 'native:\n  artifact_root: plans\n')
  const third = prepare(r, c, '复验', date)
  assert.match(third.target, /^plans\/handoff\//)
  assert.equal(latest(r, c), third.target)
  c.documents.handoffDir = 'sessions'
  assert.match(prepare(r, c, '复验', date).target, /^sessions\//)
  assert.throws(() => prepare(r, c, '../a', date))
})
test('旧版固定交接不被覆盖，显式目标优先', (t) => {
  const { r, c, f } = fixture(t)
  c.documents.handoff = 'docs/HANDOFF.md'
  save(f(c.documents.handoff), 'keep')
  assert.equal(prepare(r, c, '交接').created, false)
  assert.equal(text(f(c.documents.handoff)), 'keep')
  const event = hook(r, c, {
    hook_event_name: 'UserPromptSubmit',
    session_id: 'a',
    prompt: '写交接文档，保存到 docs/单独.md',
  })
  assert.match(event.hookSpecificOutput.additionalContext, /docs\/单独.md/)
})
test('新会话可直接读取提示词，文档未填写或缺少提示词时校验失败', (t) => {
  const { r, c, f, run } = fixture(t)
  const event = (hook_event_name) => hook(r, c, { hook_event_name, session_id: 'b', prompt: '交接一下' })
  assert.match(event('UserPromptSubmit').hookSpecificOutput.additionalContext, /agent-workflow handoff/)
  const target = run('handoff', '登录联调').split(/\r?\n/)[0]
  const data = text(f(target))
  assert.ok(data.includes(target))
  assert.equal(event('Stop').decision, 'block')
  const complete = data.replace(/^<[^>]+>$/gm, '本轮断言和实际结果')
  save(f(target), complete)
  assert.deepEqual(event('Stop'), {})
  assert.ok(run('validate', 'handoff').includes(target))
  assert.ok(run('handoff').includes('请接手'))
  save(f(target), complete.split('## 新会话提示词')[0])
  assert.ok(validate(r, 'handoff', target).includes('新会话提示词'))
})

test('带有有效待复查快照时交接命令明确提示，保留用户指定的输出契约', async (t) => {
  const { snapshot } = await import('../dist/runtime.js')
  const { put } = await import('../dist/jobs.js')
  const { r } = fixture(t)
  const id = '12345678-1234-1234-1234-123456789abc'
  put(r, {
    id,
    status: 'review',
    role: 'build',
    root: r.root,
    snapshot: snapshot(r),
    revision: 'v',
    readOnly: false,
  })
  const out = spawnSync(process.execPath, [cli, 'handoff', '进度'], {
    cwd: r.root,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /HANDOFF_/)
  assert.match(out.stderr, /快照/)
  assert.ok(out.stderr.includes(id))
})
