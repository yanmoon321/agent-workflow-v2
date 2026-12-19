import fs from 'node:fs'
import { file, json, type Repo } from './workspace.js'
import { type Config } from './schema.js'
import { latest } from './handoff.js'
import { byStart, displayedStatus, processState, pending, record, report, scanJobs } from './jobs.js'
import { checkMessage, lastActivity } from './monitor.js'

export function status(r: Repo, c?: Config) {
  const { history, invalidRecords } = scanJobs(r)
  history.sort(byStart)
  if (invalidRecords.length) console.warn("任务记录损坏", ...invalidRecords)
  const all = history.filter(pending)
  console.log(
    '工作树',
    r.root,
    '累计派发',
    history.length,
    '待处理',
    all.length,
    '返工',
    history.filter((j) => j.previous).length,
  )
  if (!all.length) console.log('没有在运行或待复查的任务')
  const handoff = c ? fs.statSync(file(r.root, latest(r, c)), { throwIfNoEntry: false })?.mtimeMs : undefined
  for (const j of all) {
    const last = lastActivity(r, j)
    const idle = Math.max(0, Math.floor((Date.now() - last) / 60000))
    const changed = j.status === 'running' ? last : Math.max(last, fs.statSync(record(r, j.id)).mtimeMs)
    const interrupted = displayedStatus(j) === 'interrupted'
    console.log(
      j.id,
      j.role,
      j.provider,
      interrupted ? 'interrupted' : j.status,
      j.root,
      j.task,
      '报告',
      report(r, j.id),
      j.error || j.reason || '',
      '耗时',
      Math.round(((Date.parse(j.end || '') || Date.now()) - (Date.parse(j.start) || Date.now())) / 1000) +
        's',
      j.status === 'running' && !interrupted
        ? '最近活动 ' +
            idle +
            ' 分钟前' +
            (c?.preferences.stallMinutes && idle >= c.preferences.stallMinutes ? '，可能停滞' : '')
        : '',
      j.lastCheck && j.status === 'running' ? checkMessage(j.id, j.lastCheck) : '',
      j.binding
        ? '旧版任务 ' + j.binding.change
        : interrupted || ['failed', 'rejected', 'cancelled'].includes(j.status)
          ? '核对现场后执行 agent-workflow retry ' + j.id
          : '',
      j.root === r.root && handoff && changed > handoff ? '交接记录可能过期' : '',
    )
  }
}

export function overview(r: Repo, asJson: boolean, args: string[] = [], extra: Record<string, unknown> = {}) {
  const onlyActive = args.includes('--active')
  const i = args.indexOf('--recent')
  const n = i >= 0 ? Number(args[i + 1]) : 0
  if (i >= 0 && (!Number.isSafeInteger(n) || n < 1)) throw Error('请指定 --recent 正整数')
  if (!asJson && !onlyActive && !n) return
  const { history, invalidRecords } = scanJobs(r)
  if (!asJson && invalidRecords.length) console.warn('任务记录损坏', ...invalidRecords)
  let all = history.sort(byStart)
  if (onlyActive) all = all.filter(pending)
  if (n) all = all.slice(-n).reverse()
  if (!asJson && (onlyActive || n)) {
    for (const j of all)
      console.log(
        j.id,
        j.role,
        displayedStatus(j),
        j.root,
        report(r, j.id),
      )
    if (!all.length) console.log('没有匹配的任务')
  }
  if (asJson)
    console.log(
      json({
        root: r.root,
        ...extra,
        ...(invalidRecords.length ? { invalidRecords } : {}),
        total: all.length,
        redispatches: all.filter((j) => j.previous).length,
        jobs: all.map((j) => {
          const last = lastActivity(r, j)
          const state = processState(j)
          return {
            ...j,
            platform: j.provider,
            binding: j.binding?.change,
            status: displayedStatus(j, state),
            ...(state === 'orphaned' ? { recovery: 'worker-exited-child-running' } : {}),
            report: report(r, j.id),
            elapsedSeconds: Math.round(
              ((Date.parse(j.end ?? '') || Date.now()) - (Date.parse(j.start) || Date.now())) / 1000,
            ),
            lastActivity: new Date(last).toISOString(),
          }
        }),
      }),
    )
}
