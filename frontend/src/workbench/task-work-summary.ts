import { api, type Task } from './api'
import { acceptanceBlockers, type AcceptanceStatus } from './task-acceptance'
import { parsePlanTask, planObject as object, planHash as hash, planTimestamp as timestamp } from './task-plans'
import { isTaskReadIdentifier as identifier } from './task-query'
import { useAcceptanceRead } from './useTaskAcceptance'

export const workProgress = [
  'not_started', 'needs_reconciliation', 'awaiting_confirmation', 'needs_answer',
  'active', 'paused', 'retired', 'prerequisite', 'accepted', 'stale', 'rework',
  'coding_failed', 'coding_passed', 'failed', 'needs_review', 'research_ready',
] as const
export type WorkProgress = typeof workProgress[number]
export const pendingKinds = ['coding', 'suggestion', 'pi', 'workers', 'question', 'dispatch',
  'turn', 'recovery', 'call', 'question_prompt', 'dispatch_prompt'] as const
export type PendingWork = {
  id: string
  kind: typeof pendingKinds[number]
  state: 'unknown' | 'prepared' | 'question'
  request_id: string
  run_id: string | null
  question_id: string | null
}
export type WorkAction = {
  kind: 'request' | 'question' | 'work' | 'plan' | 'arrange' | 'review'
  run_id: string | null
  target: PendingWork | null
}
type Page<T> = { items: T[]; total: number; has_more: boolean }
export type TaskWorkSummary = {
  schema_version: 1
  unit: 'task_work_summary'
  task: ReturnType<typeof parsePlanTask>
  run: null | { id: string; task_id: string; status: string; created_at: string; mode: string; identity_hash: string }
  progress: WorkProgress
  review: string
  acceptance: { status: AcceptanceStatus; revision: number; can_accept: boolean; can_request_changes: boolean }
  blockers: typeof acceptanceBlockers[number][]
  scope_hash: string
  pending: Page<PendingWork>
  active: Page<{ id: string; status: string; created_at: string }>
  children: Array<{ id: string; title: string; review: string; ready: boolean }>
  work: Page<{ id: string; role: string; title: string; status: string }>
  events: Page<{ seq: number; kind: string; created_at: string }>
  evidence: Page<{ id: string; run_id: string; agent_id: string | null; title: string; kind: string; bytes: number; sha256: string }>
  recommended_action: WorkAction
  summary_hash: string
}
const statuses = ['queued', 'running', 'pause_requested', 'paused', 'cancel_requested', 'interrupted', 'succeeded', 'failed', 'canceled']
const modes = ['local-superagent', 'coding-v1', 'plan-suggestion-v1', 'pi-tools-v1', 'bounded-workers-v1', 'question-worker-v1', 'question-workers-v1']
const reviews = ['no_run', 'run_unfinished', 'run_failed', 'report_unavailable', 'report_missing', 'accepted', 'changes_requested', 'review_pending',
  'children_pending', 'integration_stale', 'retired']
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 8000 && !v.includes('\0')
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
function fail(): never { throw new Error('task_work_summary_response_invalid') }
function page(value: unknown, check: (row: any) => boolean) {
  if (!object(value, ['items', 'total', 'has_more']) || !Array.isArray(value.items) ||
      !integer(value.total) || value.items.length !== Math.min(20, value.total) ||
      value.has_more !== (value.total > 20) || !value.items.every(check) ||
      new Set(value.items.map((row) => row.id)).size !== value.items.length) fail()
}
function pending(value: any): value is PendingWork {
  return object(value, ['id', 'kind', 'state', 'request_id', 'run_id', 'question_id']) &&
    identifier(value.id) && pendingKinds.includes(value.kind as any) &&
    ['unknown', 'prepared', 'question'].includes(value.state as string) &&
    identifier(value.request_id) && (value.run_id === null || identifier(value.run_id)) &&
    (value.question_id === null || identifier(value.question_id)) &&
    ((value.state === 'question') === (value.question_id !== null)) &&
    ((value.kind === 'question_prompt' || value.kind === 'dispatch_prompt') === (value.state === 'question'))
}
export function parseTaskWorkSummary(raw: unknown, taskId: string): TaskWorkSummary {
  if (!object(raw, ['schema_version', 'unit', 'task', 'run', 'progress', 'review', 'acceptance',
    'blockers', 'scope_hash', 'pending', 'active', 'children', 'work', 'events', 'evidence',
    'recommended_action', 'summary_hash']) || raw.schema_version !== 1 || raw.unit !== 'task_work_summary') fail()
  const task = parsePlanTask(raw.task)
  if (task.id !== taskId || !workProgress.includes(raw.progress as any) ||
      !reviews.includes(raw.review as string) || !hash(raw.scope_hash) || !hash(raw.summary_hash) ||
      !object(raw.acceptance, ['status', 'revision', 'can_accept', 'can_request_changes']) ||
      !['unreviewed', 'accepted', 'stale', 'changes_requested'].includes(raw.acceptance.status as string) ||
      !integer(raw.acceptance.revision) || typeof raw.acceptance.can_accept !== 'boolean' ||
      typeof raw.acceptance.can_request_changes !== 'boolean' ||
      !Array.isArray(raw.blockers) || new Set(raw.blockers).size !== raw.blockers.length ||
      raw.blockers.some((code) => !acceptanceBlockers.includes(code as any))) fail()
  if (raw.run !== null && (!object(raw.run, ['id', 'task_id', 'status', 'created_at', 'mode', 'identity_hash']) ||
      !identifier(raw.run.id) || raw.run.task_id !== taskId || !statuses.includes(raw.run.status as string) ||
      !timestamp(raw.run.created_at) || !modes.includes(raw.run.mode as string) || !hash(raw.run.identity_hash))) fail()
  page(raw.pending, pending)
  page(raw.active, (row) => object(row, ['id', 'status', 'created_at']) &&
    identifier(row.id) && statuses.includes(row.status as string) && !['succeeded', 'failed', 'canceled'].includes(row.status as string) && timestamp(row.created_at))
  page(raw.work, (row) => object(row, ['id', 'role', 'title', 'status']) &&
    identifier(row.id) && text(row.role) && text(row.title) && text(row.status))
  page(raw.evidence, (row) => object(row, ['id', 'run_id', 'agent_id', 'title', 'kind', 'bytes', 'sha256']) &&
    identifier(row.id) && identifier(row.run_id) && (row.agent_id === null || identifier(row.agent_id)) &&
    text(row.title) && text(row.kind) && integer(row.bytes) && hash(row.sha256))
  if (!Array.isArray(raw.children) || raw.children.length > 8 || !raw.children.every((row) =>
    object(row, ['id', 'title', 'review', 'ready']) && identifier(row.id) && text(row.title) &&
    reviews.includes(row.review as string) && typeof row.ready === 'boolean') ||
    new Set(raw.children.map((row) => row.id)).size !== raw.children.length ||
    !object(raw.events, ['items', 'total', 'has_more']) || !integer(raw.events.total) ||
    !Array.isArray(raw.events.items) || raw.events.items.length !== Math.min(10, raw.events.total) ||
    raw.events.has_more !== (raw.events.total > 10) || !raw.events.items.every((row) =>
      object(row, ['seq', 'kind', 'created_at']) && integer(row.seq) && row.seq > 0 && text(row.kind) && timestamp(row.created_at)) ||
    new Set(raw.events.items.map((row) => row.seq)).size !== raw.events.items.length) fail()
  const value = { ...raw, task } as TaskWorkSummary
  const action = value.recommended_action
  if (!object(action, ['kind', 'run_id', 'target']) || !['request', 'question', 'work', 'plan', 'arrange', 'review'].includes(action.kind) ||
      (action.run_id !== null && !identifier(action.run_id))) fail()
  if (action.kind === 'request' || action.kind === 'question') {
    if (!pending(action.target) || !value.pending.items.some((row) =>
        Object.keys(row).every((key) => row[key as keyof PendingWork] === action.target![key as keyof PendingWork])) ||
        action.run_id !== action.target.run_id ||
        ((action.kind === 'question') !== (action.target.state === 'question'))) fail()
  } else if (action.target !== null) fail()
  if (action.kind === 'work' && !value.active.items.some((row) => row.id === action.run_id)) fail()
  if (action.kind === 'review' && (!value.run || action.run_id !== value.run.id)) fail()
  if ((action.kind === 'arrange' || action.kind === 'plan') && action.run_id !== null) fail()
  if (value.pending.total > 0 && !['request', 'question'].includes(action.kind)) fail()
  if (value.pending.total > 0 && (action.target?.id !== value.pending.items[0].id ||
      value.progress !== ({ unknown: 'needs_reconciliation', prepared: 'awaiting_confirmation', question: 'needs_answer' } as const)[action.target.state])) fail()
  if (value.progress === 'accepted' && value.acceptance.status !== 'accepted') fail()
  if (value.progress === 'coding_passed' && (value.run?.mode !== 'coding-v1' ||
      value.run.status !== 'succeeded' || value.blockers.some((code) => ['task_acceptance_tests_failed', 'task_acceptance_tests_unavailable'].includes(code)))) fail()
  if (action.kind === 'arrange' && (value.run || value.active.total || value.blockers.includes('task_acceptance_operation_pending'))) fail()
  return value
}
export function summaryMatchesTask(summary: TaskWorkSummary, task: Task) {
  return ['id', 'project_id', 'title', 'goal', 'acceptance', 'created_at'].every((key) =>
    summary.task[key as keyof Task] === task[key as keyof Task]) &&
    JSON.stringify(summary.task.files) === JSON.stringify(task.files)
}
export function useTaskWorkSummary(taskId: string, enabled: boolean, revision: string) {
  return useAcceptanceRead(JSON.stringify([taskId, revision]), enabled,
    async (signal) => parseTaskWorkSummary(await api<unknown>(`/tasks/${encodeURIComponent(taskId)}/work-summary`, { signal }), taskId), true)
}
