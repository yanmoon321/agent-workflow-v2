// Accelerated history fixture. Generate records inside a new repository, then
// read each quarter via a fresh CLI process. No simulated records go to Comet.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('模拟 52 周的多任务记录，按季度验证跨进程接续、返工计数和报告定位', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-year-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const elsewhere = path.join(root, 'fixture')
  fs.mkdirSync(elsewhere)
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '0',
  }
  const run = (exe, ...args) =>
    execFileSync(exe, args, {
      cwd: elsewhere,
      env,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'utf8',
    })
  const cli = process.env.AW_CLI ?? path.join(import.meta.dirname, '../dist/cli.js')
  run('git', 'init', '-q', '-b', 'main')
  run(process.execPath, cli, 'init')
  const data = path.join(elsewhere, '.agent-workflow', 'runtime')
  const runs = path.join(data, 'runs')
  fs.mkdirSync(runs, { recursive: true })
  const epoch = Date.UTC(2024, 0, 1)
  const roles = [
    ['build', 'api'],
    ['build', 'ui'],
    ['verify', 'api'],
    ['verify', 'ui'],
    ['build'],
    ['verify'],
  ]
  let open
  for (let week = 1; week <= 52; week++) {
    if (open) open()
    for (let change = 0; change < 4; change++) {
      const name = 'week-' + week + '-' + change
      const ids = []
      const jobs =
        change === 3 ? [...roles.slice(0, 4), ['build', 'ui'], ['verify', 'ui'], ...roles.slice(4)] : roles
      jobs.forEach(([role, child], n) => {
        const id = randomUUID()
        const clock = epoch + ((week - 1) * 7 + change) * 86400000 + n * 60000
        const start = new Date(clock).toISOString(),
          end = new Date(clock + 30000).toISOString()
        const file = path.join(runs, id + '.json')
        fs.writeFileSync(
          file,
          JSON.stringify({
            id,
            start,
            end,
            attempts: 1,
            root: elsewhere,
            role,
            provider: 'generic',
            status: 'closed',
            previous: change === 3 && n === 4 ? ids[1] : undefined,
          }),
        )
        fs.writeFileSync(path.join(runs, id + '.md'), name + '/' + n)
        ids.push(id)
      })
      if (change === 3 && week % 13 === 0) {
        const file = path.join(runs, ids.at(-1) + '.json')
        const job = JSON.parse(fs.readFileSync(file, 'utf8'))
        const save = status => fs.writeFileSync(file, JSON.stringify({ ...job, status }))
        save('review')
        open = () => { save('closed'); open = undefined }
      }
    }
    if (week % 13 === 0) {
      const state = JSON.parse(run(process.execPath, cli, 'status', '--json'))
      assert.equal(state.total, week * 26)
      assert.equal(state.redispatches, week)
      assert.equal(new Set(state.jobs.map((j) => j.id)).size, state.total)
      assert(state.jobs.every((j) => j.elapsedSeconds === 30))
      const pending = state.jobs.filter(j => j.status === 'review')
      assert.equal(pending.length, 1)
      const [job] = pending
      assert.equal(fs.readFileSync(job.report, 'utf8'), 'week-' + week + '-3/7')
      if (week === 52) {
        const active = JSON.parse(run(process.execPath, cli, 'status', '--active', '--json'))
        assert.deepEqual(
          active.jobs.map((j) => j.id),
          [job.id],
        )
        const recent = JSON.parse(run(process.execPath, cli, 'status', '--recent', '10', '--json'))
        assert.equal(recent.jobs.length, 10)
        assert.equal(recent.jobs[0].id, job.id)
      }
      console.log('weekly snapshot', week, state.redispatches, state.total, 'one pending')
    }
  }
})
