import fs from 'node:fs'
import path from 'node:path'
import type { Repo } from './core.js'
import type { Job } from './dispatch.js'
import { live, snapshot } from './runtime.js'

const intervalMinutes = 20
const interval = intervalMinutes * 60_000
export type HealthCheck = {
  at: string
  elapsedMinutes: number
  alive: boolean
  lastActivity: string
  idleMinutes: number
  workspaceChanged: boolean | null
  log: string
}

export const attemptLog = (r: Repo, j: Job) => path.join(r.state, 'runs', j.id + '.' + j.attempts + '.log')

// A status write, including this check itself, is not evidence that work progressed.
export function lastActivity(r: Repo, j: Job) {
  const log = attemptLog(r, j)
  let last = Math.max(Date.parse(j.start) || 0, Date.parse(j.lastCheck?.lastActivity ?? '') || 0)
  for (const file of [log, log + '.out', path.join(r.state, 'runs', j.id + '.md')]) {
    const stat = fs.statSync(file, { throwIfNoEntry: false })
    if (stat?.size) last = Math.max(last, stat.mtimeMs)
  }
  return last
}

// Keep the schedule across retries. A delayed tick takes one fresh sample, never a burst.
export function monitor(r: Repo, j: Job, initial: string, notify: () => void) {
  const started = Date.parse(j.start) || Date.now()
  let previous = initial
  let next = started + interval
  return (now: number) => {
    if (now < next || !j.child) return
    next = started + (Math.floor((now - started) / interval) + 1) * interval
    let workspaceChanged = null
    if (!j.readOnly) {
      try {
        const current = snapshot(r)
        workspaceChanged = current !== previous
        previous = current
      } catch {
        // A file may move during the scan. Leave the comparison unknown.
      }
    }
    const last = workspaceChanged ? now : lastActivity(r, j)
    j.lastCheck = {
      at: new Date(now).toISOString(),
      elapsedMinutes: Math.floor((now - started) / 60_000),
      alive: live(j.child),
      lastActivity: new Date(last).toISOString(),
      idleMinutes: Math.max(0, Math.floor((now - last) / 60_000)),
      workspaceChanged,
      log: attemptLog(r, j),
    }
    notify()
  }
}

export function checkMessage(id: string, check: HealthCheck) {
  const state = !check.alive ? '进程已退出' : check.workspaceChanged ? '工作区有变化' : '进程存活'
  const hint = check.idleMinutes >= intervalMinutes || !check.alive ? '，请结合任务进度核对 ' + check.log : ''
  return (
    '[运行检查] ' +
    id +
    ' 已运行 ' +
    check.elapsedMinutes +
    ' 分钟，' +
    state +
    '，最近活动 ' +
    check.idleMinutes +
    ' 分钟前' +
    hint
  )
}
