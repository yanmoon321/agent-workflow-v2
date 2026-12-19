import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { cli as original, git, save, text } from '../dist/workspace.js'
import { live } from '../dist/runtime.js'

const cli = process.env.AW_CLI ?? original
const minute = 60_000
const json = (file) => JSON.parse(text(file))
async function until(check, label) {
  const deadline = Date.now() + 25_000
  do {
    const found = check()
    if (found) return found
    await delay(60)
  } while (Date.now() < deadline)
  assert.fail(label)
}

// No test clock or test-only flag in the product. Move the dispatcher's clock alone.
// The CLI, Git repository, pipes, subprocesses, status files and cleanup all run for real.
function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw supervision ')))
  const f = (n) => path.join(dir, n)
  const root = f('repo')
  const runs = f('repo/.agent-workflow/runtime/runs')
  fs.mkdirSync(root)
  git(root, 'init', '-qb', 'main')
  const env = { ...process.env, AW_FIXTURE: dir }
  const launches = []
  t.after(async () => {
    save(f('finish'), 'yes')
    await Promise.all(launches)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
  })
  const aw = (...args) => {
    const p = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      env,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
    })
    assert.ifError(p.error)
    assert.equal(p.status, 0, p.stderr)
    return p.stdout.trim()
  }
  save(
    f('clock.mjs'),
    `
    import fs from 'node:fs'
    import path from 'node:path'
    if (path.basename(process.argv[1] ?? '') === 'cli.js') {
      const clock = path.join(process.env.AW_FIXTURE, 'clock')
      const now = Date.now
      Date.now = () => fs.existsSync(clock) ? Number(fs.readFileSync(clock)) : now()
    }
  `,
  )
  save(
    f('worker.cjs'),
    `
    const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
    const { spawn } = require('node:child_process')
    const dir = process.env.AW_FIXTURE, id = process.env.AGENT_WORKFLOW_WORKER
    const prompt = fs.readFileSync(0, 'utf8')
    if (!prompt.includes('一次性') || !prompt.includes('scenario')) process.exit(8)
    const tmp = os.tmpdir()
    if (![process.env.TEMP, process.env.TMP, process.env.TMPDIR].every(v => v === tmp)) process.exit(9)
    fs.writeFileSync(path.join(tmp, 'test-artifact'), 'scratch')
    const helper = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 45000)'], {
      windowsHide: true, stdio: 'ignore', detached: process.platform === 'win32'
    })
    helper.unref()
    const state = JSON.stringify({tmp, pid:helper.pid, cli:process.pid})
    const prior = path.join(dir, id + '.prior')
    if (prompt.includes('scenario-busy') && !fs.existsSync(prior)) {
      fs.writeFileSync(prior, state)
      console.error('server busy')
      process.exit(1)
    }
    fs.writeFileSync(path.join(dir, id + '.ready'), state)
    const start = Date.now()
    const timer = setInterval(() => {
      if (Date.now() - start > 35000) process.exit(7)
      if (!fs.existsSync(path.join(dir, 'finish')) && !fs.existsSync(path.join(dir, id + '.finish'))) return
      clearInterval(timer)
      if (prompt.includes('scenario-fail')) { console.error('test failure'); process.exit(1) }
      console.log('VERIFIED ' + id)
    }, 40)
  `,
  )
  save(
    f('adapter.json'),
    JSON.stringify({ executable: process.execPath, args: [f('worker.cjs')], readOnlyArgs: [] }),
  )
  aw('init')
  aw('config', 'executor', f('adapter.json'))
  aw('config', 'set', 'defaults.platform', 'generic')
  for (const name of ['one', 'two', 'fail', 'busy']) save(f('repo/' + name + '.md'), 'A1: scenario-' + name)
  const exec = (...args) => {
    const p = spawn(process.execPath, [cli, ...args], {
      cwd: root,
      windowsHide: true,
      env: { ...env, NODE_OPTIONS: '--import=' + pathToFileURL(f('clock.mjs')).href },
    })
    const log = { out: '', err: '' }
    p.stdout.on('data', (d) => {
      log.out += d
    })
    p.stderr.on('data', (d) => {
      log.err += d
    })
    log.exit = new Promise((resolve) =>
      p.on('close', (code) => {
        log.code = code
        resolve(code)
      }),
    )
    launches.push(log.exit)
    return log
  }
  const ready = async (name = 'one') => {
    const id = await until(() => {
      if (!fs.existsSync(runs)) return
      for (const n of fs.readdirSync(runs).filter((n) => n.endsWith('.json'))) {
        const j = json(path.join(runs, n))
        if (j.task === name + '.md' && fs.existsSync(f(j.id + '.ready'))) return j.id
      }
    }, 'worker did not start ' + name)
    const record = () => json(path.join(runs, id + '.json'))
    const child = json(f(id + '.ready'))
    assert(live(child.pid) && live(child.cli))
    assert(fs.existsSync(path.join(child.tmp, 'test-artifact')))
    assert.equal(path.dirname(child.tmp), fs.realpathSync(os.tmpdir()))
    const start = Date.parse(record().start)
    const advance = (ms) => save(f('clock'), String(start + ms))
    const sample = async (minutes) => {
      advance(minutes * minute)
      return until(() => {
        const c = record().lastCheck
        if (c?.elapsedMinutes === minutes) return c
      }, 'missing sample ' + minutes)
    }
    const cleaned = async () => {
      await until(() => !live(child.cli) && !live(child.pid) && !fs.existsSync(child.tmp), 'leaked resources')
      assert(!record().warning, record().warning)
      assert(fs.existsSync(path.join(runs, id + '.1.log')))
      assert(fs.existsSync(f('repo/' + name + '.md')))
    }
    return { id, record, start, advance, sample, child, cleaned, finish: () => save(f(id + '.finish'), 'ok') }
  }
  return { f, aw, exec, ready, runs }
}

test('--wait 模拟 19:59 到 80 分钟，静默、输出和写入分别检查，正常收回临时进程及文件', async (t) => {
  const { f, aw, exec, ready, runs } = fixture(t)
  assert.equal(JSON.parse(aw('config', 'show', '--json')).defaults.timeoutMinutes, null)
  const proc = exec('run', 'build', 'one.md', '--wait')
  const j = await ready()
  j.advance(20 * minute - 1000)
  await delay(700)
  assert.equal(j.record().lastCheck, undefined)
  const first = await j.sample(20)
  assert.equal(first.alive, true)
  assert.equal(first.idleMinutes, 20)
  assert.equal(first.workspaceChanged, false)
  await until(() => proc.err.includes('运行检查'), 'missing foreground output')
  const status = JSON.parse(aw('status', '--active', '--json')).jobs[0]
  assert.equal(status.lastActivity, first.lastActivity)
  assert.deepEqual(status.lastCheck, first)
  const out = path.join(runs, j.id + '.1.log.out')
  fs.appendFileSync(out, 'progress\n')
  const stamp = new Date(j.start + 39 * minute)
  fs.utimesSync(out, stamp, stamp)
  const second = await j.sample(40)
  assert.equal(second.idleMinutes, 1)
  save(f('repo/produced.txt'), 'preserve')
  const third = await j.sample(60)
  assert.equal(third.workspaceChanged, true)
  assert.equal(third.idleMinutes, 0)
  const fourth = await j.sample(80)
  assert.equal(fourth.idleMinutes, 20)
  assert.equal(fourth.workspaceChanged, false)
  assert.equal(j.record().attempts, 1)
  assert.equal(j.record().status, 'running')
  assert.equal(proc.code, undefined)
  assert(live(j.child.pid))
  j.finish()
  assert.equal(await proc.exit, 0, proc.err)
  assert.equal((proc.err.match(/运行检查/g) ?? []).length, 4)
  assert.match(proc.out, /VERIFIED/)
  assert.equal(text(f('repo/produced.txt')), 'preserve')
  assert.equal(j.record().status, 'review')
  assert.match(aw('wait', j.id), /VERIFIED/)
  await j.cleaned()
  aw('done', j.id)
  console.log(
    'clock checkpoints',
    [first, second, third, fourth].map((c) => [c.elapsedMinutes, c.idleMinutes, c.workspaceChanged]),
  )
})

test('多份只读任务各自检查，取消只清理本项，另一项继续交付', async (t) => {
  const { aw, exec, ready } = fixture(t)
  const proc = exec('run', 'research', 'one.md', 'two.md', '--wait')
  const [a, b] = await Promise.all([ready(), ready('two')])
  assert.notEqual(a.child.tmp, b.child.tmp)
  a.advance(21 * minute)
  await until(
    () => a.record().lastCheck && b.record().lastCheck && proc.err.includes(a.id) && proc.err.includes(b.id),
    'group samples',
  )
  aw('cancel', a.id, '--confirm')
  await until(() => a.record().status === 'cancelled', 'cancel did not finish')
  await a.cleaned()
  assert(live(b.child.pid) && fs.existsSync(b.child.tmp))
  b.finish()
  assert.equal(await proc.exit, 1)
  assert.equal(b.record().status, 'review')
  assert(proc.out.includes('VERIFIED ' + b.id))
  await b.cleaned()
})

test('后台失败向 wait 返回检查和错误，回收辅助进程，保留任务外服务', async (t) => {
  const { exec, ready } = fixture(t)
  const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},45000)'], {
    windowsHide: true,
    stdio: 'ignore',
  })
  t.after(() => other.kill())
  const proc = exec('run', 'research', 'fail.md')
  assert.equal(await proc.exit, 0, proc.err)
  const j = await ready('fail')
  const wait = exec('wait', j.id)
  await j.sample(20)
  await until(() => wait.err.includes('运行检查'), 'no background check')
  j.finish()
  assert.equal(await wait.exit, 1)
  assert.match(wait.err, /执行失败/)
  assert.equal(j.record().status, 'failed')
  await j.cleaned()
  assert(live(other.pid))
})

test('容量重试前回收上一轮专用临时目录和后台服务，保留两轮日志', async (t) => {
  const { f, runs, exec, ready } = fixture(t)
  const proc = exec('run', 'build', 'busy.md', '--wait')
  const j = await ready('busy')
  const previous = json(f(j.id + '.prior'))
  assert.equal(j.record().attempts, 2)
  assert.deepEqual(j.record().attemptHistory.map(a => a.outcome), ['capacity', 'running'])
  assert.notEqual(j.child.tmp, previous.tmp)
  assert(!fs.existsSync(previous.tmp) && !live(previous.pid))
  j.finish()
  assert.equal(await proc.exit, 0, proc.err)
  assert(fs.existsSync(path.join(runs, j.id + '.2.log')))
  await j.cleaned()
})

test('仅显式设置的时限触发停止，允许本机关闭和恢复继承', async (t) => {
  const { aw, exec, ready } = fixture(t)
  aw('config', 'set', 'defaults.timeoutMinutes', 'null')
  assert.equal(JSON.parse(aw('config', 'show', '--json')).overrides['defaults.timeoutMinutes'], null)
  aw('config', 'set', 'defaults.timeoutMinutes', '5')
  const proc = exec('run', 'build', 'one.md', '--wait')
  const j = await ready()
  j.advance(6 * minute)
  assert.equal(await proc.exit, 1)
  assert.match(proc.err, /任务超时/)
  await j.cleaned()
  aw('config', 'unset', 'defaults.timeoutMinutes')
  assert.equal(JSON.parse(aw('config', 'show', '--json')).defaults.timeoutMinutes, null)
})
