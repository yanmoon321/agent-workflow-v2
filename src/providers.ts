import fs from 'node:fs'
import path from 'node:path'
import type { Provider } from './core.js'

// A custom command must be registered on this machine. A checkout cannot supply it.
export type Adapter = {
  executable: string
  args: string[]
  readOnlyArgs?: string[]
  modelArgs?: string[]
  effortArgs?: string[]
}
export function adapter(state: string): Adapter {
  const f = path.join(state, 'executor.json')
  if (!fs.existsSync(f)) throw Error('请先用 config executor 注册本地程序')
  const v = JSON.parse(fs.readFileSync(f, 'utf8'))
  return validateAdapter(v)
}
export function validateAdapter(v: Adapter) {
  if (
    !v ||
    !path.isAbsolute(v.executable) ||
    !fs.statSync(v.executable).isFile() ||
    !Array.isArray(v.args) ||
    [v.args, v.readOnlyArgs, v.modelArgs, v.effortArgs].some(
      (a) => a !== undefined && (!Array.isArray(a) || a.some((x) => typeof x !== 'string')),
    )
  )
    throw Error('自定义执行器需要绝对路径和字符串参数数组')
  return v
}
export function executable(p: Provider, state = '') {
  if (p === 'generic') {
    if (!state) throw Error('缺少执行器本机目录')
    const a = adapter(state)
    return [a.executable, ...a.args]
  }
  const name = p === 'gpt' ? 'codex' : 'agy'
  for (const part of (process.env.PATH || '').split(path.delimiter)) {
    const dir = part.replace(/^"|"$/g, '')
    if (!path.isAbsolute(dir)) continue
    const program = path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''))
    if (fs.statSync(program, { throwIfNoEntry: false })?.isFile()) return [program]
    if (process.platform === 'win32' && name === 'codex' && fs.existsSync(path.join(dir, 'codex.cmd'))) {
      const entry = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
      if (fs.existsSync(entry)) return [process.execPath, entry]
    }
  }
  throw Error(
    '未在 PATH 找到 ' + name + '，请检查已安装的执行器或用 config set defaults.primary 指定可用通道',
  )
}
export function detected(state: string) {
  return (['gpt', 'agy', 'generic'] as const).filter((p) => {
    try {
      executable(p, state)
      return true
    } catch {
      return false
    }
  })
}
