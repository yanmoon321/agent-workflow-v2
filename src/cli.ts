#!/usr/bin/env node
import { workerId } from './actor.js'
import { checkParallel } from './ownership.js'
import { assess } from './authority.js'
import { hasConfig } from './yaml-config.js'
import { latest, prepare } from './handoff.js'
import { checkTask } from './policy.js'
import { outstanding } from './jobs.js'
import { status, overview } from './job-query.js'
import { transition } from './lifecycle.js'
import { guide, official } from './comet.js'
import { settings } from './settings.js'
import { doctor } from './doctor.js'
import { setup } from './setup.js'
import * as fs from 'node:fs'
import { type Repo, repo, file, text } from './workspace.js'
import { config } from './config.js'
import { type Stage } from './schema.js'
import { hostArg } from './host-context.js'
import { hostStatus } from './hosts.js'
import { briefing, hostHook } from './session.js'
import { backlog, templateNames, template, handoffPrompt, validate } from './docs.js'
import { install, ensureHost } from './install.js'
import { check, worktree } from './git-workflow.js'
import { run } from './dispatch.js'
import { worker } from './execution.js'
import { inspectJob } from './monitor.js'

const [action, ...args] = process.argv.slice(2)
async function main() {
  if (action === '--version' || action === '-v')
    return console.log(
      JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    )
  if (!action || ['help', '-h', '--help'].includes(action)) {
    console.log(
      'comet-guide [主题] | memory / knowledge <官方子命令> | comet <官方命令及参数>\n' +
        'agent-workflow init [--host ID] [--preset multi-role] [--config <YAML|JSON>] [--full] [--git-hooks] [--codex-hooks] [--comet [-- <comet init 参数>]] | update | uninstall | doctor | ensure [--host ID] [--json]\n' +
        'config show [--host ID] [--json] [--models [ID]] | set <键> <值> | unset <键> | role <名> <职责> [--readonly] | platform [名称] <JSON>\nhandoff [极短主题] | template ' +
        templateNames.join('|') +
        ' | worktree <新分支> <路径> [起点] | status [--pending] [--host ID] [--recent N] [--json] (pending 含待复验与失败) | run <角色> <任务书> [其他独立任务书...] [--readonly] [--host ID] [--platform ID] [--model ID] [--for <实现编号>] [--wait] [--require-review] [--dry-run]\n' +
        'wait <ID> | done <ID> [证据] [--json] | reject/close <ID> <原因> | cancel <ID> --confirm | retry <ID>\nbacklog list/add/close | reflect | correct | no-prose (输出模板) | search [--comet] 路径或关键词 | history [主题] [--text] [--page N] | history add 模块主题 改动与原因 验证与缺口\nindex set 模块 [完整代码路径...] [--name 名称] [--entry 功能键[=显示名] 文件#符号] [--test 测试路径] [--ref 文档] [--drop 功能] | index retire 模块 | index sync | index affected | index connect-comet\nnotes [模块] | notes set 模块 键 经验或--drop [代码路径...] | validate guide|handoff [项目文档] | assess <会话编号> direct|extend <目标> <工作> <理由> <文件...> | check-task <任务书> | check-task --parallel --group 路径... --group 路径... | check <Git 钩子名>',
    )
    return
  }
  if (action === 'comet') return official(args)
  if (action === 'memory' || action === 'knowledge') return official([action, ...args])
  if (action === 'comet-guide' || action === 'guide') return guide(args)
  if (action === 'hook') {
    const h = hostArg(args, false)
    const event = JSON.parse(
      fs
        .readFileSync(0, 'utf8')
        .replace(/^\uFEFF/, '')
        .trim() || '{}',
    )
    if (args.includes('--start')) event.hook_event_name = 'SessionStart'
    if (args.includes('--tool')) event.hook_event_name = 'PreToolUse'
    const r: Repo = { ...repo(event.cwd || process.cwd()), host: h ?? 'codex' }
    if (!hasConfig(r.root)) {
      console.log('{}')
      return
    }
    const host = h ?? 'codex'
    const out = hostHook(r, undefined, host, event, !h)
    if (h === 'kiro' && typeof out !== 'string' && 'block' in out) {
      console.error(out.block)
      process.exitCode = 2
    } else if (typeof out === 'string') console.log(out)
    else if (h !== 'kiro' || Object.keys(out).length) console.log(JSON.stringify(out))
    return
  }
  const r: Repo = repo()
  if (['run', 'retry', 'doctor', 'config'].includes(action)) r.host = hostArg(args)
  if (['init', 'update', 'uninstall'].includes(action)) {
    const split = args.indexOf('--')
    const initComet = action === 'init' && args.includes('--comet')
    const cometArgs = initComet && split >= 0 ? args.splice(split).slice(1) : []
    if (initComet) args.splice(args.indexOf('--comet'), 1)
    const platform = cometArgs.indexOf('--platform')
    const claude =
      (platform >= 0 && cometArgs[platform + 1] === 'claude') || cometArgs.includes('--platform=claude')
    const result = install(r, action, args, action === 'init' ? await setup(r, args) : undefined, claude)
    if (initComet && result !== 'deferred') return official(['init', ...cometArgs])
    return
  }
  if (action === 'assess') return assess(r, args)
  if (action === 'config') return settings(r, args)
  if (action === '_worker') return worker(r, args[0])
  if (action === 'template') return console.log(template(r, args[0]))
  if (action === 'ensure' || action === 'status') {
    if (action === 'status') for (const i of args.keys()) if (args[i] === '--active') args[i] = '--pending'
    const ensure = action === 'ensure'
    const h = hostArg(args)
    r.host = h
    const extra: Record<string, unknown> = {}
    if (ensure && args.some((a) => a !== '--json'))
      throw Error('用法 agent-workflow ensure [--host ID] [--json]')
    if (ensure) {
      if (workerId()) throw Error('执行者不管理项目接入')
      args.push('--pending')
      extra.instructions = briefing(r, config(r))
    }
    if (h || ensure) {
      extra.host = h
        ? ensure
          ? ensureHost(r, h)
          : hostStatus(r, h)
        : { state: 'unknown', message: '主会话按所在平台传 --host，已跳过写入' }
      if (!args.includes('--json')) {
        console.log('主会话接入', extra.host)
        if (ensure) console.log(extra.instructions)
      }
    }
    if (!args.some((v) => ['--json', '--pending', '--recent'].includes(v))) status(r, config(r))
    return overview(r, args.includes('--json'), args, extra)
  }
  if (action === 'wait') return inspectJob(r, args[0])
  const c = config(r)
  if (['history', 'search', 'notes', 'index', 'recall', 'record'].includes(action)) {
    const { projectKnowledge } = await import('./knowledge.js')
    return projectKnowledge(r, c, action, args)
  }
  if (action === 'handoff') {
    if (args.length) {
      const job = outstanding(r)
      if (job) console.warn('任务 ' + job.id + ' 尚未收尾。写入交接文档会影响工作区快照，请核对后再复验。')
      const p = prepare(r, c, args.join(' '))
      console.log(p.target)
      console.log(
        p.created
          ? '已创建交接草稿，主会话须补齐真实内容，复核后交付。'
          : '保留项目指定的固定文件，请先读取再补充。',
      )
    } else {
      const target = latest(r, c)
      const missing = validate(r, 'handoff', target)
      if (missing.length) throw Error('请补齐 ' + target + ' 的 ' + missing.join('、'))
      console.log(target + '\n' + handoffPrompt(r, target))
    }
    return
  }
  if (['done', 'reject', 'retry', 'close', 'cancel'].includes(action)) {
    return transition(r, c, action, args[0], args.slice(1))
  }
  if (['reflect', 'correct', 'no-prose'].includes(action)) return console.log(template(r, action))
  if (action === 'backlog') return backlog(r, args)
  switch (action) {
    case 'doctor':
      return doctor(r, c)
    case 'worktree':
      return worktree(
        r,
        args[0],
        args[1],
        args[2] || c.preferences.base || 'HEAD',
        c.preferences.checkUpstream,
      )
    case 'run':
      return run(r, c, args[0], args[1], args.slice(2))
    case 'check-task':
      if (args[0] === '--parallel') return checkParallel(r, args.slice(1))
      if (args.length !== 1) throw Error('check-task 每次检查一份任务书。并行分工只传分组路径。')
      checkTask(r, c, text(file(r.root, args[0])), console.warn)
      return
    case 'check':
      return check(
        r,
        c,
        args[0] as Stage,
        args[0] === 'pre-push' && c.preferences.excludeDelivery.length && !process.stdin.isTTY
          ? fs.readFileSync(0, 'utf8')
          : '',
      )
    case 'validate': {
      const kind = args[0] as 'guide' | 'handoff'
      const target = args[1] || (kind === 'handoff' ? latest(r, c) : c.documents[kind])
      const missing = validate(r, kind, target)
      if (missing.length) throw Error('缺少内容：' + missing.join('、'))
      console.log('文档结构通过')
      if (kind === 'handoff') console.log(target + '\n' + handoffPrompt(r, target))
      return
    }
    default:
      throw Error('未知命令，请使用 agent-workflow help')
  }
}
main().catch((e) => {
  if (action === 'hook') {
    console.error('agent-workflow: ' + e.message)
    process.exitCode = 2
  } else {
    console.error(e.message)
    process.exitCode = 1
  }
})
