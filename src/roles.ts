import type { Config } from './schema.js'

export const roleDefaults = { platform: null, fallback: '', model: '', effort: '' } as const

// Empty fallback inherits. Explicit null opts out, including in historical configurations.
export function rolePolicy(c: Config, name: string) {
  const role = c.roles[name] ?? {}
  const platform = role.platform ?? c.defaults.platform
  const inherited = role.fallback === undefined || role.fallback === ''
  const selected = inherited ? c.defaults.fallback : role.fallback
  return {
    ...role,
    platform,
    readOnly: Boolean(role.readOnly || name === 'review' || name === 'final'),
    fallback: { inherited, provider: selected === platform ? null : (selected ?? null) },
  }
}
