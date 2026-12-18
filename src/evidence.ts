import { type Repo, git, json, repo, file, text } from './core.js'
import type { Plan } from './native.js'
import path from 'node:path'

export function target(owner: Repo, t: any) {
  const dst = repo(t.projectRoot)
  if (
    dst.shared !== owner.shared ||
    (dst.root !== owner.root && !dst.root.startsWith(file(owner.root, '.worktrees') + path.sep))
  )
    throw Error('执行位置与当前项目不符')
  return dst
}
export function taskBody(plan: Plan, t: any, prior: string, template: any) {
  const child = plan.children?.find((c) => c.name === t.child)
  if (t.child && !child) throw Error('找不到对应的子任务')
  const task = {
    role: t.role,
    scope: t.scope,
    child: t.child,
    readOnly: t.readOnly,
    acceptance: t.acceptance,
    originalRequest: t.originalRequest ?? plan.originalRequest,
    artifacts: t.artifacts,
    summary: plan.summary,
    assignment: child?.task,
    depends_on: child?.depends_on,
  }
  const verify = t.role === 'verify'
  return [
    'AW_INPUT=' + JSON.stringify(task),
    '按以下范围工作。子任务只完成自己的分工，父任务检查集成结果。' + (child?.task || ''),
    t.instruction,
    t.originalRequest && !t.child && verify
      ? '先对照 originalRequest、当前规格和实现核对遗漏或冲突，再逐项验收。只有用户授权的范围变更可覆盖原始要求。'
      : '',
    prior
      ? '上一次相关报告仅供定位。返工先核对已有结果和问题，再补做。独立审查请自行读取文件和复验。\n' + prior
      : '',
    '只在当前工作树工作。不要自行提交或修改 Comet、工作流配置和运行记录。不要递归派发。',
    'checks 只记录与本次验收有关的检查，每项列出关联的 acceptanceIds。范围外未执行的补充检查在 risks 中说明。缺少必要证据时不得给出通过结论。',
    '最后只输出一个 JSON 对象。下面的值为格式说明，每个枚举只选一项。填入实测证据，未运行的项目注明原因，不能虚构通过。' +
      (verify ? '验收项须完整，未通过时给出 fail 或 blocked。' : ''),
    '按 Comet 给出的完整 resultTemplate 填写，保留任务和候选标识。替换示例和上轮检查，独立验证。提交哈希由派发器填写。',
    'AW_RESULT_TEMPLATE=' + JSON.stringify(template),
  ].join('\n')
}
export function evidence(report: string, t: any, template: any) {
  let v: any
  try {
    v = JSON.parse(
      report
        .trim()
        .replace(/^```(?:json)?\s*/, '')
        .replace(/\s*```$/, ''),
    )
  } catch {
    throw Error('执行报告不是 JSON，请核对后 flow retry')
  }
  if (v?.status && v?.output) {
    // Comet checks its own result. Only bind identifiers to the claimed session.
    for (const key of ['candidateCommit', 'candidateId', 'verifierExecutionRef']) {
      if (key in template.output) v.output[key] = template.output[key]
      else delete v.output[key]
    }
    return v
  }
  // Older adapters return a flat report. Keep their contract for existing installations.
  const str = (s: any) => typeof s === 'string' && s.trim()
  const ids: string[] = t.acceptance.map((a: any) => a.id)
  if (
    !str(v?.summary) ||
    !Array.isArray(v.checks) ||
    !v.checks.length ||
    v.checks.some(
      (c: any) =>
        !str(c.name) ||
        !str(c.note) ||
        !str(c.result) ||
        (c.acceptanceIds &&
          (!Array.isArray(c.acceptanceIds) || c.acceptanceIds.some((id: string) => !ids.includes(id)))),
    ) ||
    (v.risks !== undefined && (!Array.isArray(v.risks) || !v.risks.every(str)))
  )
    throw Error('报告缺少具体自测和摘要，或引用未知验收项')
  const reply = structuredClone(template),
    o = reply.output
  const checks = v.checks.map(({ name, result, note, acceptanceIds }: any) => ({
    name,
    result,
    note,
    ...(acceptanceIds ? { acceptanceIds } : {}),
  }))
  if (t.role === 'build') {
    o.summary = v.summary
    o.checks = checks
    if (o.knownLimits) o.knownLimits = v.risks ?? []
  } else {
    const { verdict, summary, acceptance } = v
    if (t.originalRequest && !t.child) {
      const review = v.requestReview
      if (!review || !str(review.reason)) throw Error('请提供原始需求核对结果 requestReview 和依据')

      if (verdict === 'pass' && review.result !== 'aligned') throw Error('验收结论和原始需求不一致')
      if (o.response) o.response.result.requestReview = { result: review.result, reason: review.reason }
    }
    if (
      !str(verdict) ||
      !Array.isArray(acceptance) ||
      acceptance.length !== ids.length ||
      ids.some((id) => !acceptance.some((a) => a.id === id && str(a.reason) && str(a.result)))
    )
      throw Error('验收报告需要逐项提供结论、证据和总评')
    // A supplemental check explicitly marked as outside all criteria belongs in limitations.
    // Never drop a failed check, a linked check, or a check with unspecified scope.
    const supplemental = (c: any) =>
      c.result === 'not-run' && Array.isArray(c.acceptanceIds) && !c.acceptanceIds.length
    const extras = checks.filter(supplemental)
    const relevant = checks.filter((c: any) => !supplemental(c))
    const risks = [...(v.risks ?? []), ...extras.map((c: any) => c.name + ' 未执行，' + c.note)]
    if (
      verdict === 'pass' &&
      extras.length &&
      ids.some((id) => !relevant.some((c: any) => c.result === 'passed' && c.acceptanceIds?.includes(id)))
    )
      throw Error('缺少验收项的实际通过证据')
    if (
      verdict === 'pass' &&
      (acceptance.some((a) => a.result !== 'passed') || relevant.some((c: any) => c.result !== 'passed'))
    )
      throw Error('通过结论与证据不符')
    if (o.response) {
      o.checks = relevant
      Object.assign(o.response.result, { verdict, summary, acceptance, risks })
    } else
      Object.assign(o, {
        verdict,
        evidence: { checks: relevant, summary: [summary, ...risks].join('\n'), acceptance },
      })
  }
  return reply
}
export function candidate(
  r: Repo,
  t: any,
  reply: any,
  localGit: boolean,
  owner: Repo,
  artifactRoot = 'docs',
) {
  const o = reply.output
  if (t.role !== 'build' || !o.candidateCommit) return
  if (!localGit || !t.projectRoot) throw Error('需要允许在本地隔离工作树提交')
  if (git(r.root, 'status', '--porcelain')) {
    const paths = git(
      r.root,
      'ls-files',
      '--modified',
      '--deleted',
      '--others',
      '--exclude-standard',
      '-z',
    ).split('\0')
    const staged = git(r.root, 'diff', '--cached', '--name-only', '-z').split('\0')
    const cfg = '.comet/config.yaml'
    const generated =
      paths.includes(cfg) &&
      !staged.includes(cfg) &&
      !git(r.root, 'ls-files', '--', cfg) &&
      text(file(r.root, cfg)) === text(file(owner.root, cfg))
    const source = [...paths, ...staged].filter((n) => n && !(generated && n === cfg))
    const managed = (artifactRoot === '.' ? '' : artifactRoot + '/') + 'comet/'
    if (
      source.some((n) => n.startsWith(managed) || /^(?:\.comet\/|\.agent-workflow\/|\.worktrees\/)/.test(n))
    )
      throw Error('发现流程文件改动，请先核对')
    if (source.length) {
      git(r.root, 'add', '-A', '--', '.', ':(exclude).comet')
      git(r.root, 'commit', '-m', 'workflow: ' + (t.child ?? 'integration') + ' ' + t.actionId)
    }
  }
  o.candidateCommit = git(r.root, 'rev-parse', 'HEAD')
}
