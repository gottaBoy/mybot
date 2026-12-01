import { Fragment, useEffect, useState } from 'react'
import {
  ExternalLink,
  FileText,
  MessageSquare,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { AppBadge, AppButton, AppLoading } from '../components/ui'
import { api, type RunDetail } from './api'
import { QuestionBody } from './QuestionRunFacts'
import { recordedRunExecution } from './run-execution'
import type { Copy } from './state'
import {
  assertDispatchReply,
  assertDispatchQuestionSource,
  fetchDispatchQuestion,
  fetchQuestionDispatch,
  fetchQuestionDispatchGroup,
  invalidDispatch,
  parseQuestionDispatchCandidate,
  parseQuestionDispatchRun,
  type QuestionDispatchJob,
  type DispatchQuestion,
  type DispatchReport,
  type QuestionDispatchCandidate,
  type QuestionDispatchGroup,
} from './question-dispatch'
import {
  exactQuestionObject,
  sameQuestionValue as same,
} from './worker-questions'

export function questionDispatchRunFacts(detail: RunDetail) {
  if (detail.run.context.mode !== 'question-workers-v1') {
    if (
      Object.hasOwn(detail.run.context, 'question_dispatch') ||
      Object.hasOwn(detail, 'question_dispatch')
    )
      invalidDispatch()
    return undefined
  }
  const context = exactQuestionObject(detail.run.context.question_dispatch, [
    'stage',
    'config',
    'snapshot',
    'candidate_hash',
  ])
  const candidate = parseQuestionDispatchCandidate(
    {
      schema_version: 1,
      unit: 'question_dispatch_candidate',
      task_id: detail.task.id,
      ...context,
    },
    detail.task.id,
  )
  const projection = parseQuestionDispatchRun(
    detail.question_dispatch,
    detail.task.id,
    detail.run.id,
    candidate,
  )
  if (
    detail.run.task_id !== detail.task.id ||
    detail.project.id !== detail.task.project_id ||
    candidate.snapshot.project.id !== detail.project.id ||
    !Object.hasOwn(detail.run, 'source_run_id') ||
    detail.run.source_run_id !==
      (candidate.stage === 'initial'
        ? null
        : candidate.snapshot.reply!.source_run_id) ||
    (Object.hasOwn(detail.run.context, 'hash') &&
      detail.run.context.hash !== candidate.candidate_hash) ||
    Object.hasOwn(detail.run.context, 'task_plan_scope') !==
      Object.hasOwn(candidate.snapshot, 'task_plan_scope') ||
    !same(
      detail.run.context.task_plan_scope,
      candidate.snapshot.task_plan_scope,
    ) ||
    detail.agents.length > projection.workers.length ||
    detail.calls.length > projection.workers.length ||
    detail.artifacts.length > projection.workers.length ||
    (projection.outcome_unknown && detail.run.status === 'succeeded') ||
    (detail.run.status === 'succeeded' &&
      projection.workers.some((worker) => worker.status !== 'succeeded'))
  )
    invalidDispatch()
  const agents = new Set<string>(),
    calls = new Set<string>(),
    artifacts = new Set<string>()
  projection.workers.forEach((attempt, index) => {
    const worker = candidate.snapshot.workers[index]
    if (attempt.agent_id !== null) {
      const agent = detail.agents.find((item) => item.id === attempt.agent_id)
      if (
        !agent ||
        agent.run_id !== detail.run.id ||
        agent.model_id !== worker.model.id ||
        agent.title !== worker.title ||
        agent.objective !== worker.objective
      )
        invalidDispatch()
      agents.add(agent.id)
    }
    if (attempt.call_id !== null) {
      const call = detail.calls.find((item) => item.id === attempt.call_id)
      if (
        !call ||
        call.run_id !== detail.run.id ||
        call.agent_id !== attempt.agent_id ||
        call.model_id !== worker.model.id ||
        call.requested_model !== worker.model.model ||
        call.attempt !== 1
      )
        invalidDispatch()
      calls.add(call.id)
    }
    if (attempt.result) {
      const agent = detail.agents.find((item) => item.id === attempt.agent_id)
      const call = detail.calls.find((item) => item.id === attempt.call_id)
      if (agent?.status !== 'succeeded' || call?.status !== 'succeeded')
        invalidDispatch()
      if (attempt.result.type === 'report') {
        const reportId = attempt.result.artifact_id
        const artifact = detail.artifacts.find((item) => item.id === reportId)
        if (
          !artifact ||
          artifact.run_id !== detail.run.id ||
          artifact.agent_id !== attempt.agent_id ||
          artifact.kind !== 'report' ||
          artifact.title !== worker.title ||
          typeof artifact.content !== 'string' ||
          !artifact.content.trim() ||
          new TextEncoder().encode(artifact.content).length > 32768 ||
          artifact.content.includes('\u0000') ||
          /[\uD800-\uDFFF]/u.test(
            artifact.content.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''),
          )
        )
          invalidDispatch()
        artifacts.add(reportId)
      }
    }
  })
  if (
    agents.size !== detail.agents.length ||
    calls.size !== detail.calls.length ||
    artifacts.size !== detail.artifacts.length
  )
    invalidDispatch()
  return { candidate, projection }
}

async function fetchDispatchRun(
  taskId: string,
  runId: string,
  signal?: AbortSignal,
) {
  const detail = await api<RunDetail>(`/runs/${encodeURIComponent(runId)}`, {
    signal,
  })
  signal?.throwIfAborted()
  if (detail?.run?.id !== runId || detail.task?.id !== taskId) invalidDispatch()
  recordedRunExecution(detail, true)
  const facts = questionDispatchRunFacts(detail)
  if (!facts) invalidDispatch()
  return { detail, ...facts }
}

export async function fetchDispatchQuestionFacts(
  taskId: string,
  questionId: string,
  signal?: AbortSignal,
) {
  const question = await fetchDispatchQuestion(taskId, questionId, signal)
  const source = await fetchQuestionDispatch(
    taskId,
    question.group_request_id,
    signal,
  )
  const group = await fetchQuestionDispatchGroup(
    taskId,
    question.group_request_id,
    signal,
  )
  assertDispatchQuestionSource(question, source, group)
  const facts = await fetchDispatchRun(taskId, question.source_run_id, signal)
  signal?.throwIfAborted()
  if (
    facts.projection.request_id !== source.request_id ||
    !same(facts.candidate, source.candidate) ||
    !same(facts.projection.workers, source.workers)
  )
    invalidDispatch()
  return { question, source, group, facts }
}

export type DispatchGroupFacts = Awaited<
  ReturnType<typeof fetchDispatchGroupFacts>
>
export async function fetchDispatchGroupFacts(
  taskId: string,
  groupId: string,
  signal?: AbortSignal,
) {
  const group = await fetchQuestionDispatchGroup(taskId, groupId, signal)
  const source = await fetchQuestionDispatch(taskId, groupId, signal)
  const initial = await fetchDispatchRun(taskId, group.initial_run_id, signal)
  if (
    source.state !== 'applied' ||
    source.stage !== 'initial' ||
    source.request_id !== groupId ||
    source.run_id !== group.initial_run_id ||
    source.candidate_hash !== group.candidate_hash ||
    initial.projection.request_id !== groupId ||
    !same(source.candidate, initial.candidate) ||
    !same(source.workers, initial.projection.workers) ||
    source.run?.status !== initial.detail.run.status ||
    source.run.outcome_unknown !== initial.projection.outcome_unknown
  )
    invalidDispatch()
  const reports: Array<{ reference: DispatchReport; detail: RunDetail }> = []
  const answers: Array<{
    workerKey: string
    job: QuestionDispatchJob
    facts: Awaited<ReturnType<typeof fetchDispatchRun>>
  }> = []
  for (let index = 0; index < group.workers.length; index++) {
    const member = group.workers[index],
      worker = source.candidate.snapshot.workers[index],
      attempt = source.workers[index]
    if (
      member.key !== worker.key ||
      member.title !== worker.title ||
      member.initial_attempt_id !== attempt.id ||
      member.initial_status !== attempt.status
    )
      invalidDispatch()
    const question = member.question
    if (question) {
      const exact = await fetchDispatchQuestion(taskId, question.id, signal)
      if (!same(exact, question)) invalidDispatch()
      if (
        attempt.result?.type !== 'question' ||
        attempt.result.question_id !== question.id ||
        question.source_agent_id !== attempt.agent_id ||
        question.source_call_id !== attempt.call_id ||
        question.model_id !== attempt.model_id ||
        question.input_hash !== attempt.input_hash
      )
        invalidDispatch()
    } else if (attempt.result?.type === 'question') invalidDispatch()
    let reportRun = initial
    if (question?.state === 'answered') {
      if (!question.answer_request_id || !question.answer_run_id)
        invalidDispatch()
      const answer = await fetchQuestionDispatch(
        taskId,
        question.answer_request_id,
        signal,
      )
      reportRun = await fetchDispatchRun(taskId, question.answer_run_id, signal)
      if (
        answer.state !== 'applied' ||
        answer.stage !== 'answer' ||
        answer.group_request_id !== groupId ||
        answer.run_id !== question.answer_run_id ||
        !same(answer.candidate, reportRun.candidate) ||
        !same(answer.workers, reportRun.projection.workers) ||
        answer.run?.status !== reportRun.detail.run.status ||
        answer.run.outcome_unknown !== reportRun.projection.outcome_unknown ||
        reportRun.candidate.snapshot.reply?.question_id !== question.id
      )
        invalidDispatch()
      assertDispatchReply(reportRun.candidate.snapshot.reply!, question)
      const selected = source.candidate.config.workers[index]
      const frozen = reportRun.candidate.snapshot.workers[0]
      if (
        !same(answer.candidate.config.workers[0], selected) ||
        !same(frozen.model, worker.model) ||
        !same(frozen.files, worker.files)
      )
        invalidDispatch()
      answers.push({ workerKey: worker.key, job: answer, facts: reportRun })
    }
    if (!member.report) continue
    const report = member.report
    if (
      question &&
      (reportRun.detail.run.status !== 'succeeded' ||
        reportRun.projection.outcome_unknown)
    )
      invalidDispatch()
    const result = reportRun.projection.workers.find(
      (item) => item.worker_key === member.key,
    )
    const artifact = reportRun.detail.artifacts.find(
      (item) => item.id === report.artifact_id,
    )
    if (
      !result ||
      result.status !== 'succeeded' ||
      result.outcome_unknown ||
      result.result?.type !== 'report' ||
      result.result.artifact_id !== report.artifact_id ||
      result.run_id !== report.run_id ||
      result.agent_id !== report.agent_id ||
      result.call_id !== report.call_id ||
      result.model_id !== report.model_id ||
      result.input_hash !== report.input_hash ||
      !artifact ||
      artifact.decision !== report.decision ||
      new TextEncoder().encode(artifact.content).length !== report.bytes
    )
      invalidDispatch()
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(artifact.content),
    )
    signal?.throwIfAborted()
    if (
      [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('') !== report.sha256
    )
      invalidDispatch()
    reports.push({ reference: report, detail: reportRun.detail })
  }
  const active = [source, ...answers.map((answer) => answer.job)]
    .filter(
      (job) =>
        job.run &&
        !['succeeded', 'failed', 'canceled', 'interrupted'].includes(
          job.run.status,
        ),
    )
    .map((job) => job.run_id)
  const unknown = [source, ...answers.map((answer) => answer.job)].some(
    (job) => job.run?.outcome_unknown,
  )
  const present =
    source.run?.status === 'succeeded' &&
    !unknown &&
    group.pending_questions === 0 &&
    active.length === 0 &&
    reports.length === 2
  if (
    !same(active, group.active_run_ids) ||
    unknown !== group.outcome_unknown ||
    present !== group.all_reports_present ||
    (present &&
      reports.every((report) => report.reference.decision === 'accepted')) !==
      group.all_reports_accepted
  )
    invalidDispatch()
  // Current review facts can change while the source Runs are read.
  const current = await fetchQuestionDispatchGroup(taskId, groupId, signal)
  signal?.throwIfAborted()
  if (!same(current, group)) invalidDispatch()
  return { group, source, initial, reports, answers }
}

export function assertDispatchRunGroup(
  detail: RunDetail,
  facts: DispatchGroupFacts,
) {
  const current = questionDispatchRunFacts(detail)
  if (
    !current ||
    current.projection.group_request_id !== facts.group.request_id ||
    detail.task.id !== facts.group.task_id
  )
    invalidDispatch()
  if (current.candidate.stage === 'initial') {
    if (
      detail.run.id !== facts.group.initial_run_id ||
      !same(current.candidate, facts.source.candidate)
    )
      invalidDispatch()
  } else {
    const reply = current.candidate.snapshot.reply!
    const member = facts.group.workers.find(
      (worker) => worker.key === reply.worker_key,
    )
    if (!member?.question) invalidDispatch()
    assertDispatchReply(reply, member.question)
    if (
      member.question.state !== 'answered' ||
      member.question.answer_request_id !== current.projection.request_id ||
      member.question.answer_run_id !== detail.run.id
    )
      invalidDispatch()
    const original = facts.source.candidate.config.workers.find(
      (worker) => worker.key === reply.worker_key,
    )
    const originalSnapshot = facts.source.candidate.snapshot.workers.find(
      (worker) => worker.key === reply.worker_key,
    )
    if (
      !same(current.candidate.config.workers[0], original) ||
      !originalSnapshot ||
      !same(
        current.candidate.snapshot.workers[0].model,
        originalSnapshot.model,
      ) ||
      !same(current.candidate.snapshot.workers[0].files, originalSnapshot.files)
    )
      invalidDispatch()
  }
}

export function useDispatchGroupFacts(
  taskId: string | undefined,
  groupId: string | undefined,
  revision: unknown,
) {
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<{
    taskId: string
    groupId: string
    revision: unknown
    facts?: DispatchGroupFacts
    error?: boolean
  }>()
  useEffect(() => {
    if (!taskId || !groupId) return
    const controller = new AbortController()
    setState(undefined)
    const timeout = setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setState({ taskId, groupId, revision, error: true })
    }, 15_000)
    void fetchDispatchGroupFacts(taskId, groupId, controller.signal)
      .then((facts) => {
        if (!controller.signal.aborted)
          setState({ taskId, groupId, revision, facts })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ taskId, groupId, revision, error: true })
      })
      .finally(() => clearTimeout(timeout))
    const unauthorized = () => {
      controller.abort()
      clearTimeout(timeout)
      setState({ taskId, groupId, revision, error: true })
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      controller.abort()
      clearTimeout(timeout)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [taskId, groupId, revision, version])
  const current =
    state &&
    state.taskId === taskId &&
    state.groupId === groupId &&
    state.revision === revision
      ? state
      : undefined
  return {
    facts: current?.facts,
    error: current?.error,
    busy: Boolean(groupId && !current),
    retry: () => setVersion((value) => value + 1),
  }
}

export function QuestionDispatchCandidateFacts({
  candidate,
  selectedWorkerKey,
  t,
}: {
  candidate: QuestionDispatchCandidate
  selectedWorkerKey?: string
  t: Copy
}) {
  const { config, snapshot } = candidate
  return (
    <section
      className="wb-disclosure"
      data-testid="question-dispatch-candidate-facts"
    >
      <h3>{t('冻结 Worker 候选', 'Frozen worker candidate')}</h3>
      <details>
        <summary>
          {t('冻结任务与项目资料', 'Frozen Task and Project facts')}
        </summary>
        <dl className="wb-details">
          <dt>{t('任务', 'Task')}</dt>
          <dd>
            {snapshot.task.title} ·{' '}
            <code className="wb-wrap">{snapshot.task.id}</code>
          </dd>
          <dt>{t('任务目标', 'Task goal')}</dt>
          <dd className="wb-task-message-content">{snapshot.task.goal}</dd>
          <dt>{t('验收要求', 'Acceptance')}</dt>
          <dd className="wb-task-message-content">
            {snapshot.task.acceptance}
          </dd>
          <dt>{t('项目', 'Project')}</dt>
          <dd>
            {snapshot.project.name} ·{' '}
            <code className="wb-wrap">{snapshot.project.id}</code>
          </dd>
          <dt>{t('项目目标', 'Project goal')}</dt>
          <dd className="wb-task-message-content">{snapshot.project.goal}</dd>
          <dt>{t('项目备注', 'Project notes')}</dt>
          <dd className="wb-task-message-content">{snapshot.project.notes}</dd>
        </dl>
      </details>
      <dl className="wb-details">
        <dt>{t('候选哈希', 'Candidate hash')}</dt>
        <dd>
          <code className="wb-wrap">{candidate.candidate_hash}</code>
        </dd>
        <dt>{t('本轮调用上限', 'This Run call limit')}</dt>
        <dd>{config.workers.length}</dd>
        <dt>{t('请求并行度', 'Requested parallelism')}</dt>
        <dd>{config.parallel}</dd>
        <dt>{t('有效并行度', 'Effective parallelism')}</dt>
        <dd>
          {snapshot.workers.some((worker) => worker.model.kind === 'codex_cli')
            ? 1
            : config.parallel}
        </dd>
        <dt>{t('每次输出 Token 上限', 'Output tokens per worker')}</dt>
        <dd>{config.max_output_tokens}</dd>
        <dt>{t('单次调用时限（秒）', 'Call timeout (seconds)')}</dt>
        <dd>{config.call_timeout_seconds}</dd>
        <dt>{t('本轮时限（分钟）', 'This Run timeout (minutes)')}</dt>
        <dd>{config.minutes}</dd>
      </dl>
      {snapshot.workers
        .filter(
          (worker) =>
            selectedWorkerKey === undefined || worker.key === selectedWorkerKey,
        )
        .map((worker) => (
          <div key={worker.key} data-worker-key={worker.key}>
            <h4>
              {worker.title} · <code className="wb-wrap">{worker.key}</code>
            </h4>
            <p className="wb-task-message-content">{worker.objective}</p>
            <dl className="wb-details">
              <dt>{t('模型', 'Model')}</dt>
              <dd>
                {worker.model.name} ·{' '}
                <code className="wb-wrap">{worker.model.id}</code>
              </dd>
              <dt>Provider</dt>
              <dd>{worker.model.kind}</dd>
              <dt>Endpoint</dt>
              <dd>
                <code className="wb-wrap">{worker.model.endpoint}</code>
              </dd>
              <dt>{t('模型名称', 'Model name')}</dt>
              <dd>
                <code className="wb-wrap">{worker.model.model}</code>
              </dd>
              <dt>{t('输入哈希', 'Input hash')}</dt>
              <dd>
                <code className="wb-wrap">{worker.input_hash}</code>
              </dd>
              <dt>{t('冻结文件', 'Frozen files')}</dt>
              <dd>
                {worker.files.length
                  ? worker.files.map((file) => (
                      <div key={file.path}>
                        <code className="wb-wrap">{file.path}</code> ·{' '}
                        {file.bytes} bytes ·{' '}
                        <code className="wb-wrap">{file.sha256}</code>
                      </div>
                    ))
                  : t('未选择文件', 'No files selected')}
              </dd>
            </dl>
          </div>
        ))}
      {snapshot.reply && (
        <div data-testid="dispatch-frozen-answer">
          <h4>{t('原问题与本次回答', 'Original question and this answer')}</h4>
          <p className="wb-task-message-content">{snapshot.reply.question}</p>
          <p className="wb-task-message-content">{snapshot.reply.reason}</p>
          <p className="wb-task-message-content">{snapshot.reply.answer}</p>
          <dl className="wb-details">
            {[
              'question_id',
              'question_hash',
              'group_request_id',
              'source_run_id',
              'source_attempt_id',
              'source_agent_id',
              'source_call_id',
            ].map((field) => (
              <Fragment key={field}>
                <dt>{field}</dt>
                <dd>
                  <code className="wb-wrap">
                    {snapshot.reply![field as keyof typeof snapshot.reply]}
                  </code>
                </dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}
    </section>
  )
}

export function QuestionDispatchRunFacts({
  detail,
  t,
  onCall,
  onArtifact,
}: {
  detail: RunDetail
  t: Copy
  onCall: (id: string) => void
  onArtifact: (id: string) => void
}) {
  const facts = questionDispatchRunFacts(detail)
  if (!facts) return null
  return (
    <section data-testid="question-dispatch-run-facts">
      <h3>{t('Worker 问答凭据', 'Worker clarification facts')}</h3>
      <p>
        <code className="wb-wrap">{facts.projection.request_id}</code>
      </p>
      {facts.projection.workers.map((attempt, index) => (
        <div key={attempt.id} className="wb-disclosure">
          <strong>{facts.candidate.snapshot.workers[index].title}</strong>
          <p>
            <AppBadge
              tone={
                attempt.outcome_unknown
                  ? 'warning'
                  : attempt.status === 'failed'
                    ? 'error'
                    : 'neutral'
              }
            >
              {attempt.outcome_unknown
                ? t('结果未知', 'Outcome unknown')
                : attempt.result?.type === 'question'
                  ? t('问题响应', 'Question response')
                  : attempt.result?.type === 'report'
                    ? t('报告响应', 'Report response')
                    : attempt.status}
            </AppBadge>
          </p>
          <dl className="wb-details">
            <dt>Run</dt>
            <dd>
              <code className="wb-wrap">{attempt.run_id}</code>
            </dd>
            <dt>Attempt</dt>
            <dd>
              <code className="wb-wrap">{attempt.id}</code>
            </dd>
            <dt>Agent</dt>
            <dd>
              <code className="wb-wrap">
                {attempt.agent_id ?? t('尚未创建', 'Not created')}
              </code>
            </dd>
            <dt>Call</dt>
            <dd>
              <code className="wb-wrap">
                {attempt.call_id ?? t('尚未创建', 'Not created')}
              </code>
            </dd>
          </dl>
          {attempt.error && <p className="wb-error">{attempt.error}</p>}
          <div className="wb-form-actions">
            {attempt.call_id && (
              <AppButton
                label={t('打开调用', 'Open call')}
                tone="ghost"
                onClick={() => onCall(attempt.call_id!)}
              />
            )}
            {attempt.result?.type === 'report' && (
              <AppButton
                label={t('打开报告', 'Open report')}
                tone="ghost"
                onClick={() => {
                  if (attempt.result?.type === 'report')
                    onArtifact(attempt.result.artifact_id)
                }}
              />
            )}
          </div>
        </div>
      ))}
      <QuestionDispatchCandidateFacts candidate={facts.candidate} t={t} />
    </section>
  )
}

export function QuestionDispatchGroupPanel({
  facts,
  busy,
  error,
  blocked = false,
  answerBlocked = false,
  t,
  onRetry,
  onAnswer,
  onDismiss,
}: {
  facts?: DispatchGroupFacts
  busy?: boolean
  error?: boolean
  blocked?: boolean
  answerBlocked?: boolean
  t: Copy
  onRetry: () => void
  onAnswer?: (id: string) => void
  onDismiss?: (id: string) => void
}) {
  const group = facts?.group
  return (
    <section
      className="wb-task-brief-section"
      data-testid="question-dispatch-group"
      aria-busy={busy || undefined}
    >
      <h2>{t('双 Worker 问答组', 'Two-worker clarification group')}</h2>
      {error ? (
        <p role="alert" className="wb-error">
          {t(
            '组来源或审查尚未验证，相关控制已阻止。',
            'Group sources or reviews are unverified. Related controls are blocked.',
          )}
        </p>
      ) : !group ? (
        <AppLoading
          label={t(
            '正在核对精确问答组',
            'Checking the exact clarification group',
          )}
        />
      ) : (
        <>
          <p>
            <code className="wb-wrap">{group.request_id}</code>
          </p>
          <AppBadge tone={group.all_reports_accepted ? 'success' : 'warning'}>
            {group.all_reports_accepted
              ? t('两份报告已接受', 'Both reports accepted')
              : group.all_reports_present
                ? t('两份报告待审查', 'Both reports require review')
                : t('报告组不完整', 'Report group incomplete')}
          </AppBadge>
          <p>
            {t('待回答问题', 'Pending questions')}: {group.pending_questions}
          </p>
          {group.outcome_unknown && (
            <p role="alert" className="wb-error">
              {t(
                '组内结果或费用未知；只能核对原请求。',
                'A group outcome or cost is unknown; check only the original request.',
              )}
            </p>
          )}
          {group.workers.map((worker) => {
            const question = worker.question,
              report = worker.report
            const initialAttempt = facts?.source.workers.find(
              (attempt) => attempt.worker_key === worker.key,
            )
            const answer = facts?.answers.find(
              (answer) => answer.workerKey === worker.key,
            )
            const currentAttempt = answer?.job.workers[0] ?? initialAttempt
            const available =
              !blocked &&
              !busy &&
              !error &&
              !group.outcome_unknown &&
              !group.active_run_ids.length &&
              question?.state === 'pending'
            return (
              <div
                key={worker.key}
                className="wb-disclosure"
                data-worker-key={worker.key}
              >
                <h3>{worker.title}</h3>
                <p>
                  {t('初始结果', 'Initial outcome')}: {worker.initial_status}
                </p>
                <code className="wb-wrap">{worker.initial_attempt_id}</code>
                {currentAttempt && (
                  <>
                    <p>
                      {answer
                        ? t('回答 Run 结果', 'Answer Run outcome')
                        : t('本 Worker 响应', 'Worker response')}
                      :{' '}
                      <AppBadge
                        tone={
                          currentAttempt.outcome_unknown
                            ? 'warning'
                            : currentAttempt.status === 'failed'
                              ? 'error'
                              : 'neutral'
                        }
                      >
                        {currentAttempt.outcome_unknown
                          ? t('结果未知', 'Outcome unknown')
                          : currentAttempt.result?.type === 'report'
                            ? t('报告响应', 'Report response')
                            : currentAttempt.result?.type === 'question'
                              ? t('问题响应', 'Question response')
                              : currentAttempt.status}
                      </AppBadge>
                    </p>
                    <dl className="wb-details">
                      <dt>Run</dt>
                      <dd>
                        <code className="wb-wrap">{currentAttempt.run_id}</code>
                      </dd>
                      <dt>Agent</dt>
                      <dd>
                        <code className="wb-wrap">
                          {currentAttempt.agent_id ??
                            t('尚未创建', 'Not created')}
                        </code>
                      </dd>
                      <dt>Call</dt>
                      <dd>
                        <code className="wb-wrap">
                          {currentAttempt.call_id ??
                            t('尚未创建', 'Not created')}
                        </code>
                      </dd>
                    </dl>
                    {currentAttempt.error && (
                      <p className="wb-error">{currentAttempt.error}</p>
                    )}
                    {currentAttempt.call_id && (
                      <AppButton
                        label={t('打开来源调用', 'Open source Call')}
                        tone="ghost"
                        href={`#run/${encodeURIComponent(currentAttempt.run_id)}?runCall=${encodeURIComponent(currentAttempt.call_id)}`}
                      />
                    )}
                  </>
                )}
                {question && (
                  <>
                    <p>
                      <AppBadge tone="warning">
                        {question.state === 'pending'
                          ? t('需要回答', 'Needs answer')
                          : question.state === 'answered'
                            ? t('回答已授权', 'Answer authorized')
                            : t('问题已放弃', 'Question dismissed')}
                      </AppBadge>
                    </p>
                    <QuestionBody question={question} t={t} />
                    <div className="wb-form-actions">
                      {onAnswer && (
                        <AppButton
                          label={t('回答问题', 'Answer question')}
                          icon={<MessageSquare size={16} />}
                          disabled={!available || answerBlocked}
                          onClick={() => {
                            if (available && !answerBlocked)
                              onAnswer(question.id)
                          }}
                        />
                      )}
                      {onDismiss && (
                        <AppButton
                          label={t('放弃问题', 'Dismiss question')}
                          icon={<Trash2 size={16} />}
                          tone="ghost"
                          disabled={!available}
                          onClick={() => {
                            if (available) onDismiss(question.id)
                          }}
                        />
                      )}
                      <AppButton
                        label={t('打开来源运行', 'Open source Run')}
                        tone="ghost"
                        href={`#run/${encodeURIComponent(question.source_run_id)}`}
                      />
                      {question.answer_run_id && (
                        <AppButton
                          label={t('打开回答运行', 'Open answer Run')}
                          tone="ghost"
                          href={`#run/${encodeURIComponent(question.answer_run_id)}`}
                        />
                      )}
                    </div>
                  </>
                )}
                {report ? (
                  <>
                    <p>
                      {t('当前报告审查', 'Current report review')}:{' '}
                      <AppBadge
                        tone={
                          report.decision === 'accepted' ? 'success' : 'warning'
                        }
                      >
                        {report.decision === 'accepted'
                          ? t('已接受', 'Accepted')
                          : report.decision === 'changes_requested'
                            ? t('要求修改', 'Changes requested')
                            : t('待审查', 'Pending review')}
                      </AppBadge>
                    </p>
                    <dl className="wb-details">
                      {(
                        [
                          'artifact_id',
                          'run_id',
                          'agent_id',
                          'call_id',
                          'model_id',
                          'input_hash',
                          'bytes',
                          'sha256',
                        ] as const
                      ).map((field) => (
                        <Fragment key={field}>
                          <dt>{field}</dt>
                          <dd>
                            <code className="wb-wrap">{report[field]}</code>
                          </dd>
                        </Fragment>
                      ))}
                    </dl>
                    <div className="wb-form-actions">
                      <AppButton
                        label={t('打开报告与审查', 'Open report and review')}
                        icon={<FileText size={16} />}
                        tone="ghost"
                        href={`#run/${encodeURIComponent(report.run_id)}?runArtifact=${encodeURIComponent(report.artifact_id)}`}
                      />
                      {currentAttempt?.call_id !== report.call_id && (
                        <AppButton
                          label={t('打开来源调用', 'Open source Call')}
                          icon={<ExternalLink size={16} />}
                          tone="ghost"
                          href={`#run/${encodeURIComponent(report.run_id)}?runCall=${encodeURIComponent(report.call_id)}`}
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <p>
                    {t(
                      '尚无此 Worker 的最终报告',
                      'No final report for this worker',
                    )}
                  </p>
                )}
              </div>
            )
          })}
        </>
      )}
      <AppButton
        label={t('刷新问答组', 'Refresh clarification group')}
        icon={<RefreshCw size={16} />}
        tone="ghost"
        disabled={busy}
        onClick={onRetry}
      />
    </section>
  )
}
