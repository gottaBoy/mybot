import { api, type Task } from './api'
import { isTaskReadIdentifier } from './task-query'
import { parseTaskPlanScope, type TaskPlanScope } from './task-plan-scope'
import {
  exactQuestionObject as object,
  parseAnswerConfig,
  sameQuestionTask,
  sameQuestionValue as same,
  type AnswerConfig,
  type QuestionResult,
} from './worker-questions'
import type {
  WorkerDispatchFile,
  WorkerDispatchSnapshotWorker,
  WorkerDispatchWorkerConfig,
} from './worker-dispatch'

export type QuestionDispatchConfig = {
  workers: WorkerDispatchWorkerConfig[]
  parallel: 1 | 2
  max_output_tokens: number
  call_timeout_seconds: number
  minutes: number
}
export type DispatchReply = {
  question_id: string
  question_hash: string
  group_request_id: string
  source_run_id: string
  source_attempt_id: string
  source_agent_id: string
  source_call_id: string
  worker_key: string
  question: string
  reason: string
  answer: string
}
export type QuestionDispatchCandidate = {
  schema_version: 1
  unit: 'question_dispatch_candidate'
  task_id: string
  stage: 'initial' | 'answer'
  config: QuestionDispatchConfig
  snapshot: {
    task: Task & { created_at: string }
    project: { id: string; name: string; goal: string; notes: string }
    workers: WorkerDispatchSnapshotWorker[]
    reply: DispatchReply | null
    task_plan_scope?: TaskPlanScope
  }
  candidate_hash: string
}
export type DispatchQuestion = {
  schema_version: 1
  unit: 'dispatch_question'
  id: string
  task_id: string
  group_request_id: string
  question_hash: string
  worker_key: string
  source_run_id: string
  source_attempt_id: string
  source_agent_id: string
  source_call_id: string
  input_hash: string
  model_id: string
  question: string
  reason: string
  state: 'pending' | 'answered' | 'dismissed'
  answer_request_id: string | null
  answer_run_id: string | null
  created_at: string
  answered_at: string | null
  dismissed_at: string | null
}
export type DispatchAttempt = {
  id: string
  request_id: string
  group_request_id: string
  task_id: string
  run_id: string
  worker_key: string
  attempt: 1
  input_hash: string
  model_id: string
  status:
    'queued' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'interrupted'
  owner_instance_id: string | null
  agent_id: string | null
  call_id: string | null
  result: QuestionResult | null
  error: string | null
  outcome_unknown: boolean
  created_at: string
  claimed_at: string | null
  started_at: string | null
  ended_at: string | null
}
export type QuestionDispatchJob = {
  schema_version: 1
  unit: 'question_dispatch_job'
  request_id: string
  group_request_id: string
  task_id: string
  stage: 'initial' | 'answer'
  candidate_hash: string
  state: 'prepared' | 'applied' | 'discarded'
  run_id: string | null
  candidate: QuestionDispatchCandidate
  created_at: string
  run: {
    id: string
    status: string
    error: string | null
    outcome_unknown: boolean
  } | null
  workers: DispatchAttempt[]
}
export type QuestionDispatchRun = {
  schema_version: 1
  unit: 'question_dispatch_run'
  request_id: string
  group_request_id: string
  task_id: string
  run_id: string
  stage: 'initial' | 'answer'
  candidate_hash: string
  outcome_unknown: boolean
  workers: DispatchAttempt[]
}
export type DispatchReport = {
  artifact_id: string
  run_id: string
  agent_id: string
  call_id: string
  model_id: string
  input_hash: string
  decision: 'pending' | 'accepted' | 'changes_requested'
  bytes: number
  sha256: string
}
export type QuestionDispatchGroup = {
  schema_version: 1
  unit: 'question_dispatch_group'
  request_id: string
  task_id: string
  initial_run_id: string
  candidate_hash: string
  outcome_unknown: boolean
  workers: Array<{
    key: string
    title: string
    initial_attempt_id: string
    initial_status: DispatchAttempt['status']
    question: DispatchQuestion | null
    report: DispatchReport | null
  }>
  pending_questions: number
  active_run_ids: string[]
  report_set_hash: string
  all_reports_present: boolean
  all_reports_accepted: boolean
}
export type DispatchQuestionDismissal = {
  schema_version: 1
  unit: 'dispatch_question_dismissal'
  request_id: string
  task_id: string
  group_request_id: string
  question_id: string
  question_hash: string
  state: 'applied'
  created_at: string
}

export const newQuestionDispatchConfig = (): QuestionDispatchConfig => ({
  workers: [
    { key: 'researcher', title: '', objective: '', model_id: '', files: [] },
    { key: 'reviewer', title: '', objective: '', model_id: '', files: [] },
  ],
  parallel: 2,
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
})
export function invalidDispatch(): never {
  throw new Error('question_dispatch_response_invalid')
}
const text = (value: unknown, max: number, nonblank = false): value is string =>
  typeof value === 'string' &&
  [...value].length <= max &&
  (!nonblank || value.trim().length > 0) &&
  !value.includes('\u0000') &&
  !/[\uD800-\uDFFF]/u.test(value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''))
const id = (value: unknown): value is string => isTaskReadIdentifier(value)
const nullableId = (value: unknown) => value === null || id(value)
const requestId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value)
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const key = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max
const timestamp = (value: unknown): value is string =>
  text(value, 80) && value.includes('T') && Number.isFinite(Date.parse(value))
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
const statuses = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'canceled',
  'interrupted',
]
const terminal = (value: unknown) =>
  ['succeeded', 'failed', 'canceled', 'interrupted'].includes(value as string)
const budgetKeys = [
  'max_output_tokens',
  'call_timeout_seconds',
  'minutes',
] as const

export function parseQuestionDispatchConfig(
  value: unknown,
  stage: 'initial' | 'answer' = 'initial',
): QuestionDispatchConfig {
  const record = object(value, ['workers', 'parallel', ...budgetKeys])
  if (
    !Array.isArray(record.workers) ||
    record.workers.length !== (stage === 'initial' ? 2 : 1) ||
    ![1, 2].includes(record.parallel as number) ||
    (stage === 'answer' && record.parallel !== 1) ||
    !integer(record.max_output_tokens, 256, 8192) ||
    !integer(record.call_timeout_seconds, 10, 180) ||
    !integer(record.minutes, 1, 10)
  )
    invalidDispatch()
  for (const entry of record.workers) {
    const worker = object(entry, [
      'key',
      'title',
      'objective',
      'model_id',
      'files',
    ])
    if (
      !key(worker.key) ||
      !text(worker.title, 100, true) ||
      !text(worker.objective, 4000, true) ||
      !id(worker.model_id) ||
      !paths(worker.files)
    )
      invalidDispatch()
  }
  const workers = record.workers as WorkerDispatchWorkerConfig[]
  if (
    new Set(workers.map((worker) => worker.key)).size !== workers.length ||
    new Set(workers.flatMap((worker) => worker.files)).size > 10
  )
    invalidDispatch()
  return record as QuestionDispatchConfig
}
function parseReply(value: unknown): DispatchReply {
  const record = object(value, [
    'question_id',
    'question_hash',
    'group_request_id',
    'source_run_id',
    'source_attempt_id',
    'source_agent_id',
    'source_call_id',
    'worker_key',
    'question',
    'reason',
    'answer',
  ])
  if (
    !id(record.question_id) ||
    !hash(record.question_hash) ||
    !requestId(record.group_request_id) ||
    !id(record.source_run_id) ||
    !id(record.source_attempt_id) ||
    !id(record.source_agent_id) ||
    !id(record.source_call_id) ||
    !key(record.worker_key) ||
    !text(record.question, 2000, true) ||
    !text(record.reason, 1000, true) ||
    !text(record.answer, 4000, true)
  )
    invalidDispatch()
  return record as DispatchReply
}
export function assertDispatchReply(
  reply: DispatchReply,
  question: DispatchQuestion,
) {
  if (
    reply.question_id !== question.id ||
    [
      'question_hash',
      'group_request_id',
      'source_run_id',
      'source_attempt_id',
      'source_agent_id',
      'source_call_id',
      'worker_key',
      'question',
      'reason',
    ].some(
      (field) =>
        reply[field as keyof DispatchReply] !==
        question[field as keyof DispatchQuestion],
    )
  )
    invalidDispatch()
}
export function parseQuestionDispatchCandidate(
  value: unknown,
  taskId: string,
  expected?: {
    config?: QuestionDispatchConfig
    question?: DispatchQuestion
    answer?: AnswerConfig
  },
): QuestionDispatchCandidate {
  const record = object(value, [
    'schema_version',
    'unit',
    'task_id',
    'stage',
    'config',
    'snapshot',
    'candidate_hash',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_dispatch_candidate' ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !['initial', 'answer'].includes(record.stage as string) ||
    !hash(record.candidate_hash)
  )
    invalidDispatch()
  const stage = record.stage as 'initial' | 'answer'
  const config = parseQuestionDispatchConfig(record.config, stage)
  const snapshot = object(
    record.snapshot,
    ['task', 'project', 'workers', 'reply'],
    ['task_plan_scope'],
  )
  const task = object(snapshot.task, [
    'id',
    'project_id',
    'title',
    'goal',
    'acceptance',
    'files',
    'created_at',
  ])
  const project = object(snapshot.project, ['id', 'name', 'goal', 'notes'])
  if (
    task.id !== taskId ||
    !id(task.project_id) ||
    !text(task.title, 160, true) ||
    !text(task.goal, 8000) ||
    !text(task.acceptance, 4000) ||
    !paths(task.files) ||
    !timestamp(task.created_at) ||
    project.id !== task.project_id ||
    !text(project.name, 160, true) ||
    !text(project.goal, 8000) ||
    !text(project.notes, 16000) ||
    !Array.isArray(snapshot.workers) ||
    snapshot.workers.length !== config.workers.length
  )
    invalidDispatch()
  const bank = new Map<string, WorkerDispatchFile>()
  const taskFiles = task.files as string[]
  snapshot.workers.forEach((entry, index) => {
    const worker = object(entry, [
      'key',
      'title',
      'objective',
      'model',
      'files',
      'input_hash',
    ])
    const selected = config.workers[index]
    const model = object(worker.model, [
      'id',
      'name',
      'kind',
      'endpoint',
      'model',
    ])
    if (
      worker.key !== selected.key ||
      worker.title !== selected.title ||
      worker.objective !== selected.objective ||
      !hash(worker.input_hash) ||
      model.id !== selected.model_id ||
      !text(model.name, 160, true) ||
      !['chat_completions', 'codex_cli', 'pi_sdk'].includes(
        model.kind as string,
      ) ||
      !text(model.endpoint, 2000, true) ||
      !text(model.model, 240, true) ||
      !Array.isArray(worker.files) ||
      worker.files.length !== selected.files.length
    )
      invalidDispatch()
    worker.files.forEach((entry, fileIndex) => {
      const file = object(entry, ['path', 'bytes', 'sha256'])
      if (
        file.path !== selected.files[fileIndex] ||
        !taskFiles.includes(file.path as string) ||
        !integer(file.bytes, 0, 32768) ||
        !hash(file.sha256)
      )
        invalidDispatch()
      const prior = bank.get(file.path as string)
      if (prior && !same(prior, file)) invalidDispatch()
      bank.set(file.path as string, file as WorkerDispatchFile)
    })
  })
  if (
    bank.size > 10 ||
    [...bank.values()].reduce((sum, file) => sum + file.bytes, 0) > 65536
  )
    invalidDispatch()
  const workers = snapshot.workers as WorkerDispatchSnapshotWorker[]
  for (const worker of workers)
    if (
      workers.some(
        (other) =>
          other.model.id === worker.model.id &&
          !same(other.model, worker.model),
      )
    )
      invalidDispatch()
  if (
    Object.hasOwn(snapshot, 'task_plan_scope') &&
    !parseTaskPlanScope(snapshot.task_plan_scope, taskId)
  )
    invalidDispatch()
  if (stage === 'initial') {
    if (snapshot.reply !== null || expected?.question || expected?.answer)
      invalidDispatch()
  } else {
    const reply = parseReply(snapshot.reply)
    if (reply.worker_key !== config.workers[0].key) invalidDispatch()
    if (expected?.question) assertDispatchReply(reply, expected.question)
    if (expected?.answer) {
      const answer = parseAnswerConfig(expected.answer)
      if (
        reply.answer !== answer.answer ||
        budgetKeys.some((field) => config[field] !== answer[field])
      )
        invalidDispatch()
    }
  }
  if (
    expected?.config &&
    !same(config, parseQuestionDispatchConfig(expected.config, stage))
  )
    invalidDispatch()
  return record as unknown as QuestionDispatchCandidate
}
export function parseDispatchQuestion(
  value: unknown,
  taskId: string,
  questionId?: string,
): DispatchQuestion {
  const record = object(value, [
    'schema_version',
    'unit',
    'id',
    'task_id',
    'group_request_id',
    'question_hash',
    'worker_key',
    'source_run_id',
    'source_attempt_id',
    'source_agent_id',
    'source_call_id',
    'input_hash',
    'model_id',
    'question',
    'reason',
    'state',
    'answer_request_id',
    'answer_run_id',
    'created_at',
    'answered_at',
    'dismissed_at',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'dispatch_question' ||
    !id(record.id) ||
    (questionId !== undefined && record.id !== questionId) ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !requestId(record.group_request_id) ||
    !hash(record.question_hash) ||
    !key(record.worker_key) ||
    !id(record.source_run_id) ||
    !id(record.source_attempt_id) ||
    !id(record.source_agent_id) ||
    !id(record.source_call_id) ||
    !hash(record.input_hash) ||
    !id(record.model_id) ||
    !text(record.question, 2000, true) ||
    !text(record.reason, 1000, true) ||
    !['pending', 'answered', 'dismissed'].includes(record.state as string) ||
    !timestamp(record.created_at)
  )
    invalidDispatch()
  if (record.state === 'answered') {
    if (
      !requestId(record.answer_request_id) ||
      record.answer_request_id === record.group_request_id ||
      !id(record.answer_run_id) ||
      record.answer_run_id === record.source_run_id ||
      !timestamp(record.answered_at) ||
      record.dismissed_at !== null
    )
      invalidDispatch()
  } else if (
    record.answer_request_id !== null ||
    record.answer_run_id !== null ||
    record.answered_at !== null ||
    (record.state === 'pending'
      ? record.dismissed_at !== null
      : !timestamp(record.dismissed_at))
  )
    invalidDispatch()
  return record as DispatchQuestion
}
export function parseDispatchAttempt(
  value: unknown,
  taskId: string,
  stage: 'initial' | 'answer',
): DispatchAttempt {
  const record = object(value, [
    'id',
    'request_id',
    'group_request_id',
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
    'result',
    'error',
    'outcome_unknown',
    'created_at',
    'claimed_at',
    'started_at',
    'ended_at',
  ])
  if (
    !id(record.id) ||
    !requestId(record.request_id) ||
    !requestId(record.group_request_id) ||
    record.task_id !== taskId ||
    !id(record.run_id) ||
    !key(record.worker_key) ||
    record.attempt !== 1 ||
    !hash(record.input_hash) ||
    !id(record.model_id) ||
    !statuses.includes(record.status as string) ||
    (record.owner_instance_id !== null &&
      !text(record.owner_instance_id, 200, true)) ||
    !nullableId(record.agent_id) ||
    !nullableId(record.call_id) ||
    (record.call_id !== null && record.agent_id === null) ||
    (record.error !== null && !text(record.error, 2000)) ||
    typeof record.outcome_unknown !== 'boolean' ||
    !timestamp(record.created_at) ||
    ['claimed_at', 'started_at', 'ended_at'].some(
      (field) => record[field] !== null && !timestamp(record[field]),
    )
  )
    invalidDispatch()
  if (record.result !== null) {
    const result = record.result as QuestionResult
    if (result?.type === 'question') {
      object(result, ['type', 'question_id'])
      if (stage !== 'initial' || !id(result.question_id)) invalidDispatch()
    } else {
      const report = object(result, ['type', 'artifact_id'])
      if (report.type !== 'report' || !id(report.artifact_id)) invalidDispatch()
    }
    if (
      record.status !== 'succeeded' ||
      record.outcome_unknown ||
      record.call_id === null
    )
      invalidDispatch()
  } else if (record.status === 'succeeded') invalidDispatch()
  if (record.outcome_unknown && record.status === 'succeeded') invalidDispatch()
  return record as DispatchAttempt
}
function assertAttempts(
  workers: DispatchAttempt[],
  request: string,
  group: string,
  run: string,
  candidate: QuestionDispatchCandidate,
) {
  if (workers.length !== candidate.config.workers.length) invalidDispatch()
  workers.forEach((attempt, index) => {
    const snapshot = candidate.snapshot.workers[index]
    if (
      attempt.request_id !== request ||
      attempt.group_request_id !== group ||
      attempt.run_id !== run ||
      attempt.worker_key !== snapshot.key ||
      attempt.model_id !== snapshot.model.id ||
      attempt.input_hash !== snapshot.input_hash
    )
      invalidDispatch()
  })
  for (const field of ['id', 'agent_id', 'call_id'] as const) {
    const ids = workers
      .map((item) => item[field])
      .filter((item) => item !== null)
    if (new Set(ids).size !== ids.length) invalidDispatch()
  }
}
export function parseQuestionDispatchJob(
  value: unknown,
  taskId: string,
  expected?: {
    requestId?: string
    candidate?: QuestionDispatchCandidate
    state?: QuestionDispatchJob['state']
  },
): QuestionDispatchJob {
  const record = object(value, [
    'schema_version',
    'unit',
    'request_id',
    'group_request_id',
    'task_id',
    'stage',
    'candidate_hash',
    'state',
    'run_id',
    'candidate',
    'created_at',
    'run',
    'workers',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_dispatch_job' ||
    record.task_id !== taskId ||
    !requestId(record.request_id) ||
    !requestId(record.group_request_id) ||
    (expected?.requestId !== undefined &&
      record.request_id !== expected.requestId) ||
    !['prepared', 'applied', 'discarded'].includes(record.state as string) ||
    (expected?.state !== undefined && record.state !== expected.state) ||
    !timestamp(record.created_at) ||
    !Array.isArray(record.workers)
  )
    invalidDispatch()
  const candidate = parseQuestionDispatchCandidate(record.candidate, taskId)
  if (
    record.stage !== candidate.stage ||
    record.candidate_hash !== candidate.candidate_hash ||
    (expected?.candidate &&
      !same(
        candidate,
        parseQuestionDispatchCandidate(expected.candidate, taskId),
      )) ||
    (candidate.stage === 'initial'
      ? record.group_request_id !== record.request_id
      : record.group_request_id !==
          candidate.snapshot.reply!.group_request_id ||
        record.request_id === record.group_request_id)
  )
    invalidDispatch()
  if (record.state === 'applied') {
    const run = object(record.run, ['id', 'status', 'error', 'outcome_unknown'])
    if (
      !id(record.run_id) ||
      run.id !== record.run_id ||
      ![...statuses, 'cancel_requested'].includes(run.status as string) ||
      (run.error !== null && !text(run.error, 2000)) ||
      typeof run.outcome_unknown !== 'boolean' ||
      (run.outcome_unknown && run.status === 'succeeded') ||
      candidate.snapshot.reply?.source_run_id === record.run_id
    )
      invalidDispatch()
    const workers = record.workers.map((entry) =>
      parseDispatchAttempt(entry, taskId, candidate.stage),
    )
    assertAttempts(
      workers,
      record.request_id,
      record.group_request_id,
      record.run_id,
      candidate,
    )
    if (
      (workers.some((worker) => worker.outcome_unknown) &&
        !run.outcome_unknown) ||
      (run.status === 'succeeded' &&
        workers.some((worker) => worker.status !== 'succeeded'))
    )
      invalidDispatch()
  } else if (
    record.run !== null ||
    record.run_id !== null ||
    record.workers.length !== 0
  )
    invalidDispatch()
  return record as unknown as QuestionDispatchJob
}
export function parseQuestionDispatchRun(
  value: unknown,
  taskId: string,
  runId: string,
  candidate: QuestionDispatchCandidate,
): QuestionDispatchRun {
  const record = object(value, [
    'schema_version',
    'unit',
    'request_id',
    'group_request_id',
    'task_id',
    'run_id',
    'stage',
    'candidate_hash',
    'outcome_unknown',
    'workers',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_dispatch_run' ||
    !requestId(record.request_id) ||
    !requestId(record.group_request_id) ||
    record.task_id !== taskId ||
    record.run_id !== runId ||
    !id(runId) ||
    record.stage !== candidate.stage ||
    record.candidate_hash !== candidate.candidate_hash ||
    typeof record.outcome_unknown !== 'boolean' ||
    !Array.isArray(record.workers) ||
    (candidate.stage === 'initial'
      ? record.group_request_id !== record.request_id
      : record.group_request_id !==
          candidate.snapshot.reply!.group_request_id ||
        record.request_id === record.group_request_id)
  )
    invalidDispatch()
  const workers = record.workers.map((entry) =>
    parseDispatchAttempt(entry, taskId, candidate.stage),
  )
  assertAttempts(
    workers,
    record.request_id,
    record.group_request_id,
    runId,
    candidate,
  )
  if (
    workers.some((worker) => worker.outcome_unknown) &&
    !record.outcome_unknown
  )
    invalidDispatch()
  return record as unknown as QuestionDispatchRun
}
export function parseQuestionDispatchGroup(
  value: unknown,
  taskId: string,
  groupId?: string,
): QuestionDispatchGroup {
  const record = object(value, [
    'schema_version',
    'unit',
    'request_id',
    'task_id',
    'initial_run_id',
    'candidate_hash',
    'outcome_unknown',
    'workers',
    'pending_questions',
    'active_run_ids',
    'report_set_hash',
    'all_reports_present',
    'all_reports_accepted',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_dispatch_group' ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !requestId(record.request_id) ||
    (groupId !== undefined && record.request_id !== groupId) ||
    !id(record.initial_run_id) ||
    !hash(record.candidate_hash) ||
    !hash(record.report_set_hash) ||
    typeof record.outcome_unknown !== 'boolean' ||
    typeof record.all_reports_present !== 'boolean' ||
    typeof record.all_reports_accepted !== 'boolean' ||
    !integer(record.pending_questions, 0, 2) ||
    !Array.isArray(record.workers) ||
    record.workers.length !== 2 ||
    !Array.isArray(record.active_run_ids) ||
    record.active_run_ids.length > 1 ||
    !record.active_run_ids.every(id) ||
    new Set(record.active_run_ids).size !== record.active_run_ids.length
  )
    invalidDispatch()
  const keys = new Set<string>(),
    attempts = new Set<string>(),
    reports = new Set<string>(),
    questions = new Set<string>()
  let pending = 0
  for (const entry of record.workers) {
    const worker = object(entry, [
      'key',
      'title',
      'initial_attempt_id',
      'initial_status',
      'question',
      'report',
    ])
    if (
      !key(worker.key) ||
      keys.has(worker.key) ||
      !text(worker.title, 100, true) ||
      !id(worker.initial_attempt_id) ||
      attempts.has(worker.initial_attempt_id) ||
      !statuses.includes(worker.initial_status as string)
    )
      invalidDispatch()
    keys.add(worker.key)
    attempts.add(worker.initial_attempt_id)
    const question =
      worker.question === null
        ? null
        : parseDispatchQuestion(worker.question, taskId)
    if (question) {
      if (
        question.group_request_id !== record.request_id ||
        question.worker_key !== worker.key ||
        question.source_run_id !== record.initial_run_id ||
        question.source_attempt_id !== worker.initial_attempt_id ||
        worker.initial_status !== 'succeeded' ||
        questions.has(question.id)
      )
        invalidDispatch()
      questions.add(question.id)
      if (question.state === 'pending') pending++
    }
    if (worker.report !== null) {
      const report = object(worker.report, [
        'artifact_id',
        'run_id',
        'agent_id',
        'call_id',
        'model_id',
        'input_hash',
        'decision',
        'bytes',
        'sha256',
      ])
      if (
        !id(report.artifact_id) ||
        reports.has(report.artifact_id) ||
        !id(report.run_id) ||
        !id(report.agent_id) ||
        !id(report.call_id) ||
        !id(report.model_id) ||
        !hash(report.input_hash) ||
        !hash(report.sha256) ||
        !integer(report.bytes, 1, 32768) ||
        !['pending', 'accepted', 'changes_requested'].includes(
          report.decision as string,
        ) ||
        worker.initial_status !== 'succeeded' ||
        (question
          ? question.state !== 'answered' ||
            report.run_id !== question.answer_run_id ||
            report.model_id !== question.model_id
          : report.run_id !== record.initial_run_id)
      )
        invalidDispatch()
      reports.add(report.artifact_id)
    }
  }
  if (
    pending !== record.pending_questions ||
    (record.all_reports_accepted && !record.all_reports_present) ||
    (record.all_reports_present &&
      (record.outcome_unknown ||
        pending ||
        record.active_run_ids.length ||
        reports.size !== 2 ||
        record.workers.some(
          (worker) =>
            (worker as { initial_status: string }).initial_status !==
            'succeeded',
        ))) ||
    (record.all_reports_accepted &&
      record.workers.some(
        (worker) =>
          (worker as { report: DispatchReport | null }).report?.decision !==
          'accepted',
      )) ||
    (record.all_reports_present &&
      !record.all_reports_accepted &&
      record.workers.every(
        (worker) =>
          (worker as { report: DispatchReport | null }).report?.decision ===
          'accepted',
      ))
  )
    invalidDispatch()
  return record as unknown as QuestionDispatchGroup
}
export function parseDispatchDismissal(
  value: unknown,
  taskId: string,
  request: string,
  question?: DispatchQuestion,
): DispatchQuestionDismissal {
  const record = object(value, [
    'schema_version',
    'unit',
    'request_id',
    'task_id',
    'group_request_id',
    'question_id',
    'question_hash',
    'state',
    'created_at',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'dispatch_question_dismissal' ||
    record.request_id !== request ||
    !requestId(request) ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !requestId(record.group_request_id) ||
    !id(record.question_id) ||
    !hash(record.question_hash) ||
    record.state !== 'applied' ||
    !timestamp(record.created_at) ||
    (question &&
      (record.question_id !== question.id ||
        record.question_hash !== question.question_hash ||
        record.group_request_id !== question.group_request_id))
  )
    invalidDispatch()
  return record as DispatchQuestionDismissal
}
export function assertDispatchQuestionSource(
  question: DispatchQuestion,
  source: QuestionDispatchJob,
  group: QuestionDispatchGroup,
) {
  const index = source.candidate.config.workers.findIndex(
    (worker) => worker.key === question.worker_key,
  )
  const attempt = source.workers[index],
    worker = source.candidate.snapshot.workers[index]
  const member = group.workers[index]
  if (
    source.stage !== 'initial' ||
    source.state !== 'applied' ||
    !source.run ||
    !terminal(source.run.status) ||
    source.run.outcome_unknown ||
    group.outcome_unknown ||
    source.task_id !== question.task_id ||
    source.request_id !== question.group_request_id ||
    source.run_id !== question.source_run_id ||
    !attempt ||
    !worker ||
    attempt.id !== question.source_attempt_id ||
    attempt.agent_id !== question.source_agent_id ||
    attempt.call_id !== question.source_call_id ||
    attempt.status !== 'succeeded' ||
    attempt.outcome_unknown ||
    attempt.result?.type !== 'question' ||
    attempt.result.question_id !== question.id ||
    worker.input_hash !== question.input_hash ||
    worker.model.id !== question.model_id ||
    group.request_id !== source.request_id ||
    group.initial_run_id !== source.run_id ||
    group.candidate_hash !== source.candidate_hash ||
    !member ||
    member.key !== worker.key ||
    member.title !== worker.title ||
    member.initial_attempt_id !== attempt.id ||
    !same(member.question, question)
  )
    invalidDispatch()
}

const taskBase = (taskId: string) => {
  if (!id(taskId)) invalidDispatch()
  return `/tasks/${encodeURIComponent(taskId)}`
}
const jobPath = (taskId: string, request: string, suffix = '') => {
  if (!requestId(request)) invalidDispatch()
  return `${taskBase(taskId)}/question-dispatches/${encodeURIComponent(request)}${suffix}`
}
const questionPath = (taskId: string, questionId: string, suffix = '') => {
  if (!id(questionId)) invalidDispatch()
  return `${taskBase(taskId)}/dispatch-questions/${encodeURIComponent(questionId)}${suffix}`
}
export async function fetchQuestionDispatch(
  taskId: string,
  request: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(jobPath(taskId, request), { signal })
  signal?.throwIfAborted()
  return parseQuestionDispatchJob(value, taskId, { requestId: request })
}
export async function fetchQuestionDispatchGroup(
  taskId: string,
  groupId: string,
  signal?: AbortSignal,
) {
  if (!requestId(groupId)) invalidDispatch()
  const value = await api<unknown>(
    `${taskBase(taskId)}/question-dispatch-groups/${encodeURIComponent(groupId)}`,
    { signal },
  )
  signal?.throwIfAborted()
  return parseQuestionDispatchGroup(value, taskId, groupId)
}
export async function fetchQuestionDispatchState(
  taskId: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(`${taskBase(taskId)}/question-dispatches`, {
    signal,
  })
  signal?.throwIfAborted()
  const record = object(value, ['prepared', 'group'])
  const prepared =
    record.prepared === null
      ? null
      : parseQuestionDispatchJob(record.prepared, taskId)
  const group =
    record.group === null
      ? null
      : parseQuestionDispatchGroup(record.group, taskId)
  if (
    prepared &&
    prepared.state !== 'prepared' &&
    !(prepared.state === 'applied' && prepared.run?.outcome_unknown)
  )
    invalidDispatch()
  if (
    prepared?.stage === 'answer' &&
    (!group || group.request_id !== prepared.group_request_id)
  )
    invalidDispatch()
  return { prepared, group }
}
export async function fetchDispatchQuestion(
  taskId: string,
  questionId: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(questionPath(taskId, questionId), { signal })
  signal?.throwIfAborted()
  return parseDispatchQuestion(value, taskId, questionId)
}
export async function previewQuestionDispatch(
  task: Task,
  config: QuestionDispatchConfig,
  signal?: AbortSignal,
) {
  const parsed = parseQuestionDispatchConfig(config)
  if (
    parsed.workers.some((worker) =>
      worker.files.some((file) => !task.files.includes(file)),
    )
  )
    invalidDispatch()
  const value = await api<unknown>(
    `${taskBase(task.id)}/question-dispatches/preview`,
    {
      method: 'POST',
      body: JSON.stringify(parsed),
      signal,
    },
  )
  signal?.throwIfAborted()
  const candidate = parseQuestionDispatchCandidate(value, task.id, {
    config: parsed,
  })
  if (
    candidate.stage !== 'initial' ||
    !sameQuestionTask(candidate.snapshot.task, task)
  )
    invalidDispatch()
  return candidate
}
export async function previewDispatchAnswer(
  task: Task,
  question: DispatchQuestion,
  config: AnswerConfig,
  source: QuestionDispatchCandidate,
  signal?: AbortSignal,
) {
  const parsed = parseAnswerConfig(config)
  if (question.task_id !== task.id || question.state !== 'pending')
    invalidDispatch()
  const value = await api<unknown>(
    questionPath(task.id, question.id, '/preview-answer'),
    {
      method: 'POST',
      body: JSON.stringify(parsed),
      signal,
    },
  )
  signal?.throwIfAborted()
  const candidate = parseQuestionDispatchCandidate(value, task.id, {
    question,
    answer: parsed,
  })
  const selected = source.config.workers.find(
    (worker) => worker.key === question.worker_key,
  )
  const frozen = source.snapshot.workers.find(
    (worker) => worker.key === question.worker_key,
  )
  const answerWorker = candidate.snapshot.workers[0]
  if (
    source.stage !== 'initial' ||
    candidate.stage !== 'answer' ||
    !sameQuestionTask(candidate.snapshot.task, task) ||
    !same(candidate.snapshot.project, source.snapshot.project) ||
    !same(candidate.config.workers[0], selected) ||
    !frozen ||
    !same(answerWorker.model, frozen.model) ||
    !same(answerWorker.files, frozen.files)
  )
    invalidDispatch()
  return candidate
}
export async function prepareQuestionDispatch(
  task: Task,
  request: string,
  preview: QuestionDispatchCandidate,
  signal?: AbortSignal,
) {
  if (!requestId(request)) invalidDispatch()
  const candidate = parseQuestionDispatchCandidate(preview, task.id)
  if (!sameQuestionTask(candidate.snapshot.task, task)) invalidDispatch()
  const reply = candidate.snapshot.reply
  const input =
    candidate.stage === 'initial'
      ? candidate.config
      : {
          answer: reply!.answer,
          max_output_tokens: candidate.config.max_output_tokens,
          call_timeout_seconds: candidate.config.call_timeout_seconds,
          minutes: candidate.config.minutes,
        }
  const value = await api<unknown>(
    candidate.stage === 'initial'
      ? `${taskBase(task.id)}/question-dispatches/prepare`
      : questionPath(task.id, reply!.question_id, '/prepare-answer'),
    {
      method: 'POST',
      body: JSON.stringify({
        ...input,
        request_id: request,
        preview_hash: candidate.candidate_hash,
      }),
      signal,
    },
  )
  signal?.throwIfAborted()
  return parseQuestionDispatchJob(value, task.id, {
    requestId: request,
    candidate,
    state: 'prepared',
  })
}
export async function applyQuestionDispatch(
  taskId: string,
  job: QuestionDispatchJob,
  action: 'execute' | 'discard',
  signal?: AbortSignal,
) {
  const prepared = parseQuestionDispatchJob(job, taskId, { state: 'prepared' })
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
  return parseQuestionDispatchJob(value, taskId, {
    requestId: prepared.request_id,
    candidate: prepared.candidate,
    state: action === 'execute' ? 'applied' : 'discarded',
  })
}
export async function dismissDispatchQuestion(
  question: DispatchQuestion,
  request: string,
  signal?: AbortSignal,
) {
  parseDispatchQuestion(question, question.task_id, question.id)
  if (!requestId(request) || question.state !== 'pending') invalidDispatch()
  const value = await api<unknown>(
    questionPath(question.task_id, question.id, '/dismiss'),
    {
      method: 'POST',
      body: JSON.stringify({
        request_id: request,
        question_hash: question.question_hash,
        consent: true,
      }),
      signal,
    },
  )
  signal?.throwIfAborted()
  return parseDispatchDismissal(value, question.task_id, request, question)
}
export async function fetchDispatchDismissal(
  taskId: string,
  request: string,
  signal?: AbortSignal,
) {
  if (!requestId(request)) invalidDispatch()
  const value = await api<unknown>(
    `${taskBase(taskId)}/dispatch-question-dismissals/${encodeURIComponent(request)}`,
    { signal },
  )
  signal?.throwIfAborted()
  return parseDispatchDismissal(value, taskId, request)
}
