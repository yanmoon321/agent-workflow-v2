import * as fs from 'node:fs'
import { checkSize } from './size.js'
import { type Repo, file, git, hash, json, text } from './workspace.js'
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
