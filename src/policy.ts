import { cometBin } from './comet.js'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  checkSize,
  type Repo,
  type Config,
  file,
  asset,
  templates,
  git,
  parse,
  text,
  meta,
  save,
  locked,
} from './core.js'

function cometStatus(root: string) {
  const bin = process.execPath
  const args = [cometBin, 'status', '--json']
  return JSON.parse(
    execFileSync(bin, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )
}
export function comet(r: Repo, c: Config, write = false, read = cometStatus) {
  if (!c.preferences.comet) return ''
  const sel = file(r.root, '.comet/current-change.json')
  const selection = fs.existsSync(sel) ? parse(sel) : null
  if (
    selection &&
    (!['native', 'classic'].includes(selection.workflow) ||
      !selection.change ||
      (selection.branch && selection.branch !== git(r.root, 'branch', '--show-current')))
  )
    throw Error('Comet 选择与当前分支不一致，请核对')
  const data = read(r.root)
  if (
    !data.workflows ||
    (!Object.hasOwn(data.workflows, 'native') && !Object.hasOwn(data.workflows, 'classic'))
  )
    throw Error('无法识别 Comet 状态')
  const active = ['native', 'classic'].flatMap((workflow) => {
    const changes = data.workflows[workflow]?.changes ?? []
    return changes.filter((x: any) => x.status !== 'archived').map((x: any) => ({ ...x, workflow }))
  })
  if (!selection && !active.length) return ''
  const match = selection
    ? active.filter((x) => x.workflow === selection.workflow && (x.name ?? x.change) === selection.change)
    : active
  if (match.length !== 1) throw Error('Comet 活跃需求不明确，请先选择当前需求')
  const x = match[0],
    phase = String(x.phase ?? x.stage ?? '').toLowerCase()
  if (
    !phase ||
    !(x.name ?? x.change) ||
    (x.workspace?.bindingState && x.workspace.bindingState !== 'aligned')
  )
    throw Error('Comet 阶段或 worktree 绑定异常')
  if (write && phase !== 'build') throw Error('Comet 当前阶段 ' + phase + '，只有 Build 可派发实现任务')
  return [x.workflow, x.name ?? x.change, phase].join('/')
}

export function checkTask(r: Repo, c: Config, source: string, strict = false) {
  const visited = new Set<string>()
  const refs: string[] = []
  function visit(s: string, depth: number) {
    for (const m of s.matchAll(
      /^(?:[-*]\s*)?(?:任务书|需求文档|引用|Task|Brief)\s*[:：]\s*[`"']?([^`"'\r\n]+?\.md)[`"']?\s*$/gim,
    )) {
      const target = file(r.root, m[1])
      if (visited.has(target)) continue
      if (depth >= 5 || visited.size >= 20 || fs.statSync(target).size > 1_000_000)
        throw Error('任务书引用超出范围')
      visited.add(target)
      const ref = text(target)
      refs.push(ref)
      visit(ref, depth + 1)
    }
  }
  visit(source, 0)
  checkSize([source, ...refs].join('\n'), c)
  if (strict && (!source.trim() || /<(?:可观察的完成条件|相对文件路径|[^<>\n]*填写[^<>\n]*)>/.test(source)))
    throw Error('请先填写任务书')
  if (strict && c.preferences.strictEvidence && !/^(?:[-*]\s*)?A\d+[：: ]/im.test(source))
    throw Error('请在任务书中列出 A 编号验收项')
  return refs
}

export function backlog(r: Repo, [action, ...args]: string[]) {
  const dst = file(r.root, 'docs/BACKLOG.md')
  locked(r.state, () => {
    const old = fs.existsSync(dst) ? text(dst) : text(path.join(templates, 'BACKLOG.md'))
    if (!action || action === 'list') {
      console.log(old)
      return
    }
    if (action === 'add' && args.join(' ').trim() && !/[\r\n]/.test(args.join(' '))) {
      const id = Math.random().toString(36).slice(2, 10)
      save(dst, old.trimEnd() + '\n- [ ] ' + id + ' ' + args.join(' ') + '\n')
      console.log(id)
      return
    }
    if (action === 'close' && args.length === 1 && /^[a-z0-9]+$/.test(args[0])) {
      const next = old
        .split('\n')
        .map((l) => (l.startsWith('- [ ] ' + args[0] + ' ') ? l.replace('[ ]', '[x]') : l))
        .join('\n')
      if (next === old) throw Error('待办不存在或已关闭')
      save(dst, next)
      return
    }
    throw Error('backlog list | add <内容> | close <编号>')
  })
}

export function practice(r: Repo, cmd: string) {
  console.log(text(asset(r.root, 'templates/' + cmd.toUpperCase() + '.md')))
}
