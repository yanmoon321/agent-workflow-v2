// Project plugin for the OpenCode server API.
import { Plugin } from '@opencode/plugin'
import { spawnSync } from 'node:child_process'

export default Plugin.define({
  id: 'agent-workflow',
  async setup(ctx) {
    const cwd = ctx.location.directory
    const invoke = (data) => {
      const flags = ['hook', '--host', 'opencode']
      const win = process.platform === 'win32'
      const p = spawnSync(
        win ? 'cmd.exe' : 'agent-workflow',
        win ? ['/d', '/c', 'agent-workflow', ...flags] : flags,
        {
          input: JSON.stringify({ cwd, ...data }),
          cwd,
          windowsHide: true,
          timeout: 10000,
          encoding: 'utf8',
        },
      )
      return p.status === 0 ? JSON.parse(p.stdout || '{}') : {}
    }
    const contexts = new Map()
    await ctx.session.hook('context', (event) => {
      const key = event.sessionID
      if (!key || !contexts.has(key)) {
        const { context } = invoke({ hook_event_name: 'SessionStart', session_id: key })
        if (contexts.size >= 64) contexts.delete(contexts.keys().next().value)
        contexts.set(key, context)
      }
      const text = contexts.get(key)
      if (text) event.system.push({ type: 'text', text })
    })
    await ctx.tool.hook('execute.before', (event) => {
      if (!['write', 'edit', 'multiedit', 'apply_patch', 'patch', 'bash', 'shell'].includes(event.tool)) return
      const { deny } = invoke({
        hook_event_name: 'PreToolUse',
        tool_name: event.tool,
        tool_input: event.args ?? event.input,
        session_id: event.sessionID,
      })
      if (deny) throw new Error(deny)
    })
  },
})
