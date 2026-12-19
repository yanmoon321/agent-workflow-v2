import fs from 'node:fs'
import path from 'node:path'
import { workerId } from './actor.js'
import { active, cancelFile, jobs, put, readJob, record, report, workerLost, type Job } from './jobs.js'
import { live } from './runtime.js'
import { missingReviews, verifyProof } from './verification.js'
import { hash, json, locked, save, text, type Repo } from './workspace.js'
import type { Config } from './schema.js'
import { assertCurrent, canReview } from './admission.js'
import { run } from './dispatch.js'

export function transition(r: Repo, c: Config, action: string, id: string, args: string[]) {
  const read = (): Job => readJob(record(r, id))
  const p = c.preferences
  const asJson = action === 'done' && args.includes('--json')
  if (asJson) args = args.filter((value) => value !== '--json')
  if (workerId()) throw Error('执行者不能改变任务状态')
  if (read().binding) throw Error('请用创建这条记录的旧版本处理该任务')
  if (action === 'retry') {
    const j = read()
    if (j.root !== r.root || active(j) || !['failed', 'cancelled', 'rejected', 'running'].includes(j.status))
      throw Error('请在原 worktree 续派失败、中断或退回的任务')
    if (args.length) throw Error('retry 只接收原任务编号')
    if (p.rethinkAfter && (j.rounds ?? 0) >= p.rethinkAfter)
      console.warn('返工已达配置轮数，请核对方向及任务书')
    return run(r, c, j.role, j.task, j.args ?? (j.readOnly ? ['--readonly'] : []), j)
  }
  locked(r.state, () => {
    const j = read()
    if (j.root !== r.root) throw Error('请在原任务 worktree 中执行')
    if (action === 'cancel') {
      if (workerLost(j)) throw Error('后台进程已中断，执行程序仍在运行，请核对现场后再处理')
      if (j.status !== 'running' || !live(j.pid, j.stamp) || args.join(' ') !== '--confirm')
        throw Error('仅可取消活动任务，请确认后提供 --confirm')
      save(cancelFile(r, id), 'cancel')
      console.log('已请求取消，请用 status 确认退出')
      return
    }
    if (active(j)) throw Error('任务仍在运行')
    if (action === 'close') {
      if (
        !['running', 'failed', 'cancelled', 'rejected', 'review', 'done'].includes(j.status) ||
        !args.join(' ').trim()
      )
        throw Error('关闭任务需写明原因')
      j.status = 'closed'
      j.reason = args.join(' ')
    } else if (action === 'reject') {
      if (!['done', 'review'].includes(j.status) || !args.join(' ').trim())
        throw Error('仅能退回待复查或已复查任务，请附原因')
      j.status = 'rejected'
      j.reason = args.join(' ')
      j.rounds = (j.rounds ?? 0) + 1
      if (p.rethinkAfter && j.rounds >= p.rethinkAfter) console.warn('请暂停重复修改，重新选择解决方向')
    } else if (action === 'done') {
      if (j.status !== 'review' || !fs.existsSync(report(r, id)) || !text(report(r, id)).trim())
        throw Error('仅能确认有报告的待复查任务')
      assertCurrent(r, j)
      if (j.parent) {
        const parent: Job = readJob(record(r, j.parent))
        if (!canReview(r, c, parent, j.role) || parent.snapshot !== j.snapshot)
          throw Error('关联的实现任务已经变化')
        assertCurrent(r, parent)
      }
      const proof = args.join(' ').trim()
      verifyProof(j, p, proof)
      const missing = missingReviews(j, p, jobs(r))
      for (const reason of missing.values()) throw Error(reason)
      j.status = 'done'
      j.evidence = proof
    } else if (action === 'accept') {
      if (j.status !== 'done' || j.parent || j.readOnly || args.join(' ') !== '--confirm')
        throw Error('需要主会话复查通过并得到用户确认，再使用 --confirm')
      assertCurrent(r, j)
      if (missingReviews(j, p, jobs(r)).size) throw Error('关联的必需审查已失效，需要重新复查')
      j.status = 'accepted'
      if (p.handoffReminder) {
        save(path.join(r.state, 'handoff', hash(r.root)), String(Date.now()))
        console.log('请核对运行中任务，整理交接和新会话提示词。')
      }
    } else throw Error('未知状态操作')
    put(r, j)
    if (asJson) console.log(json({ id, status: j.status, evidence: j.evidence || null }))
    else console.log(id, j.status, '不会自动归档、合并或推送')
  })
}
