// Offline CLI peers for integration tests. Only installed into temporary PATH directories.
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
const id = path.basename(process.argv[1], '.mjs')
const args = process.argv.slice(2)
const emit = (value) => console.log(JSON.stringify(value))
const input = () => fs.readFileSync(0, 'utf8')
if (process.env.AW_TRACE) fs.appendFileSync(process.env.AW_TRACE, JSON.stringify([id, ...args]) + '\n')
if (args[0] === '--version') {
  console.log(id + ' fixture')
} else if (args.includes('--acp') || args[0] === 'acp' || args[0] === 'app-server') {
  if (process.env.AW_NO_ACP && args[0] !== 'app-server') process.exit(2)
  for await (const line of createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line)
    const reply = (result) => emit({ jsonrpc: '2.0', id: msg.id, result })
    if (msg.method === 'initialize')
      reply({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } })
    else if (msg.method === 'initialized') continue
    else if (msg.method === 'config/read') {
      if (
        !path.isAbsolute(msg.params.cwd) ||
        fs.realpathSync(msg.params.cwd) !== fs.realpathSync(process.cwd())
      )
        process.exit(1)
      reply({ config: { model: 'model-two', model_reasoning_effort: 'high', secret: 'DO_NOT_PRINT' } })
    } else if (msg.method === 'model/list') {
      const second = msg.params.cursor === 'more'
      reply({
        data: [
          {
            model: second ? 'model-two' : 'model-one',
            isDefault: !second,
            defaultReasoningEffort: 'low',
            supportedReasoningEfforts: [{ reasoningEffort: second ? 'high' : 'low' }],
          },
        ],
        nextCursor: second ? null : 'more',
      })
    } else if (msg.method === 'session/new') {
      if (!path.isAbsolute(msg.params.cwd)) process.exit(1)
      const model = id + '-local'
      reply(
        id === 'copilot'
          ? {
              sessionId: 'fixture',
              models: { currentModelId: model, availableModels: [{ name: 'local', modelId: model }] },
            }
          : {
              sessionId: 'fixture',
              configOptions: [
                {
                  id: 'engine',
                  category: 'model',
                  name: 'Model',
                  type: 'select',
                  currentValue: model,
                  options: [
                    { group: 'models', name: 'Group', options: [{ value: model, name: 'Local model' }] },
                  ],
                },
                {
                  id: 'thinking',
                  category: 'thought_level',
                  name: 'Thinking',
                  type: 'select',
                  currentValue: 'low',
                  options: [
                    { value: 'low', name: 'Low' },
                    { value: 'high', name: 'High' },
                  ],
                },
                {
                  id: 'context',
                  category: 'model_config',
                  name: 'Window',
                  type: 'select',
                  currentValue: 'long',
                  options: [{ value: 'long', name: 'Long' }],
                },
              ],
            },
      )
    } else if (msg.method === 'session/close') reply({})
    else process.exit(4)
  }
} else if (args.includes('/model')) {
  emit({ command: { name: 'model', data: { id: 'agy-local', effort: 'medium' } } })
} else if (args[0] === 'models') {
  console.log(
    {
      agy: 'agy-local\tLocal model\nagy-2\tSecond',
      opencode: 'vendor/m1\nvendor/m2',
      'cursor-agent': 'cursor-1 - Example (current)\ncursor-2 - Other',
    }[id],
  )
} else if (args.includes('--list-models')) {
  emit({ models: [{ model_id: 'kiro-1' }, { model_id: 'kiro-2' }], current_model: 'kiro-2' })
} else {
  const stdin = ['codex', 'kiro-cli', 'external'].includes(id)
  const prompt = stdin ? input() : args.at(-1)
  if (!prompt.includes('fixture-123') || prompt.includes('AW_RESULT_TEMPLATE=')) process.exit(5)
  if (id === 'agy' && process.env.AW_DENIED) console.error('Permission denied in headless mode: file read')
  const report = JSON.stringify({
    id,
    args: stdin ? args : args.slice(0, -1),
    model: process.env.AW_CLI_DEFAULT,
    received: true,
  })
  if (id === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], report)
  else console.log(report)
}
