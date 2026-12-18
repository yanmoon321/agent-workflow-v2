import fs from 'node:fs'
import path from 'node:path'
import { AGENT_EXPERIENCE_SCHEMA, type AgentExperienceEvent } from '@rpamis/comet/plugins'
import { createDefaultCometPluginBridge } from '@rpamis/comet/plugins/comet'
import { cometJSON, projectNative } from './comet.js'
import { file, hash } from './core.js'

type Completed = {
  archived?: boolean
  phase?: string
  verification_result?: string
  verification?: { verdict?: string; summary?: string | { text: string }; completed_at?: string }
  created_at?: string
  spec_changes?: { capability: string }[]
  history?: { outcome?: string; verdict?: string }[]
  learning?: { failureResolved?: boolean }
}
type Kind = 'change.archived' | 'review.resolved' | 'failure.resolved'

// Match the Native receipt identities of the pinned CLI. An archive that
// Native has already captured is idempotent, including after a fresh session.
export function outcomeEvents(
  root: string,
  projectId: string,
  changeId: string,
  artifactRoot: string,
  state: Completed,
): AgentExperienceEvent[] {
  if (!state?.archived || state.phase !== 'archive') return []
  const workflow = 'native',
    command = 'next'
  const result: AgentExperienceEvent[] = []
  const add = (eventType: Kind, summary: string, paths: string[] = [], archive?: string) => {
    const evidence: AgentExperienceEvent['evidence'] = [
      ...paths.map((source, i) => ({
        id: 'source-' + i,
        kind: 'source' as const,
        summary: 'Changed source: ' + source,
        source,
        digest: hash(source + ':' + changeId),
      })),
      ...(archive
        ? [
            {
              id: 'artifact-0',
              kind: 'source' as const,
              summary: 'Workflow artifact: ' + archive,
              source: archive,
              digest: hash(archive + ':' + changeId + ':artifact'),
            },
          ]
        : []),
    ]
    result.push({
      schema: AGENT_EXPERIENCE_SCHEMA,
      projectId,
      eventId:
        'workflow:' +
        hash(JSON.stringify({ workflow, changeId, command, eventType, success: true, evidence })),
      episodeId: 'workflow:' + hash(workflow + ':' + changeId),
      occurredAt: new Date().toISOString(),
      type: eventType,
      actor: 'workflow',
      scope: 'project',
      source: { kind: 'workflow', name: workflow, workflow, changeId, command },
      context: { workflow, changeId, operation: command, ...(paths.length ? { paths } : {}) },
      evidence,
      outcome: { status: 'used-successfully', summary },
    })
  }
  const folder = path.posix.join(artifactRoot.replaceAll('\\', '/'), 'comet')
  const archiveDir = path.posix.join(folder, 'archive')
  const suffix = '-' + changeId
  const candidates = fs
    .readdirSync(file(root, archiveDir), { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{4}-\d\d-\d\d/.test(e.name) && e.name.slice(10) === suffix)
  const day = (state.verification?.completed_at ?? state.created_at)?.slice(0, 10)
  const actual =
    candidates.find((e) => e.name === day + suffix) ?? (candidates.length === 1 ? candidates[0] : undefined)
  if (!actual) throw Error('无法定位已归档变更 ' + changeId)
  const paths = (state.spec_changes ?? [])
    .slice(0, 24)
    .map((s) => path.posix.join(folder, 'specs', s.capability, 'spec.md'))
  add('change.archived', '工作流检查点已完成', paths, path.posix.join(archiveDir, actual.name))
  if ((state.verification?.verdict ?? state.verification_result) === 'pass') {
    const raw = state.verification?.summary
    const summary = (typeof raw === 'string' ? raw : raw?.text)?.trim()
    add('review.resolved', summary || '复验已通过')
    if (
      state.learning?.failureResolved ||
      state.history?.some((e) => e.outcome === 'fail' || e.verdict === 'fail')
    ) {
      add('failure.resolved', summary || '此前复验失败的问题已解决')
    }
  }
  return result
}
export async function recordOutcome(root: string, name: string, state?: Completed) {
  if (!state?.archived)
    state = cometJSON(root, ['native', 'status', name, '--details'], true).data?.details?.state
  if (!state?.archived || state.phase !== 'archive') throw Error('官方状态未确认归档')
  // Resolve the same project identity as the CLI, including linked worktrees.
  const projectId = cometJSON(root, ['knowledge', 'get', '--id', 'generated-project-map'], true).result
    ?.record?.projectId
  if (typeof projectId !== 'string' || !projectId) throw Error('Comet 未返回项目标识')
  const events = outcomeEvents(root, projectId, name, projectNative(root).native.artifact_root, state)
  const bridge = await createDefaultCometPluginBridge({
    projectId,
    projectRoot: root,
    scheduleLearning: (task) => task(),
  })
  await bridge.pluginRuntime.enqueueEvents(events)
  for (const event of events) await bridge.dispatchExperience(event)
}
