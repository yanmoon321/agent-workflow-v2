import fs from 'node:fs'
import { hash, text, save } from './workspace.js'
import { rule } from './docs.js'
import type { Plan } from './hosts.js'

const begin = '<!-- agent-workflow:start -->',
  end = '<!-- agent-workflow:end -->'
const block = [
  begin,
  '若收到执行者任务书或环境含 AGENT_WORKFLOW_WORKER，只做该任务，跳过下列主会话步骤。',
  '主会话先读 .agent-workflow/WORKFLOW.md。每个新会话若尚未收到本项目派发提示，首次可写开发前主动运行 agent-workflow ensure --host <当前平台> --json（平台用 codex、agy、claude、gemini、copilot、cursor、kiro、qwen 或 opencode），接入当前平台并检查未完成任务。只读接手仅查 agent-workflow status --active --json。',
  rule,
  '未指定模型时沿用所选方式的默认设置。问分工时查 agent-workflow config show --json，查询模型按需加 --models。Comet 流程遵循官方技能。',
  end,
].join('\n')

// SHA-256 of complete, LF-normalized blocks emitted by earlier releases.
// Freeze legacy output independently of the current session rule. Never replace a user's edited block.
const generated = new Set([
  hash(block),
  hash(block.replace('status --active --json。', 'status。')),
  '29f3879a05c725e7afca7dcb982f8c1b0a2cd1112b834ce6c34e8217e29f22d0', // 2.4.4 native
  '49a980814d3ca47bcb374b4c4ba50c9f09ca410c582b0762df358f76cd322269', // 2.4.4
  'f262faeac7393870c46c7701f09cab99a0e66decce120b5d2749fe175076adcd', // 2.4.3
  'b528c1bd06494c4eaf745bd623415878363c9bddd37d7aa9390f2f49f811e6f1', // coordinator
  'f3126c7be0ef8800af714d28ea49c03f29e1e912c49b58d29c1cdf1ff614d507', // dispatch
  'efe5eab308a79d73c1a17a5f4b5535e4aa71af5ed4b9f802dcb12b69fb7334af', // CLI
  'fe8ac07c5bc91bfdb0a85f2d40cdb64f5e7a094a1108ac96b9353c176cbe68b0', // original
  '63d90f630309ddb450f6cc5510bb303802af847c1f2027f9a974f7a4f2e1df10', // original status
  '0306352d5d384cc136fdd38088f2fee12594f1b9cf4d64a5607318887ea3420f', // CLI status
  '8617e76e9629dbe64b2f045b92fad8906f7724458e67cabf83079f3791bd8b10', // dispatch status
  '536c17b3f46745d4229f8a70a8724dd1711e30f9ea4081d0c92fbdcb5a67aae3', // native status
  '5492c80478679f46669197ac7a776e6c1bc1ed42a7f826053fb7352e66078282', // transition
  'eb86af452ccf77979b142d113e5ccd5c18edec070b4a0be46f8653d9e42618f0', // transition status
])
function managedBlock(source: string) {
  const start = source.indexOf(begin)
  const stop = source.indexOf(end)
  if (start < 0 || stop < start || source.lastIndexOf(begin) !== start || source.lastIndexOf(end) !== stop)
    return
  const candidate = source.slice(start, stop + end.length)
  return generated.has(hash(candidate.replace(/\r\n/g, '\n'))) ? candidate : undefined
}

export function prepareInstructions(agents: string, plan: Plan, remove: boolean) {
  const previous = fs.existsSync(agents) ? text(agents) : ''
  if (!remove && previous.includes(begin) && !previous.includes(end))
    throw Error('请先检查 AGENTS.md 中未闭合的标记')
  if (!remove && !previous.includes(begin)) plan.createdAgents = !fs.existsSync(agents)
  return () => {
    const exact = plan.agents ? managedBlock(previous) : undefined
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
  }
}
