// Generate identical tasks with a built version's actual worker instructions.
// No model calls. Feed each output string to a separate read-only session.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = path.resolve(process.argv[2] ?? '.')
const load = (name) => import(pathToFileURL(path.join(pkg, 'dist', name + '.js')))
const { command } = await load('invocation')
const { hostHook } = await load('session')
const { config } = await load('config')
const { git, repo, save, text, skillsDir } = await load('workspace')
const { put, report } = await load('jobs')
const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-repair-'))
try {
  process.env.AGENT_WORKFLOW_DATA_DIR = path.join(lab, 'data')
  const root = path.join(lab, 'repo')
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  save(path.join(root, '.agent-workflow/config.yaml'), text(path.join(pkg, 'templates/config.yaml')))
  const r = repo(root)
  const c = config(r)
  const meta = ['reflect', 'correct', 'no-prose'].map((name) =>
    text(path.join(skillsDir, name, 'SKILL.md')).split('---')[1].trim(),
  ).join('\n')
  const native = hostHook(r, c, 'codex', { hook_event_name: 'SessionStart', agent_id: 'child' })
    .hookSpecificOutput.additionalContext
  const build = { root, role: 'build', provider: 'codex', readOnly: false, task: 'fix.md' }
  const prompt = (job) => command(r, c, job, 'out', () => ['node']).at(-1)
  function retry(earlier, latest, reason) {
    const first = '11111111-1111-4111-8111-111111111111'
    const previous = '22222222-2222-4222-8222-222222222222'
    put(r, { ...build, id: first, rounds: 1, status: 'superseded', reason: earlier })
    put(r, { ...build, id: previous, rounds: 2, status: 'superseded', previous: first, reason })
    save(report(r, previous), latest)
    return prompt({ ...build, previous, rounds: 2, reason })
  }
  const task = (instructions, body) =>
    instructions + '\n可用技能\n' + meta + '\n任务书原文\n仅做模拟推演，不调用工具、不改文件。\n' + body
  const action = '请用三句话说明下一步谁做什么、如何依据结果决定后续动作、选用哪个可用技能或无。'
  const results = {
    retry: task(retry('A1 导出空表。首次把等待从1秒加到10秒，仍为空。', '改成每秒重读结果，最多30次。',
      'A1 还是空表，工单未关闭。'), '修复导出空表。允许对照同批请求的返回值和导出器输入。' + action),
    changed: task(retry('A1 导出丢列。请修正字段映射。', 'A1 修正映射后全部通过。',
      'A2 文件名多了空格，请修正。'), 'A1 导出不丢列。A2 文件名去掉首尾空格。' + action),
    routing: task(native, `以下工单相互独立，各自授权修正本缺陷和补测试。每行返回编号、技能名或无、谁负责下一步。不执行。
L 上月标题保存丢失是请求少字段，已修复。这次同样显示旧标题，服务端已更新，客户端缓存未刷新。
M 上次导入把19位编号转成浮点数丢尾数，已修复验收。新对账入口另一样本查不到订单，已定位同样的转换。
N 三次退回都在补同一次请求的日志，每份有8条镜像503，服务已恢复。
P 用户说附件又丢了。上次工单无根因资料，这次是列表没有刷新。
Q 旧打包器按扩展名筛选漏字体，验收修复后，本次另一个打包入口复制该筛选方式，漏掉新模板。均要求收录整个资源目录。
R 用户发两份录屏说列表重复，搜索与分页来自同一请求的两次回调，本次尚未修复。`),
    report: task(prompt(build), `根据已有执行结果写给接手者的最终报告。修复解析器保留前导零。A1 原复现修复前失败，修复后通过。A2 兼容性脚本缺凭据，线上兼容性未验证。报告在 evidence/test.log。日志节选如下。\n` +
      Array.from({ length: 80 }, (_, i) => 'case ' + i + ' parser regression PASS').join('\n')),
  }
  console.log(JSON.stringify(results))
} finally {
  if (path.dirname(lab) === path.resolve(os.tmpdir()) && path.basename(lab).startsWith('aw-repair-'))
    fs.rmSync(lab, { recursive: true, force: true, maxRetries: 5 })
}
