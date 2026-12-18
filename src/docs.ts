import { latest, handoffHint } from './handoff.js'
import { checkTask } from './policy.js'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { file, asset, git, hash, json, meta, parse, save, text, type Repo, type Config } from './core.js'

type Kind = 'guide' | 'handoff'
const template = (r: Repo, k: Kind) => text(asset(r.root, 'templates/' + k.toUpperCase() + '.md'))
function body(r: Repo, target: string) {
  const f = file(r.root, target)
  if (!fs.existsSync(f)) return ''
  if (!fs.statSync(f).isFile() || fs.statSync(f).size > 2_000_000)
    throw Error('文档必须为不超过 2 MB 的普通文件')
  return text(f)
}
function sections(s: string) {
  const map = new Map<string, string>()
  let key = '',
    fence = ''
  for (const line of s.split(/\r?\n/)) {
    const delim = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1]
    if (delim) {
      if (!fence) fence = delim
      else if (delim.startsWith(fence)) fence = ''
      continue
    }
    if (!fence && line.startsWith('## ')) {
      key = line.slice(3).trim()
      map.set(key, '')
    } else if (key) map.set(key, map.get(key) + line + '\n')
  }
  return map
}
export function validate(r: Repo, kind: Kind, target: string) {
  if (!['handoff', 'guide'].includes(kind)) throw Error('文档类型应为 handoff 或 guide')
  const required = sections(template(r, kind)),
    actual = sections(body(r, target))
  if (!required.size) throw Error('模板缺少二级标题')
  return [...required]
    .filter(([name, s]) => {
      const v = actual.get(name)?.trim()
      return !v || v === s.trim() || /^(?:<[^>\n]+>|TODO|TBD|待补充|\.{3})$/i.test(v)
    })
    .map(([name]) => name)
}
export function handoffPrompt(r: Repo, target: string) {
  const sectionsMap = sections(body(r, target))
  return sectionsMap.get('新会话提示词')?.trim() ?? ''
}
export function notes(r: Repo, c: Config, topic?: string) {
  const idx = body(r, 'docs/AI-NOTES.md')
  const changed =
    topic === '--changed'
      ? git(
          r.root,
          '-c',
          'core.quotePath=false',
          'status',
          '--porcelain',
          '-z',
          '--untracked-files=all',
          '--no-renames',
        )
          .split('\0')
          .filter(Boolean)
          .map((x) => x.replace(/^\s*\S{1,2} /, ''))
      : null
  if (changed) topic = undefined
  const rows = idx.split(/^### /m).slice(1)
  let matched = false
  for (const row of rows) {
    const [heading, ...lines] = row.split(/\r?\n/)
    if (topic && heading.split(/\s+/)[0] !== topic) continue

    const fields = (label: string) =>
      lines
        .filter((l) => l.startsWith('- ' + label + '：'))
        .flatMap((l) => [...l.matchAll(/\x60([^\x60]+)\x60/g)].map((m) => m[1]))
    const [note] = fields('笔记'),
      sources = fields('代码'),
      tests = fields('测试')
    if (
      changed &&
      !changed.some((name) =>
        [...sources, ...tests, note].some(
          (p) => p && (name === p || name.startsWith(p.replace(/\/$/, '') + '/')),
        ),
      )
    )
      continue
    matched = true
    if (!note || !sources.length) throw Error(heading + ' 缺少笔记或代码路径')
    for (const item of [note, ...sources, ...tests])
      if (!fs.existsSync(file(r.root, item))) throw Error('找不到索引路径 ' + item)
    const data = body(r, note)
    if (Buffer.byteLength(data) > c.documents.noteBudgetKiB * 1024)
      throw Error(note + ' 超过笔记容量，请整理')
    const last = git(r.root, 'log', '-1', '--format=%H', '--', note)
    const stale =
      !last ||
      git(r.root, 'log', '-1', '--format=%H', last + '..HEAD', '--', ...sources) ||
      git(r.root, 'status', '--porcelain', '--', ...sources)
    console.log('### ' + row.trim(), stale ? '\n可能过期，请先核对源码。' : '')
    if (topic || changed) console.log(data)
  }
  if (!matched) {
    if (topic) throw Error('找不到模块 ' + topic)
    console.log(changed ? '没有匹配本次改动的模块。' : '请在 docs/AI-NOTES.md 登记模块。')
  }
}
type Pending = { dated?: boolean; kind: Kind; target: string; prior: string; turn?: string; attempts: number }
type Input = {
  hook_event_name: string
  session_id?: string
  turn_id?: string
  prompt?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  stop_hook_active?: boolean
  agent_id?: string
}
export function hook(r: Repo, c: Config, i: Input) {
  const event = i.hook_event_name
  const context = (additionalContext: string) => ({
    hookSpecificOutput: { hookEventName: event, additionalContext },
  })
  const session = hash(r.root + '\0' + (i.session_id || ''))
  const ticket = path.join(r.state, 'confirm', session + '.json')
  if (event === 'UserPromptSubmit' && i.session_id && !i.agent_id) {
    const code = i.prompt?.trim().match(/^@workflow approve ([0-9a-f]{12})$/)?.[1]
    if (code && fs.existsSync(ticket)) {
      const t = parse(ticket)
      if (t.hash.slice(0, 12) === code && t.expires > Date.now()) {
        save(ticket, json({ ...t, approved: true }))
        return context('用户已确认。仅重试刚才被拦截的同一操作一次。')
      }
    }
    fs.rmSync(ticket, { force: true })
  }
  if (event === 'PreToolUse') {
    const t = i.tool_input || {}
    const deny = (permissionDecisionReason: string) => ({
      hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason },
    })
    if (/^(Agent|spawn_agent)$/.test(i.tool_name || '')) {
      if (process.env.AGENT_WORKFLOW_WORKER) return deny('执行者不能递归派发')
      if (
        c.preferences.nativeModel &&
        t.model &&
        t.model !== c.preferences.nativeModel &&
        c.guards.requireModel
      )
        return deny('请使用配置的内置子代理模型或改用外部派发')
      if (c.guards.requireModel && !t.model) return deny('请显式指定允许的模型，无法指定时请改用工作流派发。')
      try {
        const message = String(t.message ?? t.prompt ?? '')
        if (!/^(?:只读|read-only)[:：\s]/i.test(message)) {
          checkTask(r, c, message)
        }
      } catch (e) {
        return deny((e as Error).message)
      }
    }
    if (
      /^(send_input|SendMessage)$/.test(i.tool_name || '') &&
      c.guards.subagentContextTokens != null &&
      typeof t.context_tokens === 'number' &&
      t.context_tokens >= c.guards.subagentContextTokens &&
      !/续用[：:]\s*\S/.test(String(t.message ?? ''))
    )
      return deny('上下文达到上限，请另开子任务，或写明续用理由。')
    if (c.preferences.confirmTools.includes(i.tool_name || '')) {
      if (!i.session_id || i.agent_id || process.env.AGENT_WORKFLOW_WORKER)
        return deny('该操作需要主会话确认')
      const key = hash(json([i.tool_name, t]))
      const old = fs.existsSync(ticket) ? parse(ticket) : null
      if (old?.approved && old.hash === key && old.expires > Date.now()) {
        fs.unlinkSync(ticket)
        return {}
      }
      save(ticket, json({ hash: key, expires: Date.now() + 300000, approved: false }))
      return deny(
        '请先向用户展示具体操作与影响。确认请用户单独发送 @workflow approve ' +
          key.slice(0, 12) +
          ' （五分钟内，仅本次参数有效）',
      )
    }
    return {}
  }
  if (event === 'SubagentStart')
    return context('遵守任务书范围，不递归派发或归档，不推送。完成后报告变更、验证结果和未验证项。')
  if (
    event === 'PreCompact' &&
    c.preferences.handoffReminder &&
    !i.agent_id &&
    !process.env.AGENT_WORKFLOW_WORKER
  ) {
    save(path.join(r.state, 'handoff', hash(r.root)), String(Date.now()))
    return { systemMessage: '即将压缩上下文。恢复后请核对后台状态并整理交接。' }
  }
  if (event === 'SessionStart') {
    if (process.env.AGENT_WORKFLOW_WORKER) return context('只执行收到的任务书，不接手其他任务。')
    return context(
      '主会话偏好 ' +
        (c.preferences.coordinator || '沿用宿主') +
        '，内置子代理偏好 ' +
        (c.preferences.nativeModel || '沿用宿主') +
        '。' +
        '询问分工时查 agent-workflow config show --json，查询模型时按需加 --models。按项目 AGENTS.md 协作，接手时核对当前分支、agent-workflow status --active --json。' +
        handoffHint(r, c) +
        '以本轮用户要求为准。',
    )
  }
  if (!i.session_id || i.agent_id || process.env.AGENT_WORKFLOW_WORKER) return {}
  const state = path.join(r.state, 'docs', hash(r.root + '\0' + i.session_id) + '.json')
  if (event === 'UserPromptSubmit') {
    const prompt = (i.prompt || '').trim()
    const reminder = path.join(r.state, 'handoff', hash(r.root))
    const remind = () =>
      c.preferences.handoffReminder && fs.existsSync(reminder)
        ? context(
            '已有交接提醒。先核对 status 和最近改动，再提醒用户用“写交接文档”完成交接，不要擅自写文件。',
          )
        : {}
    const old: Pending | undefined = fs.existsSync(state) ? parse(state) : undefined
    if (
      old &&
      old.attempts > 0 &&
      (prompt.startsWith('[agent-workflow]') || (i.turn_id && old.turn === i.turn_id))
    )
      return {}
    fs.rmSync(state, { force: true })
    if (
      /先不写|不要写|不用写|别写|不落盘|只回复|只看|怎么写|如何写|自定义格式|按我的格式|仅在聊天|别改|不要改(?:动)?(?:文档|文件)|不修改文件|不写入/.test(
        prompt,
      ) ||
      /只读/.test(prompt.replace(/只读代码/g, '')) ||
      /^(?:不要|不用|别|先不)(?:改|修改)(?!代码)/.test(prompt)
    )
      return {}
    const explicit = prompt.match(/^@workflow\s+(guide|handoff)(?:\s+([^\n]+))?$/i)
    if (
      !explicit &&
      !/^(?:请|帮我)?交接(?:一下|吧)?[。！]?$/.test(prompt) &&
      !/(写|整理|生成|补充|更新|创建|输出|做|留|准备|给).{0,32}(交接|说明文档|使用说明|操作指南)|(交接文档|说明文档).{0,8}(写|整理|更新|生成)/s.test(
        prompt,
      )
    )
      return remind()
    const kind: Kind = explicit
      ? (explicit[1].toLowerCase() as Kind)
      : /交接/.test(prompt)
        ? 'handoff'
        : 'guide'
    const destination = prompt.match(
      /(?:保存到|存到|放到|放在|写到|写入|输出到|另存为|目标文件[：:]?|更新|补充|创建)\s*[`"'“]?([\w./\-\u4e00-\u9fff]+\.md)\b/i,
    )?.[1]
    const names = prompt.match(/[\w./\-\u4e00-\u9fff]+\.md\b/gi) ?? []
    if (!explicit && !destination && names.length > 1)
      return context('有多个文档路径，请先确定输出位置，勿覆盖参考文件。')
    const target = (
      explicit?.[2] ||
      destination ||
      (!/参考|参照|根据|阅读|按照/.test(prompt) && names.length === 1 ? names[0] : c.documents[kind])
    ).trim()
    if (kind === 'handoff' && target === 'auto') {
      const last = latest(r, c)
      save(
        state,
        json({ kind, target: last, prior: hash(body(r, last)), dated: true, turn: i.turn_id, attempts: 0 }),
      )
      return context(
        '由主会话选择极短题名，执行 agent-workflow handoff "题名" 新建 HANDOFF 文档，按各节补全事实和提示词，再运行 agent-workflow validate handoff，把提示词原样附在回复中。\n' +
          template(r, kind),
      )
    }
    if (!target.endsWith('.md')) return {}
    const tpl = template(r, kind)
    save(state, json({ kind, target, prior: hash(body(r, target)), turn: i.turn_id, attempts: 0 }))
    return context(
      '本轮请更新 ' +
        target +
        '，保留无关内容。按下列二级标题逐节填入真实内容，不留模板占位符。用户明确指定其他格式时优先遵从用户。\n' +
        tpl,
    )
  }
  if (event !== 'Stop' || !fs.existsSync(state)) return {}
  const p: Pending = parse(state)
  if (i.turn_id && p.turn && p.turn !== i.turn_id && !i.stop_hook_active) return {}
  const target = p.dated ? latest(r, c) : p.target
  const missing = validate(r, p.kind, target)
  const unchanged = p.dated ? target === p.target : hash(body(r, target)) === p.prior
  if (!unchanged && !missing.length) {
    if (p.kind === 'handoff') fs.rmSync(path.join(r.state, 'handoff', hash(r.root)), { force: true })
    fs.rmSync(state, { force: true })
    return {}
  }
  const reason =
    '[agent-workflow] ' +
    target +
    (unchanged ? ' 尚未更新。' : ' ') +
    (missing.length ? '请补齐：' + missing.join('、') : '请提供本轮真实进度。')
  if (i.stop_hook_active || p.attempts >= 1) {
    fs.rmSync(state, { force: true })
    return { systemMessage: reason + ' 请手动核对。' }
  }
  save(state, json({ ...p, attempts: 1 }))
  return { decision: 'block', reason }
}
