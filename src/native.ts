import { info } from './experience.js'
import { invokeNative, projectNative, configPath } from './comet.js'
import { type Repo, config, file, json, save, text, hash } from './core.js'
import { parseDocument } from 'yaml'
import path from 'node:path'
import fs from 'node:fs'

export type Artifacts = { nativeRoot: string; briefPath: string; childrenPath: string; specsDir: string }
export async function native(r: Repo, ...args: string[]): Promise<any> {
  const flags = info(r, config(r.root))
  const task = args[0] === 'next' && args.includes('--session')
  if (task && !args.includes('--details')) args.push('--details')
  return invokeNative(r, args, !flags.context, !flags.learning)
}
export type Plan = {
  originalRequest?: string
  brief?: string
  capability?: string
  operations?: { id: string; operation: string; body?: string; title?: string; to_id?: string }[]
  summary: string
  acceptance: string[]
  children?: { role?: string; name: string; task: string; covers: string[]; depends_on: string[] }[]
}
export const valid = (s: string) => typeof s === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(s)
export function readPlan(f: string): Plan {
  const input = text(f)
  const p: Plan = f.endsWith('.json')
    ? JSON.parse(input)
    : {
        summary: input.trim(),
        acceptance: input
          .split(/\r?\n/)
          .map((l) => l.match(/^\s*(?:[-*]\s*)?A\d+\s*[:：]\s*(.+)/)?.[1])
          .filter(Boolean),
      }
  if (
    typeof p.summary !== 'string' ||
    !p.summary.trim() ||
    !Array.isArray(p.acceptance) ||
    !p.acceptance.length ||
    !p.acceptance.every((s) => typeof s === 'string' && s.trim() && !s.includes('<可观察的完成条件>'))
  )
    throw Error(
      '请填写任务目标和验收条件，Markdown 每行用 A1、A2 加冒号，或用 JSON 的 summary、acceptance 字段',
    )
  if (
    !f.endsWith('.json') &&
    input
      .split(/\r?\n/)
      .flatMap((l) => l.match(/^\s*(?:[-*]\s*)?(A\d+)\s*[:：]\s*(.+)/)?.[1] ?? [])
      .some((id, i) => id !== 'A' + (i + 1))
  )
    throw Error('请从 A1 开始连续编号')
  if (p.brief !== undefined && (typeof p.brief !== 'string' || !p.brief.trim()))
    throw Error('brief 需要正式需求正文')
  if (p.originalRequest !== undefined && (typeof p.originalRequest !== 'string' || !p.originalRequest.trim()))
    throw Error('originalRequest 需要用户原话')
  if (p.capability !== undefined && !valid(p.capability)) throw Error('请使用小写英文能力名称')
  if (p.operations !== undefined && (!Array.isArray(p.operations) || !p.operations.length))
    throw Error('operations 需要提供实际变更')
  if (p.children) {
    if (!Array.isArray(p.children) || !p.children.length) throw Error('children 应为非空数组')
    const names = new Set(p.children.map((c) => c.name))
    const ids = p.acceptance.map((_, i) => 'A' + (i + 1)),
      covered = new Set<string>()
    for (const c of p.children) {
      c.depends_on ??= []
      if (
        !valid(c.name) ||
        (c.role !== undefined && (!valid(c.role) || ['review', 'final'].includes(c.role))) ||
        names.size !== p.children.length ||
        typeof c.task !== 'string' ||
        !c.task.trim() ||
        !Array.isArray(c.depends_on) ||
        !c.depends_on.every((n) => names.has(n) && n !== c.name) ||
        !Array.isArray(c.covers) ||
        !c.covers.length ||
        !c.covers.every((id) => ids.includes(id))
      )
        throw Error('检查子任务的 name、task、covers 和 depends_on')
      c.covers.forEach((id) => covered.add(id))
    }
    if (ids.some((id) => !covered.has(id))) throw Error('子任务未覆盖所有验收项')
    const ready = new Set<string>()
    for (const _ of p.children)
      for (const c of p.children) if (c.depends_on.every((n) => ready.has(n))) ready.add(c.name)
    if (ready.size !== names.size) throw Error('子任务依赖有环')
  }
  return p
}

export async function createChange(r: Repo, name: string, plan: Plan) {
  if (!fs.existsSync(configPath(r.root))) {
    await native(r, 'init')
  }
  const { native: cfg } = projectNative(r.root),
    chosen = plan.capability
  const known =
    chosen && fs.existsSync(file(r.root, path.join(cfg.artifact_root, 'comet', 'specs', chosen, 'spec.md')))
  const created = await native(
    r,
    'new',
    name,
    '--task',
    plan.originalRequest ?? plan.summary,
    ...(known ? ['--capability', chosen!] : []),
  )
  plan.capability = created.capabilityDiscovery?.associationDraft?.capability ?? chosen ?? name
  return {
    artifactRoot: cfg.artifact_root as string,
    artifacts: created.artifacts as Artifacts,
    discovery: created.capabilityDiscovery,
  }
}
export async function submit(
  r: Repo,
  name: string,
  dir: string,
  t: any,
  reply: any,
  accept?: string,
  cmd?: string[],
) {
  const result = path.join(dir, t.session + '.result.json')
  save(result, json(reply))
  // Preserve the command issued by Comet. Older flow records lack commandArgs.
  const args = cmd ?? [
    'comet',
    'native',
    'next',
    name,
    '--action',
    t.actionId,
    '--session',
    t.session,
    '--result',
    '<result-json-file>',
  ]
  if (
    args[0] !== 'comet' ||
    args[1] !== 'native' ||
    args[2] !== 'next' ||
    args[3] !== name ||
    !args.includes('--result')
  )
    throw Error('未收到可提交的官方任务命令，请核对 flow status')
  const argv = args.slice(2)
  argv[argv.indexOf('--result') + 1] = result
  if (t.role === 'build' && !argv.includes('--review')) argv.push('--review', 'independent')
  if (accept && t.role === 'verify' && !t.scope && reply.output?.response?.result?.verdict === 'pass')
    argv.push('--accept-on-pass', accept)
  return native(r, ...argv)
}
export async function writePlan(r: Repo, name: string, p: Plan, artifacts?: Artifacts) {
  // Use only the official authoring files. The CLI materializes and validates existing requirements.
  if (!artifacts) {
    const root = file(r.root, path.join(projectNative(r.root).native.artifact_root, 'comet'))
    const folder = path.join(root, 'changes', name)
    artifacts = {
      nativeRoot: root,
      briefPath: path.join(folder, 'brief.md'),
      childrenPath: path.join(folder, 'children.yaml'),
      specsDir: path.join(folder, 'specs'),
    }
  }
  const local = (absolute: string) => file(r.root, path.relative(r.root, absolute))
  const capability = p.capability ?? name
  const source = 'specs/' + capability + '/spec.md'
  const acceptance = p.acceptance.map((text) => ({ source, text }))
  const zh = projectNative(r.root).native.language === 'zh-CN'
  const requestHeading = zh ? '用户原始请求' : 'Original request'
  const planHeading = zh ? '当前方案' : 'Current plan'
  const examplesHeading = zh ? '验收示例' : 'Acceptance examples'
  save(
    local(artifacts.briefPath),
    (p.originalRequest ? '## ' + requestHeading + '\n\n' + p.originalRequest + '\n\n## ' + planHeading + '\n\n' : '') +
      p.summary +
      (p.brief ? '\n\n' + p.brief : '') +
      '\n' +
      (p.children?.map((c) => '\n- ' + c.name + '  ' + c.task).join('') ?? '') +
      '\n\n## ' + examplesHeading + '\n\n' +
      p.acceptance.map((v) => '- ' + v.replace(/\s*\r?\n/g, ' ')).join('\n') +
      '\n',
  )

  const spec = local(path.join(artifacts.specsDir, capability, 'spec.md'))
  const delta = path.join(path.dirname(spec), 'delta.yaml')
  const operations =
    p.operations ?? p.acceptance.map((body, i) => ({ id: name + '.a' + (i + 1), operation: 'add', body }))
  if (fs.existsSync(delta)) {
    const doc = parseDocument(text(delta))
    if (doc.errors.length) throw doc.errors[0]
    doc.set('operations', operations)
    save(delta, doc.toString())
  } else {
    if (fs.existsSync(path.join(artifacts.nativeRoot, 'specs', capability, 'spec.md')))
      throw Error('请先通过 Comet 关联已有规格 ' + capability)
    save(
      spec,
      operations
        .map((op) => {
          if (op.operation !== 'add' || !op.body?.trim()) throw Error('新能力需提供新增条目及正文')
          return '## Requirement: ' + op.id + '\n\n' + op.body.trim() + '\n'
        })
        .join('\n'),
    )
  }
  const cf = local(artifacts.childrenPath)
  if (p.children)
    save(
      cf,
      json({
        schema: 'comet.native.children.v2',
        acceptance_index: Object.fromEntries(acceptance.map((a, i) => ['A' + (i + 1), a])),
        children: p.children.map(({ name, covers, depends_on }) => ({ name, covers, depends_on })),
      }),
    )
  else if (fs.existsSync(cf)) fs.unlinkSync(cf)
  return acceptance
}

export async function propose(
  r: Repo,
  name: string,
  dir: string,
  p: Plan,
  session: string,
  artifacts?: Artifacts,
) {
  const acceptance = await writePlan(r, name, p, artifacts)
  const shape = await native(r, 'next', name, '--session', session)
  if (shape.task?.role !== 'shape' || shape.task.session !== session)
    throw Error('当前阶段不能提交需求，请用 flow status 核对')
  const response = shape.resultTemplate
  response.output.acceptance = acceptance
  return submit(r, name, dir, shape.task, response, undefined, shape.next?.commandArgs)
}
export function options(s: any): any[] {
  return (s.continuation ?? s.next)?.commandAlternatives ?? []
}
export function ref(s: any, p: Plan) {
  return hash(json([options(s).map((a) => a.commandArgs), p])).slice(0, 16)
}
export async function decision(r: Repo, name: string, s: any, choice: string, reason: string) {
  const cmd = options(s).find((a) => a.name === choice)?.commandArgs
  if (
    !cmd ||
    cmd[0] !== 'comet' ||
    cmd[1] !== 'native' ||
    cmd[2] !== 'next' ||
    cmd[3] !== name ||
    !reason?.trim()
  )
    throw Error('请从当前选项中选择并附上用户决定的摘要')
  return native(r, ...cmd.slice(2).map((v: string) => (v === '<summary>' ? reason : v)))
}
