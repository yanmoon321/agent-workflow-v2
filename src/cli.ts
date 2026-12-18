#!/usr/bin/env node
import { backlog, checkTask, comet, practice } from './policy.js'
import { transition } from './dispatch.js'
import { guide, cometVersion, cometBin } from './comet.js'
import { flow, overview } from './flow.js'
import { info, toolsCommand, completeLight } from './experience.js'
import { settings } from './settings.js'
import { adapter } from './providers.js'
import { setup } from './setup.js'
import * as fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { repo, config, file, meta, text, asset, type Stage } from './core.js'
import { notes, hook, validate } from './docs.js'
import { check, install, worktree } from './install.js'
import { status, worker, inspectJob, run, executable } from './dispatch.js'

const [action, ...args] = process.argv.slice(2)
async function main() {
  if (action === '--version' || action === '-v')
    return console.log(
      JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    )
  if (!action || ['help', '-h', '--help'].includes(action)) {
    console.log(
      'guide [主题] | context <任务> [--path 相对路径] [--phase 阶段] [--json] | memory / knowledge <官方子命令> | comet <官方命令及参数>\n' +
        'agent-workflow init [--preset multi-role] [--config <JSON>] [--full] [--git-hooks] [--codex-hooks] [--comet] | update | uninstall | doctor\n' +
        'flow start <name> <plan> [--task 原始请求] [--build-model ID] [--review-model ID] | status <name> | decide <name> <choice> <reference> <summary> [--local-git] [--once] [--accept-on-pass 用户授权摘要] | resume <name> | retry <name> <ID> <reason> | revise <name> <plan> | diagnose <name> | repair <name> --confirm | cancel <name> <reason> --confirm\nconfig show [--json] | set <键> <值> | unset <键> | role <名> <职责> [--readonly] | executor <JSON>\ntemplate TASK|HANDOFF|GUIDE | worktree <新分支> <路径> [起点] | status [--active] [--recent N] [--json] | run <角色> <任务书> [--readonly] [--provider gpt|agy|generic] [--model ID] [--for <实现编号>] [--dry-run]\n' +
        'wait <ID> | done <ID> [证据] | accept <ID> --confirm | reject/close <ID> <原因> | cancel <ID> --confirm | retry <ID>\nbacklog list/add/close | reflect | correct | no-prose | comet | notes [模块|--changed] | validate guide|handoff [文件] | check-task <任务书> | check <Git 钩子名>',
    )
    return
  }
  if (action === 'guide') return guide(args)
  if (action === 'hook') {
    const event = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))
    const r = repo(event.cwd || process.cwd())
    if (!fs.existsSync(file(r.root, meta + '/config.json'))) {
      console.log('{}')
      return
    }
    console.log(JSON.stringify(hook(r, config(r.root), event)))
    return
  }
  const r = repo()
  if (['init', 'update', 'uninstall'].includes(action))
    return install(r, action, args, action === 'init' ? await setup(r, args) : undefined)
  if (['memory', 'knowledge', 'context'].includes(action) || (action === 'comet' && args.length))
    return toolsCommand(r, action, args)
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
  if (action === 'flow') return flow(r, config(r.root), args)
  if (action === 'status') {
    if (!args.some((v) => ['--json', '--active', '--recent'].includes(v))) status(r, config(r.root))
    return overview(r, args.includes('--json'), args)
  }
  if (action === 'wait') return inspectJob(r, args[0])
  const c = config(r.root)
  if (['done', 'accept', 'reject', 'retry', 'close', 'cancel'].includes(action)) {
    const result = transition(r, c, action, args[0], args.slice(1))
    if (action === 'done' || action === 'accept') await completeLight(r, c, action, args[0])
    return result
  }
  if (['reflect', 'correct', 'no-prose'].includes(action)) return practice(r, action)
  if (action === 'backlog') return backlog(r, args)
  if (action === 'comet') return console.log(comet(r, c) || '未绑定或未开启 Comet')
  switch (action) {
    case 'doctor': {
      console.log('Comet 联动', info(r, c), 'agy 写入模式', c.providers.agy.mode)
      console.log(
        'Git:',
        r.root,
        '\nNode:',
        process.version,
        '\n默认通道:',
        c.defaults.primary,
        '备用:',
        c.defaults.fallback ?? '关闭',
      )
      const issues: string[] = []
      const enabled = new Set([
        c.defaults.primary,
        c.defaults.fallback,
        ...Object.values(c.roles).flatMap((x) => [x.primary, x.fallback]),
      ])
      for (const p of ['gpt', 'agy'] as const) {
        if (!enabled.has(p)) continue
        let cmd: string[]
        try {
          cmd = executable(p)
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
          c.providers[p].model || '沿用 CLI 默认模型',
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
          issues.push('请执行 update 以注册工具 ' + tool)
      }
      if (enabled.has('generic')) {
        const v = adapter(r.state)
        console.log('generic', v.executable)
        if (
          !v.readOnlyArgs &&
          Object.values(c.roles).some((x) => (x.primary ?? c.defaults.primary) === 'generic' && x.readOnly)
        )
          issues.push('generic 缺少 readOnlyArgs')
      }
      console.log('Comet Native ' + cometVersion, cometBin)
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
      if (c.preferences.comet) console.log('Comet', comet(r, c) || '未绑定')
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
      const missing = validate(r, kind, args[1] || c.documents[kind])
      if (missing.length) throw Error('缺少内容：' + missing.join('、'))
      console.log('文档结构通过')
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
