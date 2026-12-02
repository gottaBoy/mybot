import { api } from './api'
import {
  parsePlanTask,
  planHash as hash,
  planObject as object,
  planRequestId as requestId,
  planText as text,
  planTimestamp as timestamp,
} from './task-plans'
import { isTaskReadIdentifier as identifier, maxTaskQueryPage } from './task-query'

export const acceptanceBlockers = [
  'task_acceptance_no_source',
  'task_acceptance_source_unfinished',
  'task_acceptance_source_unknown',
  'task_acceptance_source_failed',
  'task_acceptance_reports_unaccepted',
  'task_acceptance_tests_unavailable',
  'task_acceptance_tests_failed',
  'task_acceptance_scope_blocked',
  'task_acceptance_retired',
  'task_acceptance_operation_pending',
] as const
export const acceptanceRejections = [
  ...acceptanceBlockers,
  'task_acceptance_evidence_unavailable',
  'task_acceptance_record_invalid',
  'task_acceptance_candidate_changed',
  'task_acceptance_revision_conflict',
] as const
export type AcceptanceBlocker = (typeof acceptanceBlockers)[number]
export type AcceptanceDecisionKind = 'accepted' | 'changes_requested'
export type AcceptanceStatus = 'unreviewed' | AcceptanceDecisionKind | 'stale'
export type AcceptanceSnapshot = {
  schema_version: 1
  unit: 'task_acceptance_snapshot'
  task: ReturnType<typeof parsePlanTask>
  project: { id: string; name: string; goal: string; notes: string }
  run: null | {
    id: string
    task_id: string
    status: string
    created_at: string
    mode: string
    identity_hash: string
  }
  group: null | {
    request_id: string
    initial_run_id: string
    report_set_hash: string
  }
  review: {
    state: string
    reports: Array<{
      id: string
      run_id: string
      decision: 'pending' | AcceptanceDecisionKind
      sha256: string
    }>
  }
  artifacts: Array<{
    id: string
    run_id: string
    agent_id: string | null
    title: string
    kind: string
    bytes: number
    sha256: string
  }>
  scope_hash: string
  ledger_hash: string
  snapshot_hash: string
}
export type AcceptanceReference = {
  id: string
  request_id: string
  task_id: string
  revision: number
  decision: AcceptanceDecisionKind
  notes: string
  candidate_hash: string
  snapshot_hash: string
  created_at: string
}
export type AcceptanceDecision = AcceptanceReference & {
  schema_version: 1
  unit: 'task_acceptance_decision'
  snapshot: AcceptanceSnapshot
}
export type TaskAcceptance = {
  schema_version: 1
  unit: 'task_acceptance'
  task_id: string
  status: AcceptanceStatus
  revision: number
  latest: AcceptanceDecision | null
  snapshot: AcceptanceSnapshot
  can_accept: boolean
  can_request_changes: boolean
  blockers: AcceptanceBlocker[]
}
export type AcceptanceCandidate = {
  schema_version: 1
  unit: 'task_acceptance_candidate'
  task_id: string
  decision: AcceptanceDecisionKind
  notes: string
  expected_revision: number
  snapshot: AcceptanceSnapshot
  candidate_hash: string
}
export type AcceptanceOperation = {
  schema_version: 1
  unit: 'task_acceptance_operation'
  request_id: string
  task_id: string
  candidate_hash: string
  state: 'applied' | 'rejected'
  decision: AcceptanceDecision | null
  error: null | (typeof acceptanceRejections)[number]
  created_at: string
}
export type AcceptanceHistory = {
  schema_version: 1
  unit: 'task_acceptance_history'
  task_id: string
  items: AcceptanceReference[]
  total: number
  requested_page: number
  page: number
  page_size: 20
  total_pages: number
  has_more: boolean
}
export type AcceptanceIndexItem = {
  task_id: string
  status: AcceptanceStatus
  revision: number
  snapshot_hash: string
  last_decision_id: string | null
  last_decision_at: string | null
}
export type AcceptanceIndex = {
  schema_version: 1
  unit: 'task_acceptance_index'
  task_ids: string[]
  items: AcceptanceIndexItem[]
}
const decisionKeys = [
  'id', 'request_id', 'task_id', 'revision', 'decision', 'notes',
  'candidate_hash', 'snapshot_hash', 'created_at',
]
const integer = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const decisionKind = (value: unknown): value is AcceptanceDecisionKind =>
  value === 'accepted' || value === 'changes_requested'
const status = (value: unknown): value is AcceptanceStatus =>
  decisionKind(value) || value === 'unreviewed' || value === 'stale'
export const validAcceptanceNotes = (value: unknown): value is string =>
  text(value, 4000) && value.trim().length > 0
function fail(): never {
  throw new Error('task_acceptance_response_invalid')
}
export function sameAcceptanceFacts(left: unknown, right: unknown): boolean {
  const ordered = (value: unknown): unknown => Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
          .map(([key, field]) => [key, ordered(field)]))
      : value
  return JSON.stringify(ordered(left)) === JSON.stringify(ordered(right))
}
export function parseAcceptanceSnapshot(value: unknown, taskId: string): AcceptanceSnapshot {
  if (!object(value, ['schema_version', 'unit', 'task', 'project', 'run', 'group',
    'review', 'artifacts', 'scope_hash', 'ledger_hash', 'snapshot_hash']) ||
    value.schema_version !== 1 || value.unit !== 'task_acceptance_snapshot' ||
    !hash(value.scope_hash) || !hash(value.ledger_hash) || !hash(value.snapshot_hash)) fail()
  let task: ReturnType<typeof parsePlanTask>
  try { task = parsePlanTask(value.task) } catch { fail() }
  if (task.id !== taskId) fail()
  const project = value.project
  if (!object(project, ['id', 'name', 'goal', 'notes']) ||
    project.id !== task.project_id || !text(project.name, 160) ||
    !text(project.goal, 8000) || !text(project.notes, 20000)) fail()
  let run: AcceptanceSnapshot['run'] = null
  if (value.run !== null) {
    const source = value.run
    if (!object(source, ['id', 'task_id', 'status', 'created_at', 'mode', 'identity_hash']) ||
      !identifier(source.id) || source.task_id !== taskId || !timestamp(source.created_at) ||
      !hash(source.identity_hash) ||
      !['queued', 'running', 'pause_requested', 'paused', 'cancel_requested',
        'succeeded', 'failed', 'canceled', 'interrupted'].includes(source.status as string) ||
      !['local-superagent', 'coding-v1', 'pi-tools-v1', 'bounded-workers-v1',
        'question-worker-v1', 'question-workers-v1'].includes(source.mode as string)) fail()
    run = source as AcceptanceSnapshot['run']
  }
  let group: AcceptanceSnapshot['group'] = null
  if (value.group !== null) {
    const source = value.group
    if (!object(source, ['request_id', 'initial_run_id', 'report_set_hash']) ||
      !requestId(source.request_id) || !identifier(source.initial_run_id) ||
      !hash(source.report_set_hash) || run?.mode !== 'question-workers-v1') fail()
    group = source as AcceptanceSnapshot['group']
  }
  if ((run?.mode === 'question-workers-v1') !== (group !== null)) fail()
  const review = value.review
  if (!object(review, ['state', 'reports']) ||
    !['no_run', 'run_unfinished', 'run_failed', 'report_missing', 'report_unavailable',
      'changes_requested', 'review_pending', 'accepted'].includes(review.state as string) ||
    !Array.isArray(review.reports) || review.reports.length > 8 ||
    !Array.isArray(value.artifacts) || value.artifacts.length > 32) fail()
  const reports = review.reports.map((report) => {
    if (!object(report, ['id', 'run_id', 'decision', 'sha256']) ||
      !identifier(report.id) || !identifier(report.run_id) ||
      !(decisionKind(report.decision) || report.decision === 'pending') ||
      !hash(report.sha256) || !run || (!group && report.run_id !== run.id)) fail()
    return report as AcceptanceSnapshot['review']['reports'][number]
  })
  const artifacts = value.artifacts.map((artifact) => {
    if (!object(artifact, ['id', 'run_id', 'agent_id', 'title', 'kind', 'bytes', 'sha256']) ||
      !identifier(artifact.id) || !identifier(artifact.run_id) ||
      !(artifact.agent_id === null || identifier(artifact.agent_id)) ||
      !text(artifact.title, 2000) || !text(artifact.kind, 100) || !artifact.kind ||
      !integer(artifact.bytes) || artifact.bytes > 256 * 1024 || !hash(artifact.sha256) ||
      !run || (artifact.run_id !== run.id &&
        (!group || !reports.some((report) => report.id === artifact.id &&
          report.run_id === artifact.run_id)))) fail()
    return artifact as AcceptanceSnapshot['artifacts'][number]
  })
  if (new Set(reports.map((report) => report.id)).size !== reports.length ||
    new Set(artifacts.map((artifact) => artifact.id)).size !== artifacts.length ||
    artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0) > 2 * 1024 * 1024 ||
    reports.some((report) => !artifacts.some((artifact) =>
      artifact.id === report.id && artifact.run_id === report.run_id && artifact.kind === 'report')) ||
    (review.state === 'no_run') !== (run === null) ||
    (run === null && artifacts.length !== 0) ||
    (!group && review.state === 'run_unfinished' && (!run ||
      ['succeeded', 'failed', 'canceled'].includes(run.status))) ||
    (!group && review.state === 'run_failed' && (!run ||
      !['failed', 'canceled', 'interrupted'].includes(run.status))) ||
    (!group && ['report_missing', 'report_unavailable', 'changes_requested', 'review_pending', 'accepted']
      .includes(review.state as string) && run?.status !== 'succeeded') ||
    (review.state === 'no_run' &&
      reports.length > 0) ||
    (review.state === 'accepted' && (!reports.length ||
      reports.some((report) => report.decision !== 'accepted'))) ||
    (review.state === 'review_pending' && !reports.length)) fail()
  return {
    schema_version: 1, unit: 'task_acceptance_snapshot', task,
    project: project as AcceptanceSnapshot['project'], run, group,
    review: { state: review.state as string, reports }, artifacts,
    scope_hash: value.scope_hash, ledger_hash: value.ledger_hash, snapshot_hash: value.snapshot_hash,
  }
}
function reference(value: unknown, taskId: string, full = false): AcceptanceReference {
  if (!object(value, full ? [...decisionKeys, 'schema_version', 'unit', 'snapshot'] : decisionKeys) ||
    !identifier(value.id) || !requestId(value.request_id) || value.task_id !== taskId ||
    !integer(value.revision, 1) || !decisionKind(value.decision) ||
    !validAcceptanceNotes(value.notes) || !hash(value.candidate_hash) ||
    !hash(value.snapshot_hash) || !timestamp(value.created_at)) fail()
  return Object.fromEntries(decisionKeys.map((key) => [key, value[key]])) as AcceptanceReference
}
export function parseAcceptanceDecision(value: unknown, taskId: string): AcceptanceDecision {
  const ref = reference(value, taskId, true)
  const raw = value as Record<string, unknown>
  if (raw.schema_version !== 1 || raw.unit !== 'task_acceptance_decision') fail()
  const snapshot = parseAcceptanceSnapshot(raw.snapshot, taskId)
  if (snapshot.snapshot_hash !== ref.snapshot_hash) fail()
  return { ...ref, schema_version: 1, unit: 'task_acceptance_decision', snapshot }
}
export function parseTaskAcceptance(value: unknown, taskId: string): TaskAcceptance {
  if (!object(value, ['schema_version', 'unit', 'task_id', 'status', 'revision', 'latest',
    'snapshot', 'can_accept', 'can_request_changes', 'blockers']) ||
    value.schema_version !== 1 || value.unit !== 'task_acceptance' || value.task_id !== taskId ||
    !status(value.status) || !integer(value.revision) ||
    typeof value.can_accept !== 'boolean' || typeof value.can_request_changes !== 'boolean' ||
    !Array.isArray(value.blockers)) fail()
  const snapshot = parseAcceptanceSnapshot(value.snapshot, taskId)
  const latest = value.latest === null ? null : parseAcceptanceDecision(value.latest, taskId)
  const blockers = value.blockers as AcceptanceBlocker[]
  if (!sameAcceptanceFacts(blockers, acceptanceBlockers.filter((code) => blockers.includes(code))) ||
    (latest === null) !== (value.revision === 0) ||
    (latest === null) !== (value.status === 'unreviewed') ||
    (latest && (latest.revision !== value.revision ||
      (latest.snapshot_hash === snapshot.snapshot_hash) !== sameAcceptanceFacts(latest.snapshot, snapshot) ||
      (value.status === 'stale') === sameAcceptanceFacts(latest.snapshot, snapshot) ||
      (value.status !== 'stale' && value.status !== latest.decision))) ||
    (value.can_accept && (blockers.length > 0 || snapshot.review.state !== 'accepted' ||
      snapshot.run?.status !== 'succeeded')) ||
    (value.can_request_changes && (!snapshot.run ||
      !['succeeded', 'failed', 'canceled', 'interrupted'].includes(snapshot.run.status) ||
      blockers.some((code) => [
        'task_acceptance_no_source', 'task_acceptance_source_unfinished',
        'task_acceptance_source_unknown',
        'task_acceptance_retired', 'task_acceptance_operation_pending',
      ].includes(code))))) fail()
  return { ...value, snapshot, latest, blockers } as TaskAcceptance
}
export function parseAcceptanceCandidate(
  value: unknown, taskId: string,
  expected?: { decision: AcceptanceDecisionKind; notes: string; current?: TaskAcceptance },
): AcceptanceCandidate {
  if (!object(value, ['schema_version', 'unit', 'task_id', 'decision', 'notes',
    'expected_revision', 'snapshot', 'candidate_hash']) || value.schema_version !== 1 ||
    value.unit !== 'task_acceptance_candidate' || value.task_id !== taskId ||
    !decisionKind(value.decision) || !validAcceptanceNotes(value.notes) ||
    !integer(value.expected_revision) || !hash(value.candidate_hash)) fail()
  const snapshot = parseAcceptanceSnapshot(value.snapshot, taskId)
  if (expected && (expected.decision !== value.decision || expected.notes !== value.notes ||
    (expected.current && (expected.current.revision !== value.expected_revision ||
      !sameAcceptanceFacts(expected.current.snapshot, snapshot))))) fail()
  return { ...value, snapshot } as AcceptanceCandidate
}
export function parseAcceptanceOperation(
  value: unknown, taskId: string, id: string, expected?: AcceptanceCandidate,
): AcceptanceOperation {
  if (!object(value, ['schema_version', 'unit', 'request_id', 'task_id',
    'candidate_hash', 'state', 'decision', 'error', 'created_at']) ||
    value.schema_version !== 1 || value.unit !== 'task_acceptance_operation' ||
    value.task_id !== taskId || value.request_id !== id || !requestId(id) ||
    !hash(value.candidate_hash) || !timestamp(value.created_at) ||
    !['applied', 'rejected'].includes(value.state as string) ||
    (expected && value.candidate_hash !== expected.candidate_hash)) fail()
  const decision = value.decision === null ? null : parseAcceptanceDecision(value.decision, taskId)
  if (value.state === 'applied' ? (!decision || value.error !== null ||
    decision.request_id !== id || decision.candidate_hash !== value.candidate_hash ||
    (expected && (decision.decision !== expected.decision || decision.notes !== expected.notes ||
      decision.revision !== expected.expected_revision + 1 ||
      !sameAcceptanceFacts(decision.snapshot, expected.snapshot))))
    : (decision !== null || !acceptanceRejections.includes(value.error as never))) fail()
  return { ...value, decision } as AcceptanceOperation
}
export function parseAcceptanceHistory(value: unknown, taskId: string, page: number): AcceptanceHistory {
  if (!object(value, ['schema_version', 'unit', 'task_id', 'items', 'total',
    'requested_page', 'page', 'page_size', 'total_pages', 'has_more']) ||
    value.schema_version !== 1 || value.unit !== 'task_acceptance_history' ||
    value.task_id !== taskId || !Array.isArray(value.items) ||
    !integer(value.total) || value.requested_page !== page || value.page_size !== 20 ||
    !integer(value.total_pages, 1) || value.total_pages !== Math.max(1, Math.ceil(value.total / 20)) ||
    value.page !== Math.min(page, value.total_pages) ||
    value.has_more !== (Number(value.page) < value.total_pages)) fail()
  const items = value.items.map((item) => reference(item, taskId))
  const first = value.total - (Number(value.page) - 1) * 20
  if (items.length !== Math.min(20, Math.max(0, first)) ||
    items.some((item, index) => item.revision !== first - index) ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(items.map((item) => item.request_id)).size !== items.length) fail()
  return { ...value, items } as AcceptanceHistory
}
function validIds(ids: string[]): boolean {
  return Array.isArray(ids) && ids.length >= 1 && ids.length <= 100 &&
    ids.every(identifier) && new Set(ids).size === ids.length
}
export function parseAcceptanceIndex(value: unknown, ids: string[]): AcceptanceIndex {
  if (!validIds(ids) || !object(value, ['schema_version', 'unit', 'task_ids', 'items']) ||
    value.schema_version !== 1 || value.unit !== 'task_acceptance_index' ||
    !sameAcceptanceFacts(value.task_ids, ids) || !Array.isArray(value.items) ||
    value.items.length !== ids.length) fail()
  const items = value.items.map((item, index) => {
    if (!object(item, ['task_id', 'status', 'revision', 'snapshot_hash',
      'last_decision_id', 'last_decision_at']) || item.task_id !== ids[index] ||
      !status(item.status) || !integer(item.revision) || !hash(item.snapshot_hash) ||
      !(item.last_decision_id === null || identifier(item.last_decision_id)) ||
      !(item.last_decision_at === null || timestamp(item.last_decision_at)) ||
      (item.status === 'unreviewed') !== (item.revision === 0) ||
      (item.last_decision_id === null) !== (item.revision === 0) ||
      (item.last_decision_at === null) !== (item.revision === 0)) fail()
    return item as AcceptanceIndexItem
  })
  return { schema_version: 1, unit: 'task_acceptance_index', task_ids: [...ids], items }
}
const root = (id: string) => {
  if (!identifier(id)) throw new Error('task_acceptance_input_invalid')
  return `/tasks/${encodeURIComponent(id)}/acceptance`
}
async function request(path: string, signal?: AbortSignal, body?: unknown) {
  signal?.throwIfAborted()
  const result = await api<unknown>(path, {
    signal, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  signal?.throwIfAborted()
  return result
}
export async function fetchTaskAcceptance(id: string, signal?: AbortSignal) {
  return parseTaskAcceptance(await request(root(id), signal), id)
}
export async function previewTaskAcceptance(
  current: TaskAcceptance, decision: AcceptanceDecisionKind, notes: string, signal?: AbortSignal,
) {
  if (!decisionKind(decision) || !validAcceptanceNotes(notes) ||
    !(decision === 'accepted' ? current.can_accept : current.can_request_changes))
    throw new Error('task_acceptance_input_invalid')
  return parseAcceptanceCandidate(await request(`${root(current.task_id)}/preview`, signal,
    { decision, notes }), current.task_id, { decision, notes, current })
}
export async function writeTaskAcceptance(candidate: AcceptanceCandidate, id: string, signal?: AbortSignal) {
  if (!requestId(id)) throw new Error('task_acceptance_input_invalid')
  const admitted = parseAcceptanceCandidate(candidate, candidate.task_id)
  return parseAcceptanceOperation(await request(`${root(candidate.task_id)}/decisions`, signal, {
    request_id: id, decision: admitted.decision, notes: admitted.notes,
    expected_revision: admitted.expected_revision, candidate_hash: admitted.candidate_hash, consent: true,
  }), candidate.task_id, id, admitted)
}
export async function fetchAcceptanceOperation(
  taskId: string, id: string, signal?: AbortSignal, expected?: AcceptanceCandidate,
) {
  if (!requestId(id)) throw new Error('task_acceptance_input_invalid')
  return parseAcceptanceOperation(await request(`${root(taskId)}/operations/${encodeURIComponent(id)}`, signal),
    taskId, id, expected)
}
export async function fetchAcceptanceHistory(taskId: string, page: number, signal?: AbortSignal) {
  if (!integer(page, 1) || page > maxTaskQueryPage) throw new Error('task_acceptance_input_invalid')
  return parseAcceptanceHistory(await request(`${root(taskId)}/history?page=${page}`, signal), taskId, page)
}
export async function fetchAcceptanceIndex(ids: string[], signal?: AbortSignal) {
  if (!validIds(ids)) throw new Error('task_acceptance_input_invalid')
  return parseAcceptanceIndex(await request(
    `/task-acceptances?${new URLSearchParams({ task_ids: JSON.stringify(ids) })}`, signal), ids)
}
