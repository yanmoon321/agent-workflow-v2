import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { cometBin, cometJSON } from './comet.js'
import { type Config, type Repo, config, json, parse } from './core.js'

type CometPluginContextRequest = {
  task: string
  phase?: string
  path?: string
  operation?: string
  sessionId?: string
  contextMode?: string
}
export type ContextInfo = {
  status: string
  count: number
  sources: string[]
  omitted?: string
  diagnostic?: unknown
}
function enabled(root: string, c: Config, key: 'context' | 'learning') {
  const mode = c.integrations?.[key] ?? 'auto'
  return mode === 'on' || (mode === 'auto' && fs.existsSync(path.join(root, '.comet', 'config.yaml')))
}
export function info(r: Repo, c: Config) {
  return { context: enabled(r.root, c, 'context'), learning: enabled(r.root, c, 'learning') }
}
export async function lookup(
  root: string,
  c: Config,
  request: CometPluginContextRequest,
  change?: string,
  manual = false,
) {
  const info: ContextInfo = { status: 'disabled', count: 0, sources: [] }
  if ((!manual && !enabled(root, c, 'context')) || !request.task.trim()) return { info, advice: '' }
  try {
    const args = ['task', root, '--task=' + request.task]
    for (const [key, value] of Object.entries(request)) {
      if (key !== 'task' && value)
        args.push(
          '--' +
            (key === 'sessionId' ? 'session' : key === 'contextMode' ? 'context-mode' : key) +
            '=' +
            value,
        )
    }
    if (change) args.push('--workflow', 'native', '--change', change)
    const result: {
      context: { text: string; applications: { owner: string }[] }[]
      retrieval?: { status?: string }
    } = cometJSON(root, args)
    info.status = result.retrieval?.status ?? 'available'
    info.diagnostic = result.retrieval
    const blocks = result.context.map((x) => x.text).filter(Boolean)
    info.count = blocks.length
    info.sources = [...new Set(result.context.flatMap((item) => item.applications.map((a) => a.owner)))]
    return {
      info,
      advice: blocks.length
        ? '\nComet 参考资料，仅作背景，以本次任务、当前仓库和实际验证为准。\n' +
          blocks.join('\n') +
          '\n参考资料结束。\n'
        : '',
    }
  } catch {
    info.status = 'unavailable'
    return { info, advice: '' }
  }
}

// Native completion and task --complete both produce episode.completed.
export async function completeFlow(r: Repo, c: Config, name: string, state: any, choice?: string) {
  if (!enabled(r.root, c, 'learning')) return
  if (choice !== 'accept-result') {
    try {
      cometJSON(r.root, ['task', r.root, '--complete', '--workflow', 'native', '--change', name])
    } catch {
      console.warn('Comet 没有返回任务完成记录，归档已保留。')
    }
  }
  try {
    const { recordOutcome } = await import('./outcome.js')
    await recordOutcome(r.root, name, state)
  } catch (err) {
    console.warn('归档已保留，Comet 学习记录未补全。' + (err as Error).message)
  }
}
export async function completeLight(r: Repo, c: Config, action: string, id: string) {
  if (!enabled(r.root, c, 'learning')) return
  const j = parse(path.join(r.state, 'runs', id + '.json'))
  if (j.binding || (action === 'done' && !j.readOnly)) return
  try {
    cometJSON(r.root, ['task', r.root, '--complete', '--workflow', 'agent-workflow', '--change', id])
  } catch {
    console.warn('Comet 经验记录不可用，本次任务结果已保留。')
  }
}
export async function toolsCommand(r: Repo, action: string, args: string[]) {
  if (action === 'context') {
    const [task, ...options] = args
    if (!task) throw Error('context <任务描述> [--path 相对路径] [--phase 阶段] [--json]')
    const request: CometPluginContextRequest = { task }
    for (let i = 0; i < options.length; i++) {
      const key = options[i]
      if (key === '--json') continue
      if (!['--path', '--phase', '--operation'].includes(key) || !options[i + 1])
        throw Error('请检查查询参数 ' + key)
      Object.assign(request, { [key.slice(2)]: options[++i] })
    }
    const result = await lookup(r.root, config(r.root), request, undefined, true)
    console.log(
      args.includes('--json')
        ? json(result)
        : result.advice || '暂无匹配资料，检索状态 ' + result.info.status,
    )
    return
  }
  if (process.env.AGENT_WORKFLOW_WORKER) throw Error('请由主会话管理长期记忆和项目知识')
  const bin = cometBin
  const z = spawnSync(process.execPath, [bin, ...(action === 'comet' ? [] : [action]), ...args], {
    cwd: r.root,
    windowsHide: true,
    stdio: 'inherit',
  })
  if (z.error) throw z.error
  process.exitCode = z.status ?? 1
}
