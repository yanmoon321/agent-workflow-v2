import {
  upgradePlatformKeys,
  hasConfig,
  hasYaml,
  saveProject,
  readProject,
  localYaml,
  readLocal,
  saveLocal,
} from './yaml-config.js'
import type { Host } from './host-context.js'
import { hostArg, hosts } from './host-context.js'
import { hostStatus, syncHost, shells, toolNames } from './hosts.js'
import { snapshot } from './runtime.js'
import { active, jobs, pending } from './jobs.js'
import { rule } from './session.js'
import { introduce } from './settings.js'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import { roleDefaults, config } from './config.js'
import { type Repo, file, git, text, parse, hash, save, json, meta, locked, templates } from './workspace.js'
import { type Stage, type Config, stages, jsonSchema } from './schema.js'

const events = ['PreCompact', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'PreToolUse', 'SessionStart']
const cmd = 'agent-workflow hook'
const oldMatcher = '^(Agent|spawn_agent|send_input|SendMessage)$'
const toolMatcher = (tools: string[]) =>
  '^(' +
  [...new Set(['Agent', 'spawn_agent', 'send_input', 'SendMessage', ...toolNames, ...shells, ...tools])].join(
    '|',
  ) +
  ')$'
const group = (key: string, matcher = oldMatcher) => ({
  ...(key === 'PreToolUse' ? { matcher } : {}),
  hooks: [{ type: 'command', command: cmd, timeout: 15 }],
})
const begin = '<!-- agent-workflow:start -->',
  end = '<!-- agent-workflow:end -->'
const previousBlock =
  begin +
  '\n阅读 .agent-workflow/WORKFLOW.md。接手任务先运行 agent-workflow status --active --json。用户询问或调整角色、模型时主动运行 agent-workflow config show --json。\n' +
  end
const oldBlock = previousBlock.replace(
  '用户询问或调整角色、模型时主动运行 agent-workflow config show --json。',
  '派发沿用本机 CLI 默认值。用户问分工时查 agent-workflow config show --json，问模型时按 WORKFLOW.md 加 --models。执行者只做任务书指定的工作。',
)
const previousFormat = [
  begin,
  '若收到执行者任务书或环境含 AGENT_WORKFLOW_WORKER，只做该任务，跳过下列主会话步骤。',
  '主会话先读 .agent-workflow/WORKFLOW.md。每个新会话若尚未收到本项目派发提示，首次可写开发前主动运行 agent-workflow ensure --host <当前平台> --json（平台用 codex、agy、claude、gemini、copilot、cursor、kiro、qwen 或 opencode），接入当前平台并检查未完成任务。只读接手仅查 agent-workflow status --active --json。',
  rule,
  '直接沿用本机 CLI 默认值。问分工时查 agent-workflow config show --json，查询模型按需加 --models。Comet 流程遵循官方技能。',
  end,
].join('\n')
const block = previousFormat.replace('直接沿用本机 CLI 默认值。', '未指定模型时沿用所选方式的默认设置。')
const v244Block = previousFormat.replace(
  rule,
  '主会话先判断整个用户目标的工作量。只读直接分析。用户明确指令优先。大任务先看 git worktree list，按可独立验收的成果拆分。不要让用户选模型、确认分工或填写材料。 工作量较大先派发。独立任务能并行就同时派发。只有一个工作树时，获准创建临时工作树就用 agent-workflow worktree 准备。多个独立成果有条件隔离时先写齐任务书，各自逐行写「负责路径：实际相对文件」，一次执行 agent-workflow run build .agent-workflow/tasks/a.md ../另一工作树/.agent-workflow/tasks/b.md --host <当前平台> --wait。禁止先等第一份完成再启动独立的第二份。高耦合部分交同一执行者，有依赖先复验上游。单项用 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。 小改可跨文件。主会话先用 assess 说明目标、工作、理由和预计文件，再完成修改。禁止化整为零、借用执行身份、绕过检查或事后补派。保留原命令，每 20 分钟查看运行检查。核对差异和证据，复验通过后执行 agent-workflow done <任务编号> "实际结果"，再整合和汇报。',
)
const v243Block = previousFormat.replace(
  rule,
  '主会话先判断依赖和派发机会。有可用执行平台时，能独立交付、自测的实现先在项目内写任务书。使用仓库相对路径，例如 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。' +
    '多项独立任务先备齐任务书，能并行就同时派发。多份同角色的独立只读任务书用一条命令并行收取，例如 agent-workflow run research a.md b.md --host <当前平台> --wait。同一工作树只能并行只读任务，涉及写入需分开工作树或串行。有依赖时先复验上一步。' +
    '保持原命令运行，宿主支持时分段等待。每 20 分钟查看运行检查，正常继续，疑似停滞就核对进度和日志。需保留的服务由主会话启动。' +
    '主会话核对实际改动与证据，复验通过后执行 agent-workflow done <任务编号> 记录结果，再向用户汇报。证据不足先补验或退回。' +
    '小改、只读咨询、用户指定直做、无可用平台或流程限定身份时直接按要求处理。',
)
const oldDispatchRule =
  '主会话在动手实现前检查派发。能独立交付、验收明确且有可用执行器的实现，先写项目内任务书并实际运行 agent-workflow run build <任务书路径> --wait，单个任务也适用。' +
  '命令直接返回报告，核对差异并复验。后台任务才需要 agent-workflow wait <编号>。小改、只读咨询、用户明确直做、无可用执行器或当前流程要求特定身份时直接按要求处理。'
const oldDispatchBlock = previousFormat.replace(rule, oldDispatchRule)
const priorBlock = previousBlock.replace('status --active --json。', 'status。')
const manifest = meta + '/install.json'
type Plan = {
  hosts?: Parameters<typeof syncHost>[2]['hosts']
  version: number
  assets: Record<string, string>
  hooks: string[]
  git: boolean
  agents: boolean
  createdAgents: boolean
  createdHooks: boolean
  full?: boolean
  codex?: boolean
  matcher?: string
}
const assets: Record<string, string> = {
  [meta + '/config.schema.json']: 'config.schema.json',
  ...Object.fromEntries(
    ['build', 'research', 'review', 'final', 'architect', 'spec-review'].map((k) => [
      meta + '/roles/' + k + '.md',
      'roles/' + k + '.md',
    ]),
  ),
  [meta + '/WORKFLOW.md']: 'WORKFLOW.md',
  'docs/AI-NOTES.md': 'AI-NOTES.md',
  'docs/BACKLOG.md': 'BACKLOG.md',
  ...Object.fromEntries(
    ['TASK', 'GUIDE', 'HANDOFF', 'NOTE', 'DESIGN', 'REVIEW', 'RETRO', 'REFLECT', 'CORRECT', 'NO-PROSE'].map(
      (x) => [meta + '/templates/' + x + '.md', x + '.md'],
    ),
  ),
}
const skillBase = (host?: Host) => (host === 'claude' ? '.claude' : '.agents') + '/skills/agent-workflow/'
const skillAssets = ['SKILL.md', 'agents/openai.yaml']
function syncSkill(r: Repo, plan: Plan, host?: Host, remove = false) {
  const base = skillBase(host)
  const main = file(r.root, base + 'SKILL.md')
  if (!remove && fs.existsSync(main) && !plan.assets[base + 'SKILL.md']) return
  for (const name of skillAssets) {
    const rel = base + name,
      dst = file(r.root, rel)
    const existing = fs.existsSync(dst) ? text(dst).replace(/\r\n/g, '\n') : undefined
    if (existing !== undefined && hash(existing) !== plan.assets[rel]) {
      if (name === 'SKILL.md' && !remove) return
      continue
    }
    if (remove) {
      if (existing !== undefined && plan.assets[rel]) fs.unlinkSync(dst)
      continue
    }
    const body = text(path.resolve(templates, '../skills/agent-workflow', name)).replace(/\r\n/g, '\n')
    if (existing !== body) save(dst, body)
    plan.assets[rel] = hash(body)
  }
}
function gitHooks(r: Repo, remove: boolean) {
  for (const stage of stages) {
    const dst = git(r.root, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks/' + stage)
    const dir = path.join(r.shared, 'hooks')
    if (path.relative(dir, dst) !== stage || fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      console.warn('已配置独立 hooks 目录，跳过 ' + stage)
      continue
    }
    const content =
      '#!/bin/sh\n# managed by agent-workflow\nif [ -f .agent-workflow/config.yaml ] || [ -f .agent-workflow/config.json ]; then\n  agent-workflow check ' +
      stage +
      '\nfi\n'
    const existing = fs.lstatSync(dst, { throwIfNoEntry: false })
    if (existing) {
      const legacy = content.replace('[ -f .agent-workflow/config.yaml ] || ', '')
      if (existing.isFile() && [legacy, content].includes(text(dst))) {
        if (remove) fs.unlinkSync(dst)
        else if (text(dst) === legacy) save(dst, content, 0o755)
      } else console.warn('保留现有钩子 ' + stage)
    } else if (!remove) save(dst, content, 0o755)
  }
}
function outstanding(r: Repo) {
  // Project settings are part of the evidence snapshot. Do not invalidate an outstanding delivery.
  const local = jobs(r).filter((j) => j.root === r.root && pending(j))
  let digest: string | undefined
  return (
    local.find(active) ??
    local.find(
      (j) =>
        (j.status === 'review' || j.status === 'done') &&
        j.snapshot &&
        j.snapshot === (digest ??= snapshot(r)),
    )
  )
}

// Copy durable data once. Old versions keep their originals, never live locks or approval tickets.
function migrateState(r: Repo) {
  const state = path.join(r.shared, 'agent-workflow')
  const marker = path.join(r.state, 'migrated')
  if (!fs.lstatSync(state, { throwIfNoEntry: false })?.isDirectory() || fs.existsSync(marker)) return
  locked(r.state, () => {
    if (fs.existsSync(marker)) return
    if (jobs({ ...r, state }).some(active)) throw Error('旧版派发仍在运行，结束后再更新')
    for (const name of ['local.json', 'executor.json', 'executors.json', 'runs', 'hosts']) {
      const src = path.join(state, name)
      if (!fs.existsSync(src)) continue
      fs.cpSync(src, file(r.state, name), {
        recursive: true,
        force: false,
        filter: (f) => !fs.lstatSync(f).isSymbolicLink(),
      })
    }
    save(marker, '2.4.1\n')
  })
}

export function install(r: Repo, action: string, args: string[], initial?: Config, claudeSkill = false) {
  const host = hostArg(args, action === 'init')
  r = { ...r, host }
  if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不管理项目接入')
  const m = file(r.root, manifest),
    agents = file(r.root, 'AGENTS.md'),
    hooks = file(r.root, '.codex/hooks.json')
  const exists = fs.existsSync(m),
    remove = action === 'uninstall'
  if (!exists && action !== 'init') throw Error('未初始化，请先运行 agent-workflow init')
  if (args.some((x) => !['--git-hooks', '--full', '--codex-hooks'].includes(x))) throw Error('未知安装选项')
  const plan: Plan = exists
    ? parse(m)
    : {
        version: 1,
        assets: {},
        hooks: [],
        git: false,
        agents: false,
        createdAgents: !fs.existsSync(agents),
        createdHooks: !fs.existsSync(hooks),
      }
  if (!remove && !initial && !hasConfig(r.root)) throw Error('缺少配置，请先使用 init 选择策略')
  if (!remove) {
    migrateState(r)
    const busy = exists && outstanding(r)
    if (busy) {
      console.warn(
        '已保留当前项目文件。请先处理派发 ' +
          busy.id +
          '，再运行 agent-workflow ' +
          action +
          ' 更新项目接入。',
      )
      return 'deferred'
    }
  }
  const cfg = remove ? undefined : (initial ?? config(r))
  const matcher = cfg ? toolMatcher(cfg.preferences.confirmTools) : plan.matcher
  if (!remove && args.includes('--codex-hooks') && plan.hosts?.codex) {
    syncHost(r, 'codex', plan, true)
    delete plan.hosts.codex
  }
  plan.codex ||= args.includes('--codex-hooks') || !!plan.hooks.length
  const current = plan.codex && fs.existsSync(hooks) ? parse(hooks) : {}
  if (!current || typeof current !== 'object' || Array.isArray(current)) throw Error('hooks.json 格式错误')
  current.hooks ??= {}
  if (typeof current.hooks !== 'object' || Array.isArray(current.hooks)) throw Error('hooks 字段应为对象')
  const original = json(current)
  plan.full ||= args.includes('--full') || Object.keys(plan.assets).some((n) => n.includes('/templates/'))
  for (const event of plan.codex ? events : []) {
    const arr = current.hooks[event] ?? []
    if (!Array.isArray(arr)) throw Error('Hook 事件格式错误 ' + event)
    if (event === 'PreToolUse' && plan.hooks.includes(event)) {
      const old = arr.findIndex((v: unknown) => json(v) === json(group(event, plan.matcher)))
      if (old >= 0) arr[old] = group(event, matcher)
    }
    const pos = arr.findIndex((entry: unknown) => json(entry) === json(group(event, matcher)))
    if (remove) {
      if (plan.hooks.includes(event) && pos >= 0) {
        arr.splice(pos, 1)
        if (!arr.length) delete current.hooks[event]
      }
    } else if (
      pos < 0 &&
      !arr.some((entry: { hooks?: { command: string }[] }) => entry.hooks?.some((h) => h.command === cmd))
    ) {
      current.hooks[event] = [...arr, group(event, matcher)]
      if (!plan.hooks.includes(event)) plan.hooks.push(event)
    }
  }
  plan.matcher = matcher
  const previous = fs.existsSync(agents) ? text(agents) : ''
  if (!remove && previous.includes(begin) && !previous.includes(end))
    throw Error('请先检查 AGENTS.md 中未闭合的标记')
  if (!remove && !previous.includes(begin)) plan.createdAgents = !fs.existsSync(agents)
  if (!remove) {
    plan.git ||= args.includes('--git-hooks')
  }
  if (!remove && !hasYaml(r)) {
    const project = initial ?? readProject(r)
    if (!initial) {
      // 2.4.1 generated a project-wide 60 minute limit. Local overrides stay separate.
      if (project.defaults.timeoutMinutes === 60) project.defaults.timeoutMinutes = null
      for (const role of Object.values(project.roles)) {
        Object.assign(role, { ...roleDefaults, ...role })
      }
      if (
        project.documents.handoff === 'docs/HANDOFF.md' &&
        !fs.existsSync(file(r.root, project.documents.handoff))
      )
        project.documents.handoff = 'auto'
    }
    if (!fs.existsSync(localYaml(r)) && fs.existsSync(path.join(r.state, 'local.json')))
      saveLocal(r, readLocal(r))
    saveProject(r.root, project)
  } else if (!remove && !fs.existsSync(localYaml(r)) && fs.existsSync(path.join(r.state, 'local.json'))) {
    saveLocal(r, readLocal(r))
  }
  if (!remove) upgradePlatformKeys(r)
  const entries = assets
  for (const name of Object.keys(entries)) file(r.root, name)
  for (const [name, src] of Object.entries(entries)) {
    if (!remove && !plan.full && !['config.schema.json', 'WORKFLOW.md'].includes(src)) continue
    if (cfg && src.startsWith('roles/') && !Object.hasOwn(cfg.roles, path.basename(src, '.md'))) continue
    const dst = file(r.root, name)
    if (fs.existsSync(dst)) {
      const normalized = text(dst).replace(/\r\n/g, '\n')
      if (hash(normalized) !== plan.assets[name]) {
        console.warn('保留现有文件 ' + name)
        continue
      }
      if (remove) {
        fs.unlinkSync(dst)
        continue
      }
    } else if (remove) continue
    const content =
      src === 'config.schema.json' ? jsonSchema() : text(path.join(templates, src)).replace(/\r\n/g, '\n')
    if (!fs.existsSync(dst) || hash(content) !== plan.assets[name]) save(dst, content)
    plan.assets[name] = hash(content)
  }
  const exact = plan.agents
    ? [
        block,
        v244Block,
        v243Block,
        previousFormat.replace(
          rule,
          '主会话默认统筹和复验。非小型开发先写任务书并实际派发，主动决定分工，禁止因耦合、自己更快或方便而接管实现、化整为零直做、绕过 Hook 或事后补派。不把调度交给用户选择。 按文件归属拆分，高耦合归同一执行者，共享接口指定唯一负责人。独立任务能并行就同时派发。写入独占工作树，有依赖先复验上游。单项用 agent-workflow run build .agent-workflow/tasks/feature.md --host <当前平台> --wait。保留原命令，每 20 分钟查看运行检查。 问答、单处文案或局部样式等小改直接处理，用户明确指令优先。禁止擅改用户原话。核对真实差异和测试证据，复验通过后执行 agent-workflow done <任务编号> 再汇报。证据不足补验或退回。',
        ),
        oldDispatchBlock,
        oldBlock,
        previousBlock,
        priorBlock,
        oldBlock.replace('status --active --json。', 'status。'),
        oldDispatchBlock.replace('status --active --json。', 'status。'),
        block.replace('status --active --json。', 'status。'),
      ]
        .flatMap((s) => [s, s.replace(/\n/g, '\r\n')])
        .find((s) => previous.includes(s))
    : undefined
  if (remove) {
    if (exact) {
      const pos = previous.indexOf(exact)
      const rest = previous.slice(0, pos).replace(/\r?\n\r?\n$/, '') + previous.slice(pos + exact.length)
      if (!rest.trim() && plan.createdAgents) fs.unlinkSync(agents)
      else if (rest !== previous && !rest.includes(begin)) save(agents, rest)
    }
  } else if (exact && exact.replace(/\r\n/g, '\n') !== block) {
    save(agents, previous.replace(exact, exact.includes('\r\n') ? block.replace(/\n/g, '\r\n') : block))
  } else if (!previous.includes(begin)) {
    save(agents, previous + (previous ? '\n\n' : '') + block + (previous ? '' : '\n'))
    plan.agents = true
  }
  if (json(current) !== original) {
    if (
      remove &&
      plan.createdHooks &&
      !Object.keys(current.hooks).length &&
      Object.keys(current).length === 1
    )
      fs.unlinkSync(hooks)
    else save(hooks, json(current))
  }
  for (const target of ['codex', 'claude'] as const) {
    if (
      plan.assets[skillBase(target) + 'SKILL.md'] ||
      (!remove &&
        (skillBase(target) === skillBase(host ?? (claudeSkill ? 'claude' : undefined)) ||
          (target === 'claude' && claudeSkill)))
    )
      syncSkill(r, plan, target, remove)
  }
  if (plan.git) {
    if (
      remove &&
      git(r.root, 'worktree', 'list', '--porcelain', '-z')
        .split('\0')
        .some((entry) => {
          if (!entry.startsWith('worktree ')) return false
          const dir = entry.slice(9)
          return path.relative(r.root, dir) !== '' && hasConfig(dir)
        })
    )
      console.warn('其他 worktree 仍配置了工作流，保留共享 Git 钩子')
    else gitHooks(r, remove)
  }
  for (const h of hosts) {
    if (!remove && host !== h && !plan.hosts?.[h]) continue
    if (!remove && h === 'codex' && plan.codex) continue
    try {
      syncHost(r, h, plan, remove)
    } catch (e) {
      console.warn('已保留 ' + h + ' 现有配置。' + (e as Error).message)
    }
  }
  if (remove) {
    fs.unlinkSync(m)
    console.log('已卸载。自定义文件、任务报告和实际文档保留。')
  } else {
    save(m, json(plan))
    if (!exists && action === 'init') introduce(r, config(r))
    if (host) console.log('主会话接入', host, hostStatus(r, host).state, '。宿主可能要求信任或重开会话。')
    console.log(
      '项目接入已完成。',
      plan.codex ? '可在 /hooks 中查看 Codex 钩子。' : '可通过 AGENTS.md 与命令行使用。',
    )
  }
}
export function ensureHost(r: Repo, host: Parameters<typeof syncHost>[1]) {
  if (process.env.AGENT_WORKFLOW_WORKER) throw Error('执行者不管理项目接入')
  const m = file(r.root, manifest)
  if (!fs.existsSync(m)) throw Error('请先运行 agent-workflow init')
  const status = hostStatus(r, host)
  if (
    status.state !== 'missing' &&
    (status.state !== 'installed' || fs.existsSync(file(r.root, skillBase(host) + 'SKILL.md')))
  )
    return status
  return locked(r.state, () => {
    const busy = outstanding(r)
    if (busy)
      return {
        ...hostStatus(r, host),
        state: 'deferred',
        job: busy.id,
        message: '先接手并核验现有任务，保持工作树快照。可直接遵循本次返回的指引，收尾后再执行接入。',
      }
    const plan: Plan = parse(m)
    const before = json(plan)
    if (status.state === 'missing') syncHost(r, host, plan)
    syncSkill(r, plan, host)
    if (before !== json(plan)) save(m, json(plan))
    return hostStatus(r, host)
  })
}
export function check(r: Repo, c: Config, stage: Stage, input = '') {
  if (!stages.includes(stage)) throw Error('未知检查阶段')
  if (stage === 'pre-commit') {
    const names = git(
      r.root,
      '-c',
      'core.quotepath=false',
      'diff',
      '--cached',
      '--diff-filter=AM',
      '--name-only',
      '-z',
    ).split('\0')
    for (const f of names.filter(
      (n) => n === 'AGENTS.md' || n === meta + '/WORKFLOW.md' || /^docs\/ai-notes\/.+\.md$/.test(n),
    )) {
      const content = git(r.root, 'show', ':' + f)
      if (Buffer.byteLength(content) > c.documents.noteBudgetKiB * 1024) throw Error(f + ' 超出文档容量')
      const added = git(r.root, 'diff', '--cached', '-U0', '--', f)
      if (/^\+\s*(?:#+\s*|[-*]\s*)?20\d\d[-/.]\d{1,2}[-/.]\d{1,2}/m.test(added))
        throw Error(f + ' 请直接修改现行规则，避免按日期追加')
    }
  }
  if (stage === 'pre-push' && c.preferences.excludeDelivery.length) {
    input = input.trim()
    const ranges = input
      ? input.split(/\r?\n/).map((line) => {
          const [, local, , remote] = line.split(/\s+/)
          if (!/^[0-9a-f]{40,64}$/.test(local) || !/^[0-9a-f]{40,64}$/.test(remote))
            throw Error('无法读取推送范围')
          return /^0+$/.test(local) ? '' : /^0+$/.test(remote) ? local : remote + '..' + local
        })
      : ['HEAD']
    for (const range of ranges.filter(Boolean)) {
      const bad = git(
        r.root,
        '--literal-pathspecs',
        'log',
        '--format=%h',
        '--full-history',
        '-1',
        range,
        '--',
        ...c.preferences.excludeDelivery,
      )
      if (bad) throw Error('待交付提交含禁止路径，请检查 ' + bad)
    }
  }
  for (const [exe, ...args] of c.checks[stage] || []) {
    const result = spawnSync(exe, args, { windowsHide: true, cwd: r.root, stdio: 'inherit', shell: false })
    if (result.status !== 0) throw Error(stage + ' 检查未通过：' + exe + ' ' + (result.error?.message || ''))
  }
}
export function worktree(r: Repo, branch: string, dst: string, base = 'HEAD', checkUpstream = false) {
  if (!branch || !dst || [branch, dst, base].some((a) => a.startsWith('-')))
    throw Error('worktree <新分支> <目标路径> [起点]')
  git(r.root, 'check-ref-format', '--branch', branch)
  const head = git(r.root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}')
  if (checkUpstream) {
    const local = git(r.root, 'rev-parse', '--symbolic-full-name', base)
    if (local.startsWith('refs/heads/')) {
      const up = git(r.root, 'for-each-ref', '--format=%(upstream)', local).split('\n')[0]
      if (up && Number(git(r.root, 'rev-list', '--count', head + '..' + up)))
        throw Error('起点落后于 ' + up + '，请核对后重新选择起点')
    }
  }
  const target = path.resolve(dst)
  if (fs.existsSync(target)) throw Error('目标目录已存在')
  git(r.root, 'worktree', 'add', '-b', branch, target, head)
  console.log(target, head)
  if (!hasConfig(target)) console.warn('该提交中没有工作流配置，请在新 worktree 中单独 init。')
}
