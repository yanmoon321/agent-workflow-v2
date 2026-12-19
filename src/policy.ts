import * as fs from 'node:fs'
import * as path from 'node:path'
import { checkSize } from './size.js'
import { type Repo, file, asset, templates, git, hash, json, parse, text, meta, save, locked } from './workspace.js'
import { type Config } from './schema.js'

function head(root: string) {
  try {
    return git(root, 'rev-parse', '--verify', 'HEAD')
  } catch {
    return 'unborn'
  }
}
export const baseline = (r: Repo, task: string) =>
  hash(json([text(file(r.root, task)), head(r.root), git(r.root, 'branch', '--show-current')]))
export function criteria(content: string) {
  return Array.from(
    new Set([...content.matchAll(/^\s*(?:[-*]\s*)?(A\d+)[：: ]/gim)].map((m) => m[1].toUpperCase())),
  )
}
function references(r: Repo, source: string) {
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
  return refs
}

export function checkTask(r: Repo, c: Config, source: string, strict = false) {
  const refs = references(r, source)
  // A forwarded prompt can cite a whole project brief. Check inherited scope on concrete work orders.
  checkSize(source, c, strict || c.guards.maxCriteria || c.guards.maxFiles ? refs : [])
  if (strict && (!source.trim() || /<(?:可观察的完成条件|相对文件路径|[^<>\n]*填写[^<>\n]*)>/.test(source)))
    throw Error('请先填写任务书')
  if (strict && c.preferences.strictEvidence && !criteria(source).length)
    throw Error('请在任务书中列出 A 编号验收项')
  return refs
}

export function checkReferences(r: Repo, source: string, expected: string, config?: Config) {
  const refs = config ? checkTask(r, config, source, true) : references(r, source)
  if (hash(json(refs)) !== expected) throw Error('任务引用已变化')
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
