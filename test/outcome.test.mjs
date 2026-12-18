import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { outcomeEvents, recordOutcome } from '../dist/outcome.js'
import { cometJSON } from '../dist/comet.js'
const state = {
  archived: true,
  phase: 'archive',
  verification_result: 'pass',
  verification: { summary: { text: 'checked' }, completed_at: '2026-12-10T22:00:00Z' },
  spec_changes: [{ capability: 'login' }],
  history: [{ outcome: 'fail' }, { outcome: 'pass' }],
}
function project(t) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-outcome-'))
  const root = path.join(sandbox, '项目 demo')
  const folder = path.join(root, 'docs/comet')
  for (const p of ['archive/2026-12-11-change', 'specs/login'])
    fs.mkdirSync(path.join(folder, p), { recursive: true })
  fs.writeFileSync(path.join(folder, 'specs/login/spec.md'), '## Requirement: example\n\nlogin\n')
  fs.writeFileSync(path.join(folder, 'archive/2026-12-11-change/verification.md'), 'checked')
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 }))
  return { root, sandbox }
}
test('仅在有实际归档和对应验收历史时补记，按归档目录确定跨日来源', (t) => {
  const { root } = project(t)
  const projectEvents = (s) => outcomeEvents(root, 'project', 'change', 'docs', s)
  assert.deepEqual(projectEvents({ ...state, archived: false }), [])
  assert.deepEqual(
    projectEvents({ ...state, verification_result: 'fail' }).map((x) => x.type),
    ['change.archived'],
  )
  assert.deepEqual(
    projectEvents({ ...state, history: [] }).map((x) => x.type),
    ['change.archived', 'review.resolved'],
  )
  assert.deepEqual(
    projectEvents(state)[0].evidence.map((x) => x.source),
    ['docs/comet/specs/login/spec.md', 'docs/comet/archive/2026-12-11-change'],
  )
  assert.deepEqual(
    projectEvents(state).map((x) => x.eventId),
    projectEvents(state).map((x) => x.eventId),
  )
})
test('公开插件 SDK 与官方 CLI 共用项目和任务标识，重复回报只写一次', async (t) => {
  const { root, sandbox } = project(t)
  const home = path.join(sandbox, 'home')
  fs.mkdirSync(home)
  const saved = { ...process.env }
  t.after(() => {
    process.env = saved
  })
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    XDG_CACHE_HOME: home,
    COMET_DATA_DIR: path.join(home, '.comet'),
    COMET_DAEMON: 'off',
    COMET_TELEMETRY_DISABLED: '1',
    COMET_TASK: '',
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  })
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true })
  cometJSON(root, ['native', 'init'])
  cometJSON(root, ['task', root, '--complete', '--workflow', 'native', '--change', 'change'])
  await recordOutcome(root, 'change', state)
  await recordOutcome(root, 'change', state)
  const folder = path.join(home, '.comet/plugins/storage')
  const events = fs
    .readdirSync(folder)
    .filter((p) => p.startsWith('comet.agent-learning-project-') && p.endsWith('.json'))
    .flatMap((p) => JSON.parse(fs.readFileSync(path.join(folder, p), 'utf8')).events)
    .filter((e) => e.source.changeId === 'change')
  assert.equal(new Set(events.map((x) => x.projectId)).size, 1)
  assert.equal(new Set(events.map((x) => x.episodeId)).size, 1)
  assert.deepEqual(events.map((x) => x.type).sort(), [
    'change.archived',
    'episode.completed',
    'failure.resolved',
    'review.resolved',
  ])
})
