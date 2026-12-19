import type { Config } from './schema.js'

// These are planning thresholds, not limits on parallelism or on deliverable size.
export const thresholds = { maxCriteria: 8, maxFiles: 10 }
const heading = /^#{2,}\s+(?:允许修改|范围|修改|要做|涉及文件|文件归属|Scope|Files)/i
export function checkSize(task: string, c: Config, refs: string[] = []) {
  const { maxCriteria = thresholds.maxCriteria, maxFiles = thresholds.maxFiles } = c.guards
  if (!maxCriteria && !maxFiles) return
  const decision = task
    .match(/^[ \t]*(?:[-*] )?(?:拆分|不可拆分|Split|Indivisible)[：:][ \t]*(.+)$/im)?.[1]
    .trim()
  if (decision && !/^(?:<.*>|待填.*|略|无|todo|n\/a|已拆分)$/i.test(decision)) return
  const ids = new Set<string>(),
    files = new Set<string>()
  for (const source of [task, ...refs]) {
    for (const m of source.matchAll(/(?:^|[^A-Za-z0-9_\\/])(A\d+)(?![A-Za-z0-9_\\/]|\.[a-z0-9])/gim))
      ids.add(m[1].toUpperCase())
    let scope = true
    for (const line of source.split(/\r?\n/)) {
      if (/^##+\s/.test(line)) scope = heading.test(line)
      const owns = /^(负责路径|Owns)[：:]/i.test(line)
      if (!owns && !(scope && /^\s*(?:[-*]|\d+[.)])\s+/.test(line))) continue
      for (const m of line.matchAll(/\x60([^\x60\n]+)\x60/g)) {
        if (!/^A\d+$/i.test(m[1]) && !m[1].includes('://')) files.add(m[1])
      }
      if (!owns && !line.includes('\x60')) {
        const bare = line.match(
          /^\s*(?:[-*]|\d+[.)])\s+(?:\[[ x]\]\s+)?([^\s，、：:]+(?:\/[^\s，、：:]*|\.[a-z0-9]+))(?:\s|$|[，、：:])/i,
        )
        if (bare) files.add(bare[1])
      }
      if (owns && !line.includes('\x60')) files.add(line.replace(/^[^:：]+[：:]/, '').trim())
    }
  }
  if (ids.size >= (maxCriteria ?? Infinity) || files.size >= (maxFiles ?? Infinity))
    throw Error(
      '请复核分工（' +
        ids.size +
        ' 个验收编号、' +
        files.size +
        ' 个范围条目）。数量只触发复核，允许超过。请在本任务书写「拆分：本组职责、共享接口归属与依赖」或「不可拆分：具体理由」。',
    )
}
