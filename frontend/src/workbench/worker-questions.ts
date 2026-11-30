import { api, type Task } from './api'
import { isTaskReadIdentifier } from './task-query'
import { parseTaskPlanScope, type TaskPlanScope } from './task-plan-scope'

export type QuestionConfig = {
  title: string
  objective: string
  model_id: string
  files: string[]
  max_output_tokens: number
  call_timeout_seconds: number
  minutes: number
}
export type AnswerConfig = Pick<
  QuestionConfig,
  'max_output_tokens' | 'call_timeout_seconds' | 'minutes'
> & { answer: string }
export const newQuestionConfig = (): QuestionConfig => ({
  title: '',
  objective: '',
  model_id: '',
  files: [],
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
})
export const newAnswerConfig = (): AnswerConfig => ({
  answer: '',
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
})
export type QuestionReply = {
  question_id: string
  question_hash: string
  source_request_id: string
  source_run_id: string
  source_agent_id: string
  source_call_id: string
  question: string
  reason: string
  answer: string
}
export type QuestionCandidate = {
  schema_version: 1
  unit: 'question_run_candidate'
  task_id: string
  stage: 'initial' | 'answer'
  config: QuestionConfig
  snapshot: {
    task: Task & { created_at: string }
    project: { id: string; name: string; goal: string; notes: string }
    model: {
      id: string
      name: string
      kind: 'chat_completions' | 'codex_cli' | 'pi_sdk'
      endpoint: string
      model: string
    }
    files: Array<{ path: string; bytes: number; sha256: string }>
    input_hash: string
    reply: QuestionReply | null
    task_plan_scope?: TaskPlanScope
  }
  candidate_hash: string
}
export type WorkerQuestion = {
  schema_version: 1
  unit: 'worker_question'
  id: string
  task_id: string
  question_hash: string
  source_request_id: string
  source_run_id: string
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
export type QuestionResult =
  | { type: 'question'; question_id: string }
  | { type: 'report'; artifact_id: string }
export type QuestionJob = {
  schema_version: 1
  unit: 'question_run_job'
  request_id: string
  task_id: string
  stage: 'initial' | 'answer'
  candidate_hash: string
  state: 'prepared' | 'applied' | 'discarded'
  run_id: string | null
  candidate: QuestionCandidate
  created_at: string
  agent_id: string | null
  call_id: string | null
  result: QuestionResult | null
  run: {
    id: string
    status: string
    error: string | null
    outcome_unknown: boolean
  } | null
}
export type QuestionRun = {
  schema_version: 1
  unit: 'question_run'
  request_id: string
  task_id: string
  run_id: string
  stage: 'initial' | 'answer'
  candidate_hash: string
  input_hash: string
  outcome_unknown: boolean
  agent_id: string | null
  call_id: string | null
  result: QuestionResult | null
  question: WorkerQuestion | null
}
export type QuestionDismissal = {
  schema_version: 1
  unit: 'worker_question_dismissal'
  request_id: string
  task_id: string
  question_id: string
  question_hash: string
  state: 'applied'
  created_at: string
}

export function invalidQuestion(): never {
  throw new Error('worker_question_response_invalid')
}
export function exactQuestionObject(
  value: unknown,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalidQuestion()
  const record = value as Record<string, unknown>
  if (
    required.some((key) => !Object.hasOwn(record, key)) ||
    Object.keys(record).some(
      (key) => !required.includes(key) && !optional.includes(key),
    )
  )
    invalidQuestion()
  return record
}
const text = (value: unknown, max: number, nonblank = false): value is string =>
  typeof value === 'string' &&
  [...value].length <= max &&
  (!nonblank || value.trim().length > 0) &&
  !value.includes('\u0000') &&
  !/[\uD800-\uDFFF]/u.test(value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''))
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const id = (value: unknown): value is string => isTaskReadIdentifier(value)
const requestId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value)
const nullableId = (value: unknown) => value === null || id(value)
const timestamp = (value: unknown): value is string =>
  text(value, 80) && value.includes('T') && Number.isFinite(Date.parse(value))
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max
const filePath = (value: unknown): value is string =>
  text(value, 400, true) &&
  value.trim() === value &&
  !value.startsWith('/') &&
  !value.includes('\\') &&
  !/[\u0000-\u001f]/.test(value) &&
  !value.split('/').some((part) => !part || part === '.' || part === '..')
const files = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 10 &&
  value.every(filePath) &&
  new Set(value).size === value.length
const budgets = (value: Record<string, unknown>) =>
  integer(value.max_output_tokens, 256, 8192) &&
  integer(value.call_timeout_seconds, 10, 180) &&
  integer(value.minutes, 1, 10)
const budgetKeys = ['max_output_tokens', 'call_timeout_seconds', 'minutes']
export const sameQuestionTask = (left: Task, right: Task) =>
  ['id', 'project_id', 'title', 'goal', 'acceptance', 'created_at'].every(
    (key) => left[key as keyof Task] === right[key as keyof Task],
  ) && JSON.stringify(left.files) === JSON.stringify(right.files)
export function sameQuestionValue(left: unknown, right: unknown): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, canonical(item)]),
          )
        : value
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

export function parseQuestionConfig(value: unknown): QuestionConfig {
  const record = exactQuestionObject(value, [
    'title',
    'objective',
    'model_id',
    'files',
    ...budgetKeys,
  ])
  if (
    !text(record.title, 100, true) ||
    record.title.trim() !== record.title ||
    !text(record.objective, 4000, true) ||
    record.objective.trim() !== record.objective ||
    !id(record.model_id) ||
    !files(record.files) ||
    !budgets(record)
  )
    invalidQuestion()
  return record as QuestionConfig
}
export function parseAnswerConfig(value: unknown): AnswerConfig {
  const record = exactQuestionObject(value, ['answer', ...budgetKeys])
  if (!text(record.answer, 4000, true) || !budgets(record)) invalidQuestion()
  return record as AnswerConfig
}
function parseReply(value: unknown): QuestionReply {
  const record = exactQuestionObject(value, [
    'question_id',
    'question_hash',
    'source_request_id',
    'source_run_id',
    'source_agent_id',
    'source_call_id',
    'question',
    'reason',
    'answer',
  ])
  if (
    !id(record.question_id) ||
    !hash(record.question_hash) ||
    !requestId(record.source_request_id) ||
    !id(record.source_run_id) ||
    !id(record.source_agent_id) ||
    !id(record.source_call_id) ||
    !text(record.question, 2000, true) ||
    !text(record.reason, 1000, true) ||
    !text(record.answer, 4000, true)
  )
    invalidQuestion()
  return record as QuestionReply
}
export function parseQuestionCandidate(
  value: unknown,
  taskId: string,
  expected?: {
    config?: QuestionConfig
    question?: WorkerQuestion
    answer?: AnswerConfig
  },
): QuestionCandidate {
  const record = exactQuestionObject(value, [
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
    record.unit !== 'question_run_candidate' ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !['initial', 'answer'].includes(record.stage as string) ||
    !hash(record.candidate_hash)
  )
    invalidQuestion()
  const config = parseQuestionConfig(record.config)
  const snapshot = exactQuestionObject(
    record.snapshot,
    ['task', 'project', 'model', 'files', 'input_hash', 'reply'],
    ['task_plan_scope'],
  )
  const task = exactQuestionObject(snapshot.task, [
    'id',
    'project_id',
    'title',
    'goal',
    'acceptance',
    'files',
    'created_at',
  ])
  const project = exactQuestionObject(snapshot.project, [
    'id',
    'name',
    'goal',
    'notes',
  ])
  const model = exactQuestionObject(snapshot.model, [
    'id',
    'name',
    'kind',
    'endpoint',
    'model',
  ])
  if (
    task.id !== taskId ||
    !id(task.project_id) ||
    !text(task.title, 160, true) ||
    !text(task.goal, 8000) ||
    !text(task.acceptance, 4000) ||
    !files(task.files) ||
    !timestamp(task.created_at) ||
    project.id !== task.project_id ||
    !text(project.name, 160, true) ||
    !text(project.goal, 8000) ||
    !text(project.notes, 16000) ||
    model.id !== config.model_id ||
    !text(model.name, 160, true) ||
    !['chat_completions', 'codex_cli', 'pi_sdk'].includes(
      model.kind as string,
    ) ||
    !text(model.endpoint, 2000, true) ||
    !text(model.model, 240, true) ||
    !hash(snapshot.input_hash) ||
    !Array.isArray(snapshot.files) ||
    snapshot.files.length !== config.files.length
  )
    invalidQuestion()
  let total = 0
  const taskFiles = task.files
  snapshot.files.forEach((entry, index) => {
    const manifest = exactQuestionObject(entry, ['path', 'bytes', 'sha256'])
    if (
      manifest.path !== config.files[index] ||
      !taskFiles.includes(manifest.path as string) ||
      !integer(manifest.bytes, 0, 32768) ||
      !hash(manifest.sha256)
    )
      invalidQuestion()
    total += manifest.bytes
  })
  if (total > 65536) invalidQuestion()
  if (Object.hasOwn(snapshot, 'task_plan_scope')) {
    if (!parseTaskPlanScope(snapshot.task_plan_scope, taskId)) invalidQuestion()
  }
  if (record.stage === 'initial') {
    if (snapshot.reply !== null || expected?.question || expected?.answer)
      invalidQuestion()
  } else {
    const reply = parseReply(snapshot.reply)
    if (expected?.question) assertQuestionReply(reply, expected.question)
    if (expected?.answer) {
      const answer = parseAnswerConfig(expected.answer)
      if (
        reply.answer !== answer.answer ||
        budgetKeys.some(
          (key) =>
            config[key as keyof QuestionConfig] !==
            answer[key as keyof AnswerConfig],
        )
      )
        invalidQuestion()
    }
  }
  if (
    expected?.config &&
    !sameQuestionValue(config, parseQuestionConfig(expected.config))
  )
    invalidQuestion()
  return record as unknown as QuestionCandidate
}
export function parseWorkerQuestion(
  value: unknown,
  taskId: string,
  questionId?: string,
): WorkerQuestion {
  const record = exactQuestionObject(value, [
    'schema_version',
    'unit',
    'id',
    'task_id',
    'question_hash',
    'source_request_id',
    'source_run_id',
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
    record.unit !== 'worker_question' ||
    !id(record.id) ||
    (questionId !== undefined && record.id !== questionId) ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !hash(record.question_hash) ||
    !requestId(record.source_request_id) ||
    !id(record.source_run_id) ||
    !id(record.source_agent_id) ||
    !id(record.source_call_id) ||
    !hash(record.input_hash) ||
    !id(record.model_id) ||
    !text(record.question, 2000, true) ||
    !text(record.reason, 1000, true) ||
    !['pending', 'answered', 'dismissed'].includes(record.state as string) ||
    !timestamp(record.created_at) ||
    (record.answered_at !== null && !timestamp(record.answered_at)) ||
    (record.dismissed_at !== null && !timestamp(record.dismissed_at))
  )
    invalidQuestion()
  if (record.state === 'answered') {
    if (
      !requestId(record.answer_request_id) ||
      !id(record.answer_run_id) ||
      !timestamp(record.answered_at) ||
      record.dismissed_at !== null ||
      record.answer_request_id === record.source_request_id ||
      record.answer_run_id === record.source_run_id
    )
      invalidQuestion()
  } else if (
    record.answer_request_id !== null ||
    record.answer_run_id !== null ||
    record.answered_at !== null ||
    (record.state === 'pending'
      ? record.dismissed_at !== null
      : !timestamp(record.dismissed_at))
  )
    invalidQuestion()
  return record as WorkerQuestion
}
export function assertQuestionReply(
  reply: QuestionReply,
  question: WorkerQuestion,
) {
  if (
    reply.question_id !== question.id ||
    [
      'question_hash',
      'source_request_id',
      'source_run_id',
      'source_agent_id',
      'source_call_id',
      'question',
      'reason',
    ].some(
      (key) =>
        reply[key as keyof QuestionReply] !==
        question[key as keyof WorkerQuestion],
    )
  )
    invalidQuestion()
}
function parseResult(value: unknown, stage: unknown): QuestionResult | null {
  if (value === null) return null
  if (!value || typeof value !== 'object') invalidQuestion()
  if ((value as { type?: unknown }).type === 'question') {
    const result = exactQuestionObject(value, ['type', 'question_id'])
    if (stage !== 'initial' || !id(result.question_id)) invalidQuestion()
    return result as QuestionResult
  }
  const result = exactQuestionObject(value, ['type', 'artifact_id'])
  if (result.type !== 'report' || !id(result.artifact_id)) invalidQuestion()
  return result as QuestionResult
}
export function parseQuestionJob(
  value: unknown,
  taskId: string,
  expected?: {
    requestId?: string
    candidate?: QuestionCandidate
    state?: QuestionJob['state']
  },
): QuestionJob {
  const record = exactQuestionObject(value, [
    'schema_version',
    'unit',
    'request_id',
    'task_id',
    'stage',
    'candidate_hash',
    'state',
    'run_id',
    'candidate',
    'created_at',
    'agent_id',
    'call_id',
    'result',
    'run',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_run_job' ||
    !requestId(record.request_id) ||
    record.task_id !== taskId ||
    (expected?.requestId !== undefined &&
      record.request_id !== expected.requestId) ||
    !['prepared', 'applied', 'discarded'].includes(record.state as string) ||
    (expected?.state !== undefined && record.state !== expected.state) ||
    !timestamp(record.created_at) ||
    !nullableId(record.agent_id) ||
    !nullableId(record.call_id) ||
    (record.call_id !== null && record.agent_id === null)
  )
    invalidQuestion()
  const candidate = parseQuestionCandidate(record.candidate, taskId)
  if (
    record.stage !== candidate.stage ||
    record.candidate_hash !== candidate.candidate_hash ||
    (expected?.candidate &&
      !sameQuestionValue(
        candidate,
        parseQuestionCandidate(expected.candidate, taskId),
      ))
  )
    invalidQuestion()
  const result = parseResult(record.result, record.stage)
  if (record.state === 'applied') {
    const run = exactQuestionObject(record.run, [
      'id',
      'status',
      'error',
      'outcome_unknown',
    ])
    if (
      !id(record.run_id) ||
      run.id !== record.run_id ||
      ![
        'queued',
        'running',
        'succeeded',
        'failed',
        'canceled',
        'interrupted',
        'cancel_requested',
      ].includes(run.status as string) ||
      (run.error !== null && !text(run.error, 2000)) ||
      typeof run.outcome_unknown !== 'boolean' ||
      (run.outcome_unknown && run.status === 'succeeded') ||
      (run.status === 'succeeded' && result === null)
    )
      invalidQuestion()
    if (
      candidate.snapshot.reply?.source_run_id === record.run_id ||
      candidate.snapshot.reply?.source_request_id === record.request_id
    )
      invalidQuestion()
  } else if (
    record.run !== null ||
    record.run_id !== null ||
    record.agent_id !== null ||
    record.call_id !== null ||
    result !== null
  )
    invalidQuestion()
  if (result !== null && (record.call_id === null || record.agent_id === null))
    invalidQuestion()
  return record as unknown as QuestionJob
}
export function assertQuestionSource(
  question: WorkerQuestion,
  source: QuestionJob,
) {
  if (
    source.task_id !== question.task_id ||
    source.stage !== 'initial' ||
    source.state !== 'applied' ||
    source.run?.status !== 'succeeded' ||
    source.run.outcome_unknown ||
    source.result?.type !== 'question' ||
    source.result.question_id !== question.id ||
    source.request_id !== question.source_request_id ||
    source.run_id !== question.source_run_id ||
    source.agent_id !== question.source_agent_id ||
    source.call_id !== question.source_call_id ||
    source.candidate.snapshot.input_hash !== question.input_hash ||
    source.candidate.snapshot.model.id !== question.model_id
  )
    invalidQuestion()
}
export function parseQuestionRun(
  value: unknown,
  taskId: string,
  runId: string,
  candidate: QuestionCandidate,
): QuestionRun {
  const record = exactQuestionObject(value, [
    'schema_version',
    'unit',
    'request_id',
    'task_id',
    'run_id',
    'stage',
    'candidate_hash',
    'input_hash',
    'outcome_unknown',
    'agent_id',
    'call_id',
    'result',
    'question',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'question_run' ||
    !requestId(record.request_id) ||
    record.task_id !== taskId ||
    record.run_id !== runId ||
    !id(runId) ||
    record.stage !== candidate.stage ||
    record.candidate_hash !== candidate.candidate_hash ||
    record.input_hash !== candidate.snapshot.input_hash ||
    typeof record.outcome_unknown !== 'boolean' ||
    !nullableId(record.agent_id) ||
    !nullableId(record.call_id) ||
    (record.call_id !== null && record.agent_id === null)
  )
    invalidQuestion()
  const result = parseResult(record.result, record.stage)
  const question =
    record.question === null
      ? null
      : parseWorkerQuestion(record.question, taskId)
  if (result && (record.agent_id === null || record.call_id === null))
    invalidQuestion()
  if (candidate.stage === 'initial') {
    if (result?.type === 'question') {
      if (
        !question ||
        question.id !== result.question_id ||
        question.source_request_id !== record.request_id ||
        question.source_run_id !== runId ||
        question.source_agent_id !== record.agent_id ||
        question.source_call_id !== record.call_id ||
        question.input_hash !== record.input_hash ||
        question.model_id !== candidate.config.model_id
      )
        invalidQuestion()
    } else if (question !== null) invalidQuestion()
  } else {
    if (!question || !candidate.snapshot.reply) invalidQuestion()
    assertQuestionReply(candidate.snapshot.reply, question)
    if (
      question.state !== 'answered' ||
      question.answer_request_id !== record.request_id ||
      question.answer_run_id !== runId ||
      question.model_id !== candidate.config.model_id
    )
      invalidQuestion()
  }
  return record as unknown as QuestionRun
}
export function parseQuestionDismissal(
  value: unknown,
  taskId: string,
  request: string,
  question?: WorkerQuestion,
): QuestionDismissal {
  const record = exactQuestionObject(value, [
    'schema_version',
    'unit',
    'request_id',
    'task_id',
    'question_id',
    'question_hash',
    'state',
    'created_at',
  ])
  if (
    record.schema_version !== 1 ||
    record.unit !== 'worker_question_dismissal' ||
    record.request_id !== request ||
    !requestId(request) ||
    record.task_id !== taskId ||
    !id(taskId) ||
    !id(record.question_id) ||
    !hash(record.question_hash) ||
    record.state !== 'applied' ||
    !timestamp(record.created_at) ||
    (question &&
      (record.question_id !== question.id ||
        record.question_hash !== question.question_hash))
  )
    invalidQuestion()
  return record as QuestionDismissal
}
const taskBase = (taskId: string) => {
  if (!id(taskId)) invalidQuestion()
  return `/tasks/${encodeURIComponent(taskId)}`
}
const jobPath = (taskId: string, request: string, suffix = '') => {
  if (!requestId(request)) invalidQuestion()
  return `${taskBase(taskId)}/question-runs/${encodeURIComponent(request)}${suffix}`
}
const questionPath = (taskId: string, questionId: string, suffix = '') => {
  if (!id(questionId)) invalidQuestion()
  return `${taskBase(taskId)}/questions/${encodeURIComponent(questionId)}${suffix}`
}
export async function fetchQuestionJob(
  taskId: string,
  request: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(jobPath(taskId, request), { signal })
  signal?.throwIfAborted()
  return parseQuestionJob(value, taskId, { requestId: request })
}
export async function fetchQuestionState(taskId: string, signal?: AbortSignal) {
  const value = await api<unknown>(`${taskBase(taskId)}/question-runs`, {
    signal,
  })
  signal?.throwIfAborted()
  const record = exactQuestionObject(value, ['prepared', 'question'])
  const prepared =
    record.prepared === null ? null : parseQuestionJob(record.prepared, taskId)
  const question =
    record.question === null
      ? null
      : parseWorkerQuestion(record.question, taskId)
  if (
    (prepared &&
      prepared.state !== 'prepared' &&
      !(prepared.state === 'applied' && prepared.run?.outcome_unknown)) ||
    (question && question.state !== 'pending') ||
    (prepared?.state === 'prepared' && prepared.stage === 'answer' && !question)
  )
    invalidQuestion()
  if (prepared?.state === 'prepared' && prepared.stage === 'answer' && question)
    assertQuestionReply(prepared.candidate.snapshot.reply!, question)
  if (prepared?.stage === 'initial' && question) invalidQuestion()
  return { prepared, question }
}
export async function fetchWorkerQuestion(
  taskId: string,
  questionId: string,
  signal?: AbortSignal,
) {
  const value = await api<unknown>(questionPath(taskId, questionId), {
    signal,
  })
  signal?.throwIfAborted()
  return parseWorkerQuestion(value, taskId, questionId)
}
export async function previewQuestionRun(
  task: Task,
  config: QuestionConfig,
  signal?: AbortSignal,
) {
  const parsed = parseQuestionConfig(config)
  if (parsed.files.some((path) => !task.files.includes(path))) invalidQuestion()
  const value = await api<unknown>(
    `${taskBase(task.id)}/question-runs/preview`,
    {
      method: 'POST',
      body: JSON.stringify(parsed),
      signal,
    },
  )
  signal?.throwIfAborted()
  const candidate = parseQuestionCandidate(value, task.id, { config: parsed })
  if (
    candidate.stage !== 'initial' ||
    !sameQuestionTask(candidate.snapshot.task, task)
  )
    invalidQuestion()
  return candidate
}
export async function previewQuestionAnswer(
  task: Task,
  question: WorkerQuestion,
  config: AnswerConfig,
  source: QuestionCandidate,
  signal?: AbortSignal,
) {
  const parsed = parseAnswerConfig(config)
  if (question.task_id !== task.id || question.state !== 'pending')
    invalidQuestion()
  const value = await api<unknown>(
    questionPath(task.id, question.id, '/preview-answer'),
    {
      method: 'POST',
      body: JSON.stringify(parsed),
      signal,
    },
  )
  signal?.throwIfAborted()
  const candidate = parseQuestionCandidate(value, task.id, {
    question,
    answer: parsed,
  })
  if (
    candidate.stage !== 'answer' ||
    !sameQuestionTask(candidate.snapshot.task, task) ||
    !sameQuestionValue(candidate.snapshot.project, source.snapshot.project) ||
    !sameQuestionValue(candidate.snapshot.model, source.snapshot.model) ||
    !sameQuestionValue(candidate.snapshot.files, source.snapshot.files) ||
    ['title', 'objective', 'model_id', 'files'].some(
      (key) =>
        !sameQuestionValue(
          candidate.config[key as keyof QuestionConfig],
          source.config[key as keyof QuestionConfig],
        ),
    )
  )
    invalidQuestion()
  return candidate
}
export async function prepareQuestionRun(
  task: Task,
  request: string,
  preview: QuestionCandidate,
  signal?: AbortSignal,
) {
  if (!requestId(request)) invalidQuestion()
  const candidate = parseQuestionCandidate(preview, task.id)
  if (!sameQuestionTask(candidate.snapshot.task, task)) invalidQuestion()
  const reply = candidate.snapshot.reply
  const path =
    candidate.stage === 'answer'
      ? questionPath(task.id, reply!.question_id, '/prepare-answer')
      : `${taskBase(task.id)}/question-runs/prepare`
  const input =
    candidate.stage === 'initial'
      ? candidate.config
      : {
          answer: reply!.answer,
          max_output_tokens: candidate.config.max_output_tokens,
          call_timeout_seconds: candidate.config.call_timeout_seconds,
          minutes: candidate.config.minutes,
        }
  const value = await api<unknown>(path, {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      request_id: request,
      preview_hash: candidate.candidate_hash,
    }),
    signal,
  })
  signal?.throwIfAborted()
  return parseQuestionJob(value, task.id, {
    requestId: request,
    candidate,
    state: 'prepared',
  })
}
export async function applyQuestionRun(
  taskId: string,
  job: QuestionJob,
  action: 'execute' | 'discard',
  signal?: AbortSignal,
) {
  const prepared = parseQuestionJob(job, taskId, { state: 'prepared' })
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
  return parseQuestionJob(value, taskId, {
    requestId: prepared.request_id,
    candidate: prepared.candidate,
    state: action === 'execute' ? 'applied' : 'discarded',
  })
}
export async function dismissWorkerQuestion(
  question: WorkerQuestion,
  request: string,
  signal?: AbortSignal,
) {
  parseWorkerQuestion(question, question.task_id, question.id)
  if (question.state !== 'pending' || !requestId(request)) invalidQuestion()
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
  return parseQuestionDismissal(value, question.task_id, request, question)
}
export async function fetchQuestionDismissal(
  taskId: string,
  request: string,
  signal?: AbortSignal,
) {
  if (!requestId(request)) invalidQuestion()
  const value = await api<unknown>(
    `${taskBase(taskId)}/question-dismissals/${encodeURIComponent(request)}`,
    { signal },
  )
  signal?.throwIfAborted()
  return parseQuestionDismissal(value, taskId, request)
}
