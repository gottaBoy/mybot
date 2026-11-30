import { api, type Task } from './api'
import { isTaskReadIdentifier } from './task-query'
import { parseTaskPlanScope, type TaskPlanScope } from './task-plan-scope'

export type WorkerDispatchModel = {
  id: string
  name: string
  kind: 'chat_completions' | 'codex_cli' | 'pi_sdk'
  endpoint: string
  model: string
}

export type WorkerDispatchFile = {
  path: string
  bytes: number
  sha256: string
}

export type WorkerDispatchWorkerConfig = {
  key: string
  title: string
  objective: string
  model_id: string
  files: string[]
}

export type WorkerDispatchConfig = {
  workers: [WorkerDispatchWorkerConfig, WorkerDispatchWorkerConfig]
  parallel: 1 | 2
  max_output_tokens: number
  call_timeout_seconds: number
  minutes: number
}

export const newWorkerDispatchConfig = (): WorkerDispatchConfig => ({
  workers: [
    { key: 'researcher', title: '', objective: '', model_id: '', files: [] },
    { key: 'reviewer', title: '', objective: '', model_id: '', files: [] },
  ],
  parallel: 2,
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
})

export type WorkerDispatchSnapshotWorker = Omit<
  WorkerDispatchWorkerConfig,
  'files' | 'model_id'
> & {
  model: WorkerDispatchModel
  files: WorkerDispatchFile[]
  input_hash: string
}

export type WorkerDispatchCandidate = {
  schema_version: 1
  unit: 'worker_dispatch_candidate'
  task_id: string
  config: WorkerDispatchConfig
  snapshot: {
    task: Task
    project: { id: string; name: string; goal: string; notes: string }
    workers: [WorkerDispatchSnapshotWorker, WorkerDispatchSnapshotWorker]
    task_plan_scope?: TaskPlanScope
  }
  candidate_hash: string
}

export type WorkerDispatchAttempt = {
  id: string
  request_id: string
  task_id: string
  run_id: string
  worker_key: string
  attempt: 1
  input_hash: string
  model_id: string
  status:
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'canceled'
    | 'interrupted'
  owner_instance_id: string | null
  agent_id: string | null
  call_id: string | null
  artifact_id: string | null
  error: string | null
  outcome_unknown: boolean
  created_at: string
  claimed_at: string | null
  started_at: string | null
  ended_at: string | null
}

export type WorkerDispatchRunRecord = {
  id: string
  status: string
  error: string | null
  outcome_unknown: boolean
}

export type WorkerDispatchJob = {
  schema_version: 1
  unit: 'worker_dispatch_job'
  request_id: string
  task_id: string
  candidate_hash: string
  state: 'prepared' | 'applied' | 'discarded'
  run_id: string | null
  candidate: WorkerDispatchCandidate
  created_at: string
  run: WorkerDispatchRunRecord | null
  workers: [] | [WorkerDispatchAttempt, WorkerDispatchAttempt]
}

export type WorkerDispatchRunProjection = {
  schema_version: 1
  unit: 'worker_dispatch_run'
  request_id: string
  task_id: string
  run_id: string
  candidate_hash: string
  outcome_unknown: boolean
  workers: [WorkerDispatchAttempt, WorkerDispatchAttempt]
}

export class WorkerDispatchResponseError extends Error {
  constructor() {
    super('worker_dispatch_response_invalid')
  }
}

function invalid(): never {
  throw new WorkerDispatchResponseError()
}

function object(
  value: unknown,
  required: string[],
  optional: string[] = [],
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  )
}
const text = (value: unknown, max: number, nonblank = false): value is string =>
  typeof value === 'string' &&
  [...value].length <= max &&
  (!nonblank || value.trim().length > 0) &&
  !value.includes('\u0000') &&
  !/[\uD800-\uDFFF]/u.test(value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''))
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max
const requestId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value)
const timestamp = (value: unknown): value is string =>
  text(value, 80) && value.includes('T') && Number.isFinite(Date.parse(value))
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && isTaskReadIdentifier(value)
const path = (value: unknown): value is string =>
  text(value, 400, true) &&
  value.trim() === value &&
  !value.startsWith('/') &&
  !value.includes('\\') &&
  !/[\u0000-\u001f]/.test(value) &&
  !value.split('/').some((part) => !part || part === '.' || part === '..')
const paths = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 10 &&
  value.every(path) &&
  new Set(value).size === value.length

function parseTask(value: unknown, taskId: string): Task {
  if (
    !object(value, ['id', 'project_id', 'title', 'goal', 'acceptance', 'files'], [
      'created_at',
    ]) ||
    value.id !== taskId ||
    !identifier(value.id) ||
    !identifier(value.project_id) ||
    !text(value.title, 160, true) ||
    !text(value.goal, 8000) ||
    !text(value.acceptance, 4000) ||
    !paths(value.files) ||
    (value.created_at !== undefined && !timestamp(value.created_at))
  )
    invalid()
  return {
    id: value.id,
    project_id: value.project_id,
    title: value.title,
    goal: value.goal,
    acceptance: value.acceptance,
    files: [...value.files],
    ...(value.created_at === undefined ? {} : { created_at: value.created_at }),
  }
}

function parseProject(
  value: unknown,
  projectId: string,
): { id: string; name: string; goal: string; notes: string } {
  if (
    !object(value, ['id', 'name', 'goal', 'notes']) ||
    value.id !== projectId ||
    !identifier(value.id) ||
    !text(value.name, 160, true) ||
    !text(value.goal, 8000) ||
    !text(value.notes, 16000)
  )
    invalid()
  return {
    id: value.id,
    name: value.name,
    goal: value.goal,
    notes: value.notes,
  }
}

function parseModel(value: unknown, expectedId?: string): WorkerDispatchModel {
  if (
    !object(value, ['id', 'name', 'kind', 'endpoint', 'model']) ||
    !identifier(value.id) ||
    (expectedId !== undefined && value.id !== expectedId) ||
    !text(value.name, 160, true) ||
    !['chat_completions', 'codex_cli', 'pi_sdk'].includes(value.kind as string) ||
    !text(value.endpoint, 2000, true) ||
    !text(value.model, 240, true)
  )
    invalid()
  return {
    id: value.id,
    name: value.name,
    kind: value.kind as WorkerDispatchModel['kind'],
    endpoint: value.endpoint,
    model: value.model,
  }
}

function parseConfig(value: unknown): WorkerDispatchConfig {
  if (
    !object(value, [
      'workers',
      'parallel',
      'max_output_tokens',
      'call_timeout_seconds',
      'minutes',
    ]) ||
    !Array.isArray(value.workers) ||
    value.workers.length !== 2 ||
    ![1, 2].includes(value.parallel as number) ||
    !integer(value.max_output_tokens, 256, 8192) ||
    !integer(value.call_timeout_seconds, 10, 180) ||
    !integer(value.minutes, 1, 10)
  )
    invalid()
  const workers = value.workers.map((entry) => {
    if (
      !object(entry, ['key', 'title', 'objective', 'model_id', 'files']) ||
      typeof entry.key !== 'string' ||
      !/^[a-z][a-z0-9_-]{0,31}$/.test(entry.key) ||
      !text(entry.title, 100, true) ||
      !text(entry.objective, 4000, true) ||
      !identifier(entry.model_id) ||
      !paths(entry.files)
    )
      invalid()
    return {
      key: entry.key,
      title: entry.title,
      objective: entry.objective,
      model_id: entry.model_id,
      files: [...entry.files],
    }
  })
  if (new Set(workers.map((worker) => worker.key)).size !== 2) invalid()
  return {
    workers: workers as [WorkerDispatchWorkerConfig, WorkerDispatchWorkerConfig],
    parallel: value.parallel as 1 | 2,
    max_output_tokens: value.max_output_tokens,
    call_timeout_seconds: value.call_timeout_seconds,
    minutes: value.minutes,
  }
}

function parseSnapshotWorker(
  value: unknown,
  config: WorkerDispatchWorkerConfig,
  taskFiles: string[],
): WorkerDispatchSnapshotWorker {
  if (
    !object(value, ['key', 'title', 'objective', 'files', 'model', 'input_hash']) ||
    value.key !== config.key ||
    value.title !== config.title ||
    value.objective !== config.objective ||
    !paths(config.files) ||
    !Array.isArray(value.files) ||
    value.files.length !== config.files.length ||
    !hash(value.input_hash)
  )
    invalid()
  const model = parseModel(value.model, config.model_id)
  let total = 0
  const files = value.files.map((entry, index) => {
    if (
      !object(entry, ['path', 'bytes', 'sha256']) ||
      !path(entry.path) ||
      entry.path !== config.files[index] ||
      !taskFiles.includes(entry.path) ||
      !integer(entry.bytes, 0, 32768) ||
      !hash(entry.sha256)
    )
      invalid()
    total += entry.bytes
    return { path: entry.path, bytes: entry.bytes, sha256: entry.sha256 }
  })
  if (total > 65536) invalid()
  return {
    key: config.key,
    title: config.title,
    objective: config.objective,
    files,
    model,
    input_hash: value.input_hash,
  }
}

export function parseWorkerDispatchConfig(value: unknown): WorkerDispatchConfig {
  return parseConfig(value)
}

export function parseWorkerDispatchCandidate(
  value: unknown,
  taskId: string,
  expected?: WorkerDispatchConfig,
): WorkerDispatchCandidate {
  if (
    !object(value, [
      'schema_version',
      'unit',
      'task_id',
      'config',
      'snapshot',
      'candidate_hash',
    ]) ||
    value.schema_version !== 1 ||
    value.unit !== 'worker_dispatch_candidate' ||
    value.task_id !== taskId ||
    !identifier(taskId) ||
    !hash(value.candidate_hash) ||
    !object(value.snapshot, ['task', 'project', 'workers'], ['task_plan_scope'])
  )
    invalid()
  const config = parseConfig(value.config)
  if (expected && JSON.stringify(config) !== JSON.stringify(parseConfig(expected)))
    invalid()
  const task = parseTask(value.snapshot.task, taskId)
  const project = parseProject(value.snapshot.project, task.project_id)
  if (
    !Array.isArray(value.snapshot.workers) ||
    value.snapshot.workers.length !== 2 ||
    (value.snapshot.task_plan_scope !== undefined &&
      parseTaskPlanScope(value.snapshot.task_plan_scope, taskId) === undefined)
  )
    invalid()
  const workers = value.snapshot.workers.map((entry, index) =>
    parseSnapshotWorker(entry, config.workers[index], task.files),
  ) as [WorkerDispatchSnapshotWorker, WorkerDispatchSnapshotWorker]
  const selected = workers.flatMap((worker) => worker.files.map((file) => file.path))
  if (new Set(selected).size > 10) invalid()
  return {
    schema_version: 1,
    unit: 'worker_dispatch_candidate',
    task_id: taskId,
    config,
    snapshot: {
      task,
      project,
      workers,
      ...(value.snapshot.task_plan_scope === undefined
        ? {}
        : {
            task_plan_scope: parseTaskPlanScope(
              value.snapshot.task_plan_scope,
              taskId,
            ),
          }),
    },
    candidate_hash: value.candidate_hash,
  }
}

const attemptStatuses = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'canceled',
  'interrupted',
] as const

function parseAttempt(value: unknown, taskId: string): WorkerDispatchAttempt {
  if (
    !object(value, [
      'id',
      'request_id',
      'task_id',
      'run_id',
      'worker_key',
      'attempt',
      'input_hash',
      'model_id',
      'status',
      'owner_instance_id',
      'agent_id',
      'call_id',
      'artifact_id',
      'error',
      'outcome_unknown',
      'created_at',
      'claimed_at',
      'started_at',
      'ended_at',
    ]) ||
    !identifier(value.id) ||
    !requestId(value.request_id) ||
    value.task_id !== taskId ||
    !identifier(value.run_id) ||
    typeof value.worker_key !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,31}$/.test(value.worker_key) ||
    value.attempt !== 1 ||
    !hash(value.input_hash) ||
    !identifier(value.model_id) ||
    !attemptStatuses.includes(value.status as (typeof attemptStatuses)[number]) ||
    (value.owner_instance_id !== null && !text(value.owner_instance_id, 200, true)) ||
    (value.agent_id !== null && !identifier(value.agent_id)) ||
    (value.call_id !== null && !identifier(value.call_id)) ||
    (value.artifact_id !== null && !identifier(value.artifact_id)) ||
    (value.error !== null && !text(value.error, 2000)) ||
    typeof value.outcome_unknown !== 'boolean' ||
    !timestamp(value.created_at) ||
    (value.claimed_at !== null && !timestamp(value.claimed_at)) ||
    (value.started_at !== null && !timestamp(value.started_at)) ||
    (value.ended_at !== null && !timestamp(value.ended_at))
  )
    invalid()
  if (value.outcome_unknown && value.status === 'succeeded') invalid()
  return value as WorkerDispatchAttempt
}

function parseRun(value: unknown): WorkerDispatchRunRecord {
  const statuses = [
    'queued',
    'running',
    'succeeded',
    'failed',
    'canceled',
    'interrupted',
    'paused',
    'pause_requested',
  ]
  if (
    !object(value, ['id', 'status', 'error', 'outcome_unknown']) ||
    !identifier(value.id) ||
    !statuses.includes(value.status as string) ||
    (value.error !== null && !text(value.error, 2000)) ||
    typeof value.outcome_unknown !== 'boolean' ||
    (value.outcome_unknown && value.status === 'succeeded')
  )
    invalid()
  return value as WorkerDispatchRunRecord
}

export function parseWorkerDispatchJob(
  value: unknown,
  taskId: string,
  expected?: {
    requestId?: string
    candidate?: WorkerDispatchCandidate
    state?: WorkerDispatchJob['state']
  },
): WorkerDispatchJob {
  if (
    !object(value, [
      'schema_version',
      'unit',
      'request_id',
      'task_id',
      'candidate_hash',
      'state',
      'run_id',
      'candidate',
      'created_at',
      'run',
      'workers',
    ]) ||
    value.schema_version !== 1 ||
    value.unit !== 'worker_dispatch_job' ||
    !requestId(value.request_id) ||
    value.task_id !== taskId ||
    !hash(value.candidate_hash) ||
    !['prepared', 'applied', 'discarded'].includes(value.state as string) ||
    (expected?.requestId !== undefined && value.request_id !== expected.requestId) ||
    (expected?.state !== undefined && value.state !== expected.state) ||
    !timestamp(value.created_at) ||
    !Array.isArray(value.workers) ||
    (value.state === 'applied'
      ? value.workers.length !== 2
      : value.workers.length !== 0)
  )
    invalid()
  const candidate = parseWorkerDispatchCandidate(value.candidate, taskId)
  if (
    candidate.candidate_hash !== value.candidate_hash ||
    (expected?.candidate &&
      (candidate.candidate_hash !== expected.candidate.candidate_hash ||
        JSON.stringify(candidate) !==
          JSON.stringify(parseWorkerDispatchCandidate(expected.candidate, taskId))))
  )
    invalid()
  const run =
    value.run === null
      ? null
      : parseRun(value.run)
  if (value.state === 'applied') {
    if (!identifier(value.run_id) || !run || run.id !== value.run_id) invalid()
  } else if (value.run_id !== null || run !== null) invalid()
  const workers =
    value.workers.length === 0
      ? []
      : (value.workers.map((entry) =>
          parseAttempt(entry, taskId),
        ) as [WorkerDispatchAttempt, WorkerDispatchAttempt])
  if (
    workers.length > 0 &&
    (workers.some(
      (worker) =>
        worker.request_id !== value.request_id ||
        worker.run_id !== value.run_id ||
        !candidate.config.workers.some(
          (config) =>
            config.key === worker.worker_key &&
            config.model_id === worker.model_id,
        ) ||
        (candidate !== undefined &&
          !candidate.snapshot.workers.some(
            (snapshot) =>
              snapshot.key === worker.worker_key &&
              snapshot.model.id === worker.model_id &&
              snapshot.input_hash === worker.input_hash,
          )),
    ) ||
      new Set(workers.map((worker) => worker.worker_key)).size !== 2)
  )
    invalid()
  return {
    schema_version: 1,
    unit: 'worker_dispatch_job',
    request_id: value.request_id,
    task_id: taskId,
    candidate_hash: value.candidate_hash,
    state: value.state as WorkerDispatchJob['state'],
    run_id: value.run_id,
    candidate,
    created_at: value.created_at,
    run,
    workers: workers as [] | [
      WorkerDispatchAttempt,
      WorkerDispatchAttempt,
    ],
  }
}

export function parseWorkerDispatchRunProjection(
  value: unknown,
  taskId: string,
  runId: string,
  candidate?: WorkerDispatchCandidate,
): WorkerDispatchRunProjection {
  if (
    !object(value, [
      'schema_version',
      'unit',
      'request_id',
      'task_id',
      'run_id',
      'candidate_hash',
      'outcome_unknown',
      'workers',
    ]) ||
    value.schema_version !== 1 ||
    value.unit !== 'worker_dispatch_run' ||
    !requestId(value.request_id) ||
    value.task_id !== taskId ||
    value.run_id !== runId ||
    !identifier(runId) ||
    !hash(value.candidate_hash) ||
    typeof value.outcome_unknown !== 'boolean' ||
    !Array.isArray(value.workers) ||
    value.workers.length !== 2
  )
    invalid()
  const workers = value.workers.map((entry) =>
    parseAttempt(entry, taskId),
  ) as [WorkerDispatchAttempt, WorkerDispatchAttempt]
  if (
    workers.some(
      (worker) =>
        worker.request_id !== value.request_id ||
        worker.run_id !== runId ||
        (candidate !== undefined &&
          !candidate.config.workers.some(
            (config) =>
              config.key === worker.worker_key &&
              config.model_id === worker.model_id,
          )) ||
        (candidate !== undefined &&
          !candidate.snapshot.workers.some(
            (snapshot) =>
              snapshot.key === worker.worker_key &&
              snapshot.model.id === worker.model_id &&
              snapshot.input_hash === worker.input_hash,
          )),
    ) ||
    new Set(workers.map((worker) => worker.worker_key)).size !== 2
  )
    invalid()
  return value as WorkerDispatchRunProjection
}

const base = (taskId: string, suffix = '') => {
  if (!identifier(taskId)) invalid()
  return `/tasks/${encodeURIComponent(taskId)}/worker-dispatches${suffix}`
}
const jobPath = (taskId: string, id: string, suffix = '') => {
  if (!requestId(id)) invalid()
  return base(taskId, `/${encodeURIComponent(id)}${suffix}`)
}

export async function previewWorkerDispatch(
  task: Task,
  config: WorkerDispatchConfig,
  signal?: AbortSignal,
) {
  const parsed = parseConfig(config)
  if (
    parsed.workers.some((worker) =>
      worker.files.some((file) => !task.files.includes(file)),
    )
  )
    invalid()
  const value = await api<unknown>(base(task.id, '/preview'), {
    method: 'POST',
    body: JSON.stringify(parsed),
    signal,
  })
  signal?.throwIfAborted()
  return parseWorkerDispatchCandidate(value, task.id, parsed)
}

export async function prepareWorkerDispatch(
  task: Task,
  request_id: string,
  preview: WorkerDispatchCandidate,
  signal?: AbortSignal,
) {
  if (!requestId(request_id)) invalid()
  const candidate = parseWorkerDispatchCandidate(preview, task.id)
  const value = await api<unknown>(base(task.id, '/prepare'), {
    method: 'POST',
    body: JSON.stringify({
      ...candidate.config,
      request_id,
      preview_hash: candidate.candidate_hash,
    }),
    signal,
  })
  signal?.throwIfAborted()
  return parseWorkerDispatchJob(value, task.id, {
    requestId: request_id,
    candidate,
    state: 'prepared',
  })
}

export async function fetchWorkerDispatch(
  taskId: string,
  request_id: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(jobPath(taskId, request_id), { signal })
  signal?.throwIfAborted()
  return parseWorkerDispatchJob(value, taskId, { requestId: request_id })
}

export async function fetchPreparedWorkerDispatch(
  taskId: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(base(taskId), { signal })
  signal?.throwIfAborted()
  if (!object(value, ['prepared'])) invalid()
  return {
    prepared:
      value.prepared === null
        ? null
        : parseWorkerDispatchJob(value.prepared, taskId),
  }
}

export async function applyWorkerDispatch(
  taskId: string,
  job: WorkerDispatchJob,
  action: 'execute' | 'discard',
  signal?: AbortSignal,
) {
  const prepared = parseWorkerDispatchJob(job, taskId, { state: 'prepared' })
  const value = await api<unknown>(
    jobPath(taskId, prepared.request_id, `/${action}`),
    {
      method: 'POST',
      body: JSON.stringify({
        candidate_hash: prepared.candidate_hash,
        consent: true,
      }),
      signal,
    },
  )
  signal?.throwIfAborted()
  return parseWorkerDispatchJob(value, taskId, {
    requestId: prepared.request_id,
    candidate: prepared.candidate,
    state: action === 'execute' ? 'applied' : 'discarded',
  })
}
