import { projectTemplate } from './comet.js'
import { detected } from './providers.js'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  type Repo,
  type Stage,
  type Config,
  config,
  stages,
  file,
  git,
  text,
  parse,
  hash,
  save,
  json,
  meta,
  templates,
} from './core.js'

const events = ['PreCompact', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'PreToolUse', 'SessionStart']
const cmd = 'agent-workflow hook'
const oldMatcher = '^(Agent|spawn_agent|send_input|SendMessage)$'
const toolMatcher = (tools: string[]) =>
  '^(' + [...new Set(['Agent', 'spawn_agent', 'send_input', 'SendMessage', ...tools])].join('|') + ')$'
const group = (key: string, matcher = oldMatcher) => ({
  ...(key === 'PreToolUse' ? { matcher } : {}),
  hooks: [{ type: 'command', command: cmd, timeout: 15 }],
})
const begin = '<!-- agent-workflow:start -->',
  end = '<!-- agent-workflow:end -->'
const block =
  begin +
  '\n阅读 .agent-workflow/WORKFLOW.md。接手任务先运行 agent-workflow status --active --json。用户询问或调整角色、模型时主动运行 agent-workflow config show --json。\n' +
  end
const priorBlock = block.replace('status --active --json。', 'status。')
const manifest = meta + '/install.json'
type Plan = {
  version: number
  assets: Record<string, string>
  hooks: string[]
  git: boolean
  comet: boolean
  agents: boolean
  createdAgents: boolean
  createdHooks: boolean
  full?: boolean
  codex?: boolean
  matcher?: string
}
const assets: Record<string, string> = {
  [meta + '/config.json']: 'config.json',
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
function gitHooks(r: Repo, remove: boolean) {
  for (const stage of stages) {
    const dst = git(r.root, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks/' + stage)
    const dir = path.join(r.shared, 'hooks')
    if (path.relative(dir, dst) !== stage || fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      console.warn('已配置独立 hooks 目录，跳过 ' + stage)
      continue
    }
    const content =
      '#!/bin/sh\n# managed by agent-workflow\nif [ -f .agent-workflow/config.json ]; then\n  agent-workflow check ' +
      stage +
      '\nfi\n'
    const existing = fs.lstatSync(dst, { throwIfNoEntry: false })
    if (existing) {
      if (existing.isFile() && text(dst) === content) {
        if (remove) fs.unlinkSync(dst)
      } else console.warn('保留现有钩子 ' + stage)
    } else if (!remove) save(dst, content, 0o755)
  }
}
export function install(r: Repo, action: string, args: string[], initial?: Config) {
  const m = file(r.root, manifest),
    agents = file(r.root, 'AGENTS.md'),
    hooks = file(r.root, '.codex/hooks.json')
  const exists = fs.existsSync(m),
    remove = action === 'uninstall'
  if (!exists && action !== 'init') throw Error('未初始化，请先运行 agent-workflow init')
  if (args.some((x) => !['--git-hooks', '--comet', '--full', '--codex-hooks'].includes(x)))
    throw Error('未知安装选项')
  const plan: Plan = exists
    ? parse(m)
    : {
        version: 1,
        assets: {},
        hooks: [],
        git: false,
        comet: false,
        agents: false,
        createdAgents: !fs.existsSync(agents),
        createdHooks: !fs.existsSync(hooks),
      }
  if (!remove && !initial && !fs.existsSync(file(r.root, meta + '/config.json')))
    throw Error('缺少配置，请先使用 init 选择策略')
  const cfg = remove ? undefined : (initial ?? config(r.root))
  const matcher = cfg ? toolMatcher(cfg.preferences.confirmTools) : plan.matcher
  const current = fs.existsSync(hooks) ? parse(hooks) : {}
  if (!current || typeof current !== 'object' || Array.isArray(current)) throw Error('hooks.json 格式错误')
  current.hooks ??= {}
  if (typeof current.hooks !== 'object' || Array.isArray(current.hooks)) throw Error('hooks 字段应为对象')
  const original = json(current)
  plan.codex ||=
    args.includes('--codex-hooks') ||
    !!plan.hooks.length ||
    fs.existsSync(hooks) ||
    detected(r.state).includes('gpt')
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
    plan.comet ||= args.includes('--comet')
    plan.git ||= args.includes('--git-hooks')
  }
  const entries = { ...assets, ...(plan.comet ? { '.comet/config.yaml': 'comet.yaml' } : {}) }
  for (const name of Object.keys(entries)) file(r.root, name)
  for (const [name, src] of Object.entries(entries)) {
    if (!remove && !plan.full && !['config.json', 'WORKFLOW.md', 'comet.yaml'].includes(src)) continue
    if (cfg && src.startsWith('roles/') && !Object.hasOwn(cfg.roles, path.basename(src, '.md'))) continue
    const dst = file(r.root, name)
    if (fs.existsSync(dst)) {
      if (!remove && (name === meta + '/config.json' || src === 'comet.yaml')) continue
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
      name === meta + '/config.json' && initial
        ? json(initial) + '\n'
        : src === 'comet.yaml'
          ? projectTemplate()
          : text(path.join(templates, src)).replace(/\r\n/g, '\n')
    if (!fs.existsSync(dst) || hash(content) !== plan.assets[name]) save(dst, content)
    if (name !== meta + '/config.json') plan.assets[name] = hash(content)
  }
  const exact = plan.agents
    ? [block, priorBlock].flatMap((s) => [s, s.replace(/\n/g, '\r\n')]).find((s) => previous.includes(s))
    : undefined
  if (remove) {
    if (exact) {
      const pos = previous.indexOf(exact)
      const rest = previous.slice(0, pos).replace(/\r?\n\r?\n$/, '') + previous.slice(pos + exact.length)
      if (!rest.trim() && plan.createdAgents) fs.unlinkSync(agents)
      else if (rest !== previous && !rest.includes(begin)) save(agents, rest)
    }
  } else if (exact && exact.replace(/\r\n/g, '\n') === priorBlock) {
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
  if (!remove && cfg && !initial && args.includes('--comet') && !cfg.preferences.comet) {
    const team = parse(file(r.root, meta + '/config.json'))
    team.preferences.comet = true
    save(file(r.root, meta + '/config.json'), json(team))
  }
  if (plan.git) {
    if (
      remove &&
      git(r.root, 'worktree', 'list', '--porcelain', '-z')
        .split('\0')
        .some((entry) => {
          if (!entry.startsWith('worktree ')) return false
          const dir = entry.slice(9)
          return path.relative(r.root, dir) !== '' && fs.existsSync(path.join(dir, meta, 'config.json'))
        })
    )
      console.warn('其他 worktree 仍配置了工作流，保留共享 Git 钩子')
    else gitHooks(r, remove)
  }
  if (remove) {
    fs.unlinkSync(m)
    console.log('已卸载。自定义文件、任务报告和实际文档保留。')
  } else {
    save(m, json(plan))
    console.log(
      '已配置项目。请检查 git diff 和新增文件。',
      plan.codex ? 'Codex 钩子请在 /hooks 中核对。' : '可通过 AGENTS.md 与命令行使用。',
    )
  }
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
  if (!fs.existsSync(path.join(target, meta, 'config.json')))
    console.warn('该提交中没有工作流配置，请在新 worktree 中单独 init。')
}
