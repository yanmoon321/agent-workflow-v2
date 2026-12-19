#!/usr/bin/env node
import { checkParallel } from './ownership.js'
import { assess } from './authority.js'
import { hasConfig } from './yaml-config.js'
import { latest, prepare } from './handoff.js'
import { backlog, checkTask, practice } from './policy.js'
import { status, overview } from './job-query.js'
import { transition } from './dispatch.js'
import { guide, cometVersion, cometBin, official } from './comet.js'
import { settings } from './settings.js'
import { adapter, builtin } from './providers.js'
import { setup } from './setup.js'
import * as fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { type Repo, repo, file, meta, text, asset } from './workspace.js'
import { roleReadOnly, config } from './config.js'
import { type Stage } from './schema.js'
import { hostArg } from './host-context.js'
import { launchTools, hostStatus } from './hosts.js'
import { briefing, hostHook } from './session.js'
import { ensureHost } from './install.js'
import { handoffPrompt, notes, validate } from './docs.js'
import { check, install, worktree } from './install.js'
import { worker, inspectJob, run, executable } from './dispatch.js'

const [action, ...args] = process.argv.slice(2)
async function main() {
  if (action === '--version' || action === '-v')
    return console.log(
      JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    )
  if (!action || ['help', '-h', '--help'].includes(action)) {
    console.log(
      'guide [主题] | memory / knowledge <官方子命令> | comet <官方命令及参数>\n' +
        'agent-workflow init [--host ID] [--preset multi-role] [--config <YAML|JSON>] [--full] [--git-hooks] [--codex-hooks] [--comet [-- <comet init 参数>]] | update | uninstall | doctor | ensure [--host ID] [--json]\n' +
        'config show [--host ID] [--json] [--models [ID]] | set <键> <值> | unset <键> | role <名> <职责> [--readonly] | platform [名称] <JSON>\nhandoff [极短主题] | template TASK|HANDOFF|GUIDE | worktree <新分支> <路径> [起点] | status [--active] [--host ID] [--recent N] [--json] | run <角色> <任务书> [其他独立任务书...] [--readonly] [--host ID] [--platform ID] [--model ID] [--for <实现编号>] [--wait] [--require-review] [--dry-run]\n' +
        'wait <ID> | done <ID> [证据] [--json] | accept <ID> --confirm | reject/close <ID> <原因> | cancel <ID> --confirm | retry <ID>\nbacklog list/add/close | reflect | correct | no-prose | notes [模块|--changed] | validate guide|handoff [文件] | assess <会话编号> direct|extend <目标> <工作> <理由> <文件...> | check-task <任务书> | check-task --parallel --group 路径... --group 路径... | check <Git 钩子名>',
    )
    return
  }
  if (action === 'comet') return official(args)
  if (action === 'memory' || action === 'knowledge') return official([action, ...args])
  if (action === 'guide') return guide(args)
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
    // Resolving auto for a native launch must not depend on a separate CLI being installed.
    const host = h ?? 'codex'
    const tool = event.tool_name ?? event.toolName ?? event.toolCall?.name ?? event.tool
    const out = hostHook(r, config(r, launchTools(host).includes(tool) ? host : undefined), host, event, !h)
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
  if (action === 'template') {
    const key = args[0]?.toUpperCase()
    if (
      !key ||
      ![
        'TASK',
        'HANDOFF',
        'GUIDE',
        'DESIGN',
        'NOTE',
        'REVIEW',
        'RETRO',
        'REFLECT',
        'CORRECT',
        'NO-PROSE',
      ].includes(key)
    )
      throw Error('请指定模板名称')
    return console.log(text(asset(r.root, 'templates/' + key + '.md')))
  }
  if (action === 'ensure' || action === 'status') {
    const ensure = action === 'ensure'
    const h = hostArg(args)
    r.host = h
    const extra: Record<string, unknown> = {}
    if (ensure && args.some((a) => a !== '--json'))
      throw Error('用法 agent-workflow ensure [--host ID] [--json]')
    if (ensure) {
      if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不管理项目接入')
      args.push('--active')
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
    if (!args.some((v) => ['--json', '--active', '--recent'].includes(v))) status(r, config(r))
    return overview(r, args.includes('--json'), args, extra)
  }
  if (action === 'wait') return inspectJob(r, args[0])
  const c = config(r)
  if (action === 'handoff') {
    if (args.length) {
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
  if (['done', 'accept', 'reject', 'retry', 'close', 'cancel'].includes(action)) {
    return transition(r, c, action, args[0], args.slice(1))
  }
  if (['reflect', 'correct', 'no-prose'].includes(action)) return practice(r, action)
  if (action === 'backlog') return backlog(r, args)
  switch (action) {
    case 'doctor': {
      console.log('agy 写入模式', c.providers.agy.mode)
      console.log(
        'Git:',
        r.root,
        '\nNode:',
        process.version,
        '\n默认平台:',
        c.defaults.platform,
        '备用:',
        c.defaults.fallback ?? '关闭',
      )
      const issues: string[] = []
      const enabled = new Set([
        c.defaults.platform,
        c.defaults.fallback,
        ...Object.values(c.roles).flatMap((x) => [x.platform, x.fallback]),
      ])
      for (const p of enabled) {
        if (!p) continue
        if (p === 'auto') {
          console.log('未检测到外部执行平台，请主会话核对原生子代理和角色要求，再按项目指引处理')
          continue
        }
        let cmd: string[]
        try {
          cmd = executable(p, r.state)
          if (!builtin(p)) {
            const spec = adapter(r.state, p)
            console.log(p, spec.executable)
            if (
              !spec.readOnlyArgs &&
              Object.entries(c.roles).some(
                ([name, x]) => (x.platform ?? c.defaults.platform) === p && roleReadOnly(name, x),
              )
            )
              issues.push(p + ' 缺少 readOnlyArgs')
            continue
          }
        } catch (e) {
          issues.push((e as Error).message)
          continue
        }
        const [exe, ...extra] = cmd
        const result = spawnSync(exe, [...extra, '--version'], {
          encoding: 'utf8',
          timeout: 8000,
          windowsHide: true,
        })
        if (result.status !== 0) issues.push('无法读取版本 ' + p)
        console.log(
          p,
          '按角色设置或沿用 CLI 默认模型',
          result.status === 0 ? result.stdout.trim().split('\n')[0] : 'CLI 不可用',
        )
      }
      const found = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['agent-workflow'], {
        windowsHide: true,
        encoding: 'utf8',
      })
      console.log(
        '命令入口:',
        found.status === 0 ? '已找到' : '当前 PATH 未找到 agent-workflow，使用钩子需配置 PATH',
      )
      const hooks = file(r.root, '.codex/hooks.json')
      console.log(
        'Codex Hooks:',
        fs.existsSync(hooks) && text(hooks).includes('agent-workflow hook')
          ? '已配置，信任状态请用 /hooks 核实'
          : '未配置',
      )
      const hasHooks = fs.existsSync(hooks) && text(hooks).includes('agent-workflow hook')
      if (hasHooks && found.status !== 0) issues.push('请确认 CLI 位于 Hook 进程的 PATH')
      const actual = fs.existsSync(hooks) ? JSON.parse(text(hooks)).hooks : {}
      if (hasHooks)
        for (const name of [
          'PreToolUse',
          'PreCompact',
          'UserPromptSubmit',
          'SessionStart',
          'Stop',
          'SubagentStart',
        ]) {
          if (
            !actual?.[name]?.some((x: any) => x.hooks?.some((v: any) => v.command === 'agent-workflow hook'))
          )
            issues.push('缺少 Hook ' + name)
        }
      for (const tool of c.preferences.confirmTools) {
        if (
          !actual?.PreToolUse?.some(
            (g: any) =>
              g.hooks?.some((h: any) => h.command === 'agent-workflow hook') &&
              (!g.matcher || new RegExp(g.matcher).test(tool)),
          )
        )
          issues.push('请执行 update --codex-hooks 以注册工具 ' + tool)
      }
      console.log('Comet CLI ' + cometVersion, cometBin)
      for (const [stage, commands] of Object.entries(c.checks)) {
        for (const [exe] of commands ?? []) {
          if (
            spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [exe], {
              cwd: r.root,
              windowsHide: true,
            }).status !== 0 &&
            !fs.existsSync(exe)
          )
            issues.push(stage + ' 找不到命令 ' + exe)
        }
      }
      for (const issue of issues) console.warn(issue)
      if (issues.length) process.exitCode = 1
      return
    }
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
      checkTask(r, c, text(file(r.root, args[0])), true)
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
    case 'notes':
      return notes(r, c, args[0])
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
