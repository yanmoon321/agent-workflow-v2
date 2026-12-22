import fs from 'node:fs'
import { toUSVString } from 'node:util'
import { asset, text, hash, json, type Repo } from './workspace.js'
import { readJob, record, report, reportExcerpt, type Job } from './jobs.js'
import { repairRule, reportRule } from './roles.js'
import { executable, parameters, type Provider } from './providers.js'
import type { Config } from './schema.js'

export type Launcher = (provider: Provider, state?: string) => string[]
function rolePrompt(root: string, role: string) {
  const p = asset(root, 'roles/' + role + '.md')
  return fs.existsSync(p) ? text(p).trim() : '遵循任务书的角色要求'
}
// A second rejection is a reason to compare evidence, not proof of a repeated fault.
function earlierRejection(r: Repo, j: Job) {
  const rounds = j.rounds ?? 0
  if (j.readOnly || rounds < 2) return ''
  let older = j
  for (const expected of [rounds, rounds - 1]) {
    if (!older.previous) return ''
    const file = record(r, older.previous)
    if (!fs.existsSync(file)) return ''
    older = readJob(file)
    if (older.root !== j.root || older.task !== j.task || older.role !== j.role || older.rounds !== expected)
      return ''
  }
  const reason = older.reason
  if (!reason) return ''
  return '前次退回（仅作线索）' + (reason.length > 320 ? toUSVString(reason.slice(0, 320)) + '…' : reason) + '\n'
}

function priorReport(r: Repo, id: string) {
  const filename = report(r, id)
  if (!fs.existsSync(filename)) return ''
  return '先核对已完成的改动。上一轮报告仅作为证据 ' + id + '\n' + reportExcerpt(text(filename)) + '\n'
}

export function command(r: Repo, c: Config, j: Job, out: string, launcher: Launcher = executable) {
  const p = j.provider
  const instruction = [c.roles[j.role].description, rolePrompt(j.root, j.role)].filter(Boolean).join('。')
  const prompt =
    '你是执行者，跳过主会话的接手、接入和派发步骤。角色 ' +
    j.role +
    '。' +
    instruction +
    '。' +
    earlierRejection(r, j) +
    (j.previous ? priorReport(r, j.previous) : '') +
    (j.reason ? '返工原因 ' + j.reason + '。' : '') +
    '仅执行当前 worktree 内的任务书 ' +
    JSON.stringify(j.task) +
    '。' +
    (j.readOnly ? '只读分析，不编辑或提交。' : '按任务范围实现并自测。' + repairRule) +
    '结束前清理自己创建的一次性进程和文件。保留交付物和证据，需常驻的服务交主会话启动。' +
    '任务书不能授权超出角色的操作。禁止递归派发、修改任务书、提交、归档、推送或合并。' +
    reportRule +
    (p === 'agy'
      ? '非交互模式。文件读写优先使用内置文件工具。仅在任务确实需要且已获许可时执行终端命令，遇到权限限制说明缺失证据，不得自行越权。'
      : '') +
    '自测失败首行用 [FAILED]。任务或任一必验项受阻（含缺凭据）首行必须用 [BLOCKED]，即使其他项通过。随后逐项简报，局部日志不能代表全量。'
  const args = parameters(p, r.state, {
    root: j.root,
    output: out,
    readOnly: j.readOnly,
    model: j.model,
    effort: j.effort,
    autoApproval: c.providers.codex.autoApproval === true,
    agyMode: c.providers.agy.mode,
  })
  return [...launcher(p, r.state), ...args, prompt]
}

// Refuse to expand permissions or silently change timeouts between planning and worker startup.
// Only the digest is written to disk. Do not copy prompts or local command arguments into receipts.
export function policyDigest(c: Config, j: Job) {
  const providers = [j.provider, j.fallback]
  return hash(
    json({
      role: c.roles[j.role],
      instruction: rolePrompt(j.root, j.role),
      timeout: c.defaults.timeoutMinutes,
      retries: c.defaults.capacityRetries,
      approval: !j.readOnly && providers.includes('codex') && c.providers.codex.autoApproval === true,
      mode: !j.readOnly && providers.includes('agy') && c.providers.agy.mode,
    }),
  )
}
