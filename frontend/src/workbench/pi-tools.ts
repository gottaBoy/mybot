import { api, type Task } from './api'
import { isTaskReadIdentifier } from './task-query'
import { parseTaskPlanScope, type TaskPlanScope } from './task-plan-scope'

export const piToolNames = [
  'read_selected_file',
  'search_selected_text',
] as const
export type PiToolConfig = {
  model_id: string
  files: string[]
  max_calls: number
  max_tool_calls: number
  max_tool_result_bytes: number
  max_output_tokens: number
  call_timeout_seconds: number
  minutes: number
}
export const newPiToolConfig = (): PiToolConfig => ({
  model_id: '',
  files: [],
  max_calls: 4,
  max_tool_calls: 8,
  max_tool_result_bytes: 65536,
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
})
export type PiToolSnapshot = {
  task: Task
  project: { id: string; name: string; goal: string; notes: string }
  files: Array<{ path: string; bytes: number; sha256: string }>
  model: {
    id: string
    name: string
    kind: 'pi_sdk'
    endpoint: string
    model: string
  }
  toolset: {
    id: 'pi-tool-v1'
    version: 1
    tools: (typeof piToolNames)[number][]
  }
  task_plan_scope?: TaskPlanScope
}
export type PiToolCandidate = {
  schema_version: 1
  unit: 'pi_tool_candidate'
  task_id: string
  config: PiToolConfig
  snapshot: PiToolSnapshot
  candidate_hash: string
}
export type PiToolRunRecord = {
  id: string
  status: string
  error: string | null
  outcome_unknown: boolean
}
export type PiToolJob = {
  schema_version: 1
  unit: 'pi_tool_job'
  request_id: string
  task_id: string
  candidate_hash: string
  state: 'prepared' | 'applied' | 'discarded'
  run_id: string | null
  candidate: PiToolCandidate
  created_at: string
  run: PiToolRunRecord | null
}
export type PiToolAudit = {
  call_id: string
  toolset_id: 'pi-tool-v1'
  sequence: number
  tool_call_id: string
  tool_name: string
  candidate_hash: string
  snapshot_hash: string
  arguments_sha256: string
  status: 'started' | 'succeeded' | 'rejected' | 'failed'
  output_bytes: number
  error_code: string | null
}
export class PiToolResponseError extends Error {
  constructor() {
    super('pi_tool_response_invalid')
  }
}
function invalid(): never {
  throw new PiToolResponseError()
}
const object = (
  value: unknown,
  keys: string[],
  optional: string[] = [],
): value is Record<string, unknown> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Reflect.ownKeys(value).length ===
    keys.length + optional.filter((key) => Object.hasOwn(value, key)).length &&
  keys.every((key) => Object.hasOwn(value, key)) &&
  Reflect.ownKeys(value).every(
    (key) =>
      typeof key === 'string' && (keys.includes(key) || optional.includes(key)),
  )
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  [...value].length <= max &&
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
const path = (value: unknown): value is string =>
  text(value, 400) &&
  Boolean(value) &&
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
export function parsePiToolConfig(value: unknown): PiToolConfig {
  if (
    !object(value, [
      'model_id',
      'files',
      'max_calls',
      'max_tool_calls',
      'max_tool_result_bytes',
      'max_output_tokens',
      'call_timeout_seconds',
      'minutes',
    ]) ||
    !isTaskReadIdentifier(value.model_id) ||
    !paths(value.files) ||
    !integer(value.max_calls, 2, 8) ||
    !integer(value.max_tool_calls, 1, 16) ||
    !integer(value.max_tool_result_bytes, 256, 65536) ||
    !integer(value.max_output_tokens, 256, 8192) ||
    !integer(value.call_timeout_seconds, 10, 180) ||
    !integer(value.minutes, 1, 10)
  )
    invalid()
  return {
    model_id: value.model_id,
    files: [...value.files],
    max_calls: value.max_calls,
    max_tool_calls: value.max_tool_calls,
    max_tool_result_bytes: value.max_tool_result_bytes,
    max_output_tokens: value.max_output_tokens,
    call_timeout_seconds: value.call_timeout_seconds,
    minutes: value.minutes,
  }
}
export function samePiToolConfig(a: PiToolConfig, b: PiToolConfig) {
  return (
    JSON.stringify(parsePiToolConfig(a)) ===
    JSON.stringify(parsePiToolConfig(b))
  )
}
export function parsePiToolCandidate(
  value: unknown,
  taskId: string,
  expected?: PiToolConfig,
): PiToolCandidate {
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
    value.unit !== 'pi_tool_candidate' ||
    !isTaskReadIdentifier(taskId) ||
    value.task_id !== taskId ||
    !hash(value.candidate_hash) ||
    !object(
      value.snapshot,
      ['task', 'project', 'files', 'model', 'toolset'],
      ['task_plan_scope'],
    )
  )
    invalid()
  const config = parsePiToolConfig(value.config)
  const snapshot = value.snapshot
  const task = snapshot.task
  const project = snapshot.project
  const model = snapshot.model
  const toolset = snapshot.toolset
  if (
    (expected && !samePiToolConfig(config, expected)) ||
    !object(task, [
      'id',
      'project_id',
      'title',
      'goal',
      'acceptance',
      'files',
      'created_at',
    ]) ||
    task.id !== taskId ||
    !isTaskReadIdentifier(task.project_id) ||
    !text(task.title, 160) ||
    !task.title ||
    !text(task.goal, 8000) ||
    !text(task.acceptance, 4000) ||
    !Array.isArray(task.files) ||
    !task.files.every(path) ||
    new Set(task.files).size !== task.files.length ||
    !timestamp(task.created_at) ||
    !object(project, ['id', 'name', 'goal', 'notes']) ||
    project.id !== task.project_id ||
    !text(project.name, 160) ||
    !text(project.goal, 8000) ||
    !text(project.notes, 16000) ||
    !object(model, ['id', 'name', 'kind', 'endpoint', 'model']) ||
    model.id !== config.model_id ||
    model.kind !== 'pi_sdk' ||
    !text(model.name, 160) ||
    !text(model.endpoint, 2000) ||
    !text(model.model, 240) ||
    !object(toolset, ['id', 'version', 'tools']) ||
    toolset.id !== 'pi-tool-v1' ||
    toolset.version !== 1 ||
    !Array.isArray(toolset.tools) ||
    JSON.stringify(toolset.tools) !== JSON.stringify(piToolNames) ||
    !Array.isArray(snapshot.files) ||
    snapshot.files.length !== config.files.length
  )
    invalid()
  let total = 0
  const taskFiles = task.files as string[]
  const files = snapshot.files.map((file, index) => {
    if (
      !object(file, ['path', 'bytes', 'sha256']) ||
      !path(file.path) ||
      file.path !== config.files[index] ||
      !taskFiles.includes(file.path) ||
      !integer(file.bytes, 0, 32768) ||
      !hash(file.sha256)
    )
      invalid()
    total += file.bytes
    return { path: file.path, bytes: file.bytes, sha256: file.sha256 }
  })
  if (total > 65536) invalid()
  return {
    schema_version: 1,
    unit: 'pi_tool_candidate',
    task_id: taskId,
    config,
    candidate_hash: value.candidate_hash,
    snapshot: {
      task: {
        id: taskId,
        project_id: task.project_id,
        title: task.title,
        goal: task.goal,
        acceptance: task.acceptance,
        files: [...taskFiles],
        created_at: task.created_at,
      },
      project: {
        id: project.id as string,
        name: project.name,
        goal: project.goal,
        notes: project.notes,
      },
      model: {
        id: model.id as string,
        name: model.name,
        kind: 'pi_sdk',
        endpoint: model.endpoint,
        model: model.model,
      },
      toolset: { id: 'pi-tool-v1', version: 1, tools: [...piToolNames] },
      files,
      ...(Object.hasOwn(snapshot, 'task_plan_scope')
        ? {
            task_plan_scope: parseTaskPlanScope(
              snapshot.task_plan_scope,
              taskId,
            ),
          }
        : {}),
    },
  }
}
const runStatuses = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'canceled',
  'interrupted',
]
export function parsePiToolJob(
  value: unknown,
  taskId: string,
  expected?: {
    requestId?: string
    candidate?: PiToolCandidate
    state?: PiToolJob['state']
  },
): PiToolJob {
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
    ]) ||
    value.schema_version !== 1 ||
    value.unit !== 'pi_tool_job' ||
    !requestId(value.request_id) ||
    value.task_id !== taskId ||
    !hash(value.candidate_hash) ||
    !timestamp(value.created_at) ||
    !['prepared', 'applied', 'discarded'].includes(value.state as string) ||
    (expected?.requestId !== undefined &&
      value.request_id !== expected.requestId) ||
    (expected?.state !== undefined && value.state !== expected.state)
  )
    invalid()
  const candidate = parsePiToolCandidate(value.candidate, taskId)
  if (
    value.candidate_hash !== candidate.candidate_hash ||
    (expected?.candidate &&
      (candidate.candidate_hash !== expected.candidate.candidate_hash ||
        JSON.stringify(candidate) !==
          JSON.stringify(parsePiToolCandidate(expected.candidate, taskId))))
  )
    invalid()
  if (value.state === 'applied') {
    if (
      !isTaskReadIdentifier(value.run_id) ||
      !object(value.run, ['id', 'status', 'error', 'outcome_unknown']) ||
      value.run.id !== value.run_id ||
      !runStatuses.includes(value.run.status as string) ||
      (value.run.error !== null && !text(value.run.error, 2000)) ||
      typeof value.run.outcome_unknown !== 'boolean' ||
      (value.run.outcome_unknown && value.run.status === 'succeeded')
    )
      invalid()
  } else if (value.run_id !== null || value.run !== null) invalid()
  return { ...value, candidate } as PiToolJob
}
export function recordedPiToolCandidate(
  context: { mode?: string; pi_tools?: unknown },
  taskId: string,
): PiToolCandidate | undefined {
  if (context.mode !== 'pi-tools-v1') {
    if (Object.hasOwn(context, 'pi_tools')) invalid()
    return undefined
  }
  if (!object(context.pi_tools, ['candidate_hash', 'config', 'snapshot']))
    invalid()
  return parsePiToolCandidate(
    {
      schema_version: 1,
      unit: 'pi_tool_candidate',
      task_id: taskId,
      ...context.pi_tools,
    },
    taskId,
  )
}
export function parsePiToolAudit(
  value: unknown,
  kind: string,
  candidateHash: string,
  callIds: string[],
): PiToolAudit {
  if (
    !object(value, [
      'call_id',
      'toolset_id',
      'sequence',
      'tool_call_id',
      'tool_name',
      'candidate_hash',
      'snapshot_hash',
      'arguments_sha256',
      'status',
      'output_bytes',
      'error_code',
    ]) ||
    !isTaskReadIdentifier(value.call_id) ||
    !callIds.includes(value.call_id) ||
    value.toolset_id !== 'pi-tool-v1' ||
    !integer(value.sequence, 1, 17) ||
    !text(value.tool_call_id, 160) ||
    !value.tool_call_id ||
    /[\u0000-\u001f]/.test(value.tool_call_id) ||
    !text(value.tool_name, 80) ||
    !/^[A-Za-z][A-Za-z0-9_]*$/.test(value.tool_name) ||
    !hash(value.candidate_hash) ||
    value.candidate_hash !== candidateHash ||
    !hash(value.snapshot_hash) ||
    !hash(value.arguments_sha256) ||
    !integer(value.output_bytes, 0, 65536) ||
    (value.error_code !== null &&
      (!text(value.error_code, 160) ||
        !/^[a-z][a-z0-9_]*$/.test(value.error_code))) ||
    (kind === 'pi_tool.started'
      ? value.status !== 'started' ||
        value.output_bytes !== 0 ||
        value.error_code !== null
      : kind !== 'pi_tool.completed' ||
        !['succeeded', 'rejected', 'failed'].includes(
          value.status as string,
        )) ||
    (value.status === 'succeeded' &&
      (value.error_code !== null ||
        !piToolNames.includes(value.tool_name as (typeof piToolNames)[number])))
  )
    invalid()
  return value as PiToolAudit
}
const base = (taskId: string, suffix = '') => {
  if (!isTaskReadIdentifier(taskId)) invalid()
  return `/tasks/${encodeURIComponent(taskId)}/pi-tools${suffix}`
}
const jobPath = (taskId: string, id: string, suffix = '') => {
  if (!requestId(id)) invalid()
  return base(taskId, `/${encodeURIComponent(id)}${suffix}`)
}
export async function previewPiToolRun(
  task: Task,
  config: PiToolConfig,
  signal?: AbortSignal,
) {
  const parsed = parsePiToolConfig(config)
  if (!parsed.files.every((file) => task.files.includes(file))) invalid()
  const value = await api<unknown>(base(task.id, '/preview'), {
    method: 'POST',
    body: JSON.stringify(parsed),
    signal,
  })
  signal?.throwIfAborted()
  const candidate = parsePiToolCandidate(value, task.id, parsed)
  if (!samePiToolTask(candidate.snapshot.task, task)) invalid()
  return candidate
}
export function samePiToolTask(a: Task, b: Task) {
  return (
    ['id', 'project_id', 'title', 'goal', 'acceptance', 'created_at'].every(
      (key) => a[key as keyof Task] === b[key as keyof Task],
    ) && JSON.stringify(a.files) === JSON.stringify(b.files)
  )
}
export async function preparePiToolRun(
  task: Task,
  request_id: string,
  preview: PiToolCandidate,
  signal?: AbortSignal,
) {
  if (!requestId(request_id)) invalid()
  const candidate = parsePiToolCandidate(preview, task.id)
  if (!samePiToolTask(candidate.snapshot.task, task)) invalid()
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
  return parsePiToolJob(value, task.id, {
    requestId: request_id,
    candidate,
    state: 'prepared',
  })
}
export async function fetchPiToolRun(
  taskId: string,
  id: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(jobPath(taskId, id), { signal })
  signal?.throwIfAborted()
  return parsePiToolJob(value, taskId, { requestId: id })
}
export async function fetchPreparedPiToolRun(
  taskId: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(base(taskId), { signal })
  signal?.throwIfAborted()
  if (!object(value, ['prepared'])) invalid()
  const job =
    value.prepared === null ? null : parsePiToolJob(value.prepared, taskId)
  if (
    job &&
    job.state !== 'prepared' &&
    !(job.state === 'applied' && job.run?.outcome_unknown)
  )
    invalid()
  return job
}
export async function applyPiToolRun(
  taskId: string,
  job: PiToolJob,
  action: 'execute' | 'discard',
  signal?: AbortSignal,
) {
  const prepared = parsePiToolJob(job, taskId, { state: 'prepared' })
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
  return parsePiToolJob(value, taskId, {
    requestId: prepared.request_id,
    candidate: prepared.candidate,
    state: action === 'execute' ? 'applied' : 'discarded',
  })
}
