import type { RunDetail } from './api'
import { AppBadge, AppButton } from '../components/ui'
import type { Copy } from './state'
import {
  assertQuestionReply,
  exactQuestionObject,
  invalidQuestion,
  parseQuestionCandidate,
  parseQuestionRun,
  sameQuestionValue,
  type QuestionCandidate,
  type WorkerQuestion,
} from './worker-questions'

export function recordedQuestionCandidate(
  context: { mode?: string; question_run?: unknown },
  taskId: string,
): QuestionCandidate | undefined {
  if (context.mode !== 'question-worker-v1') {
    if (Object.hasOwn(context, 'question_run')) invalidQuestion()
    return undefined
  }
  const record = exactQuestionObject(context.question_run, [
    'stage',
    'config',
    'snapshot',
    'candidate_hash',
  ])
  return parseQuestionCandidate(
    {
      schema_version: 1,
      unit: 'question_run_candidate',
      task_id: taskId,
      ...record,
    },
    taskId,
  )
}

export function questionRunFacts(detail: RunDetail) {
  const candidate = recordedQuestionCandidate(
    detail.run.context,
    detail.task.id,
  )
  if (!candidate) {
    if (Object.hasOwn(detail, 'question_run')) invalidQuestion()
    return undefined
  }
  const projection = parseQuestionRun(
    detail.question_run,
    detail.task.id,
    detail.run.id,
    candidate,
  )
  if (
    detail.run.task_id !== detail.task.id ||
    detail.project.id !== detail.task.project_id ||
    candidate.snapshot.project.id !== detail.project.id ||
    (Object.hasOwn(detail.run.context, 'hash') &&
      detail.run.context.hash !== candidate.candidate_hash) ||
    Object.hasOwn(detail.run.context, 'task_plan_scope') !==
      Object.hasOwn(candidate.snapshot, 'task_plan_scope') ||
    !sameQuestionValue(
      detail.run.context.task_plan_scope,
      candidate.snapshot.task_plan_scope,
    ) ||
    detail.agents.length > 1 ||
    detail.calls.length > 1 ||
    detail.artifacts.length > 1 ||
    new Set(detail.agents.map((agent) => agent.id)).size !==
      detail.agents.length ||
    new Set(detail.calls.map((call) => call.id)).size !== detail.calls.length
  )
    invalidQuestion()
  const agent = detail.agents.find((item) => item.id === projection.agent_id)
  const call = detail.calls.find((item) => item.id === projection.call_id)
  if (
    (projection.agent_id === null
      ? detail.agents.length !== 0
      : !agent ||
        agent.run_id !== detail.run.id ||
        agent.model_id !== candidate.config.model_id ||
        agent.title !== candidate.config.title ||
        agent.objective !== candidate.config.objective) ||
    (projection.call_id === null
      ? detail.calls.length !== 0
      : !call ||
        call.run_id !== detail.run.id ||
        call.agent_id !== projection.agent_id ||
        call.model_id !== candidate.config.model_id ||
        call.requested_model !== candidate.snapshot.model.model ||
        call.attempt !== 1)
  )
    invalidQuestion()
  if (projection.result !== null) {
    if (
      !['running', 'cancel_requested', 'succeeded'].includes(
        detail.run.status,
      ) ||
      projection.outcome_unknown ||
      !agent ||
      agent.status !== 'succeeded' ||
      !call ||
      call.status !== 'succeeded'
    )
      invalidQuestion()
    if (projection.result.type === 'report') {
      const artifact = detail.artifacts.find(
        (item) =>
          item.id ===
          (projection.result?.type === 'report'
            ? projection.result.artifact_id
            : undefined),
      )
      if (
        !artifact ||
        artifact.run_id !== detail.run.id ||
        artifact.agent_id !== projection.agent_id ||
        artifact.kind !== 'report' ||
        artifact.title !== candidate.config.title ||
        typeof artifact.content !== 'string' ||
        !artifact.content.trim() ||
        new TextEncoder().encode(artifact.content).length > 32768 ||
        artifact.content.includes('\u0000') ||
        /[\uD800-\uDFFF]/u.test(
          artifact.content.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''),
        )
      )
        invalidQuestion()
    } else if (detail.artifacts.length !== 0) invalidQuestion()
  } else if (detail.artifacts.length !== 0 || detail.run.status === 'succeeded')
    invalidQuestion()
  if (
    !Object.hasOwn(detail.run, 'source_run_id') ||
    detail.run.source_run_id !==
      (candidate.stage === 'initial'
        ? null
        : candidate.snapshot.reply!.source_run_id)
  )
    invalidQuestion()
  return { candidate, projection, agent, call }
}

export function QuestionBody({
  question,
  t,
}: {
  question: Pick<WorkerQuestion, 'id' | 'question' | 'reason' | 'source_agent_id' | 'source_run_id' | 'source_call_id'>
  t: Copy
}) {
  return (
    <div data-testid="worker-question-body">
      <p className="wb-task-message-content">{question.question}</p>
      <dl className="wb-details">
        <dt>{t('提问原因', 'Reason')}</dt>
        <dd className="wb-task-message-content">{question.reason}</dd>
        <dt>{t('问题', 'Question')}</dt>
        <dd>
          <code className="wb-wrap">{question.id}</code>
        </dd>
        <dt>{t('来源 Worker', 'Source worker')}</dt>
        <dd>
          <code className="wb-wrap">{question.source_agent_id}</code>
        </dd>
        <dt>{t('来源运行', 'Source Run')}</dt>
        <dd>
          <code className="wb-wrap">{question.source_run_id}</code>
        </dd>
        <dt>{t('来源调用', 'Source Call')}</dt>
        <dd>
          <code className="wb-wrap">{question.source_call_id}</code>
        </dd>
      </dl>
    </div>
  )
}

export function QuestionCandidateFacts({
  candidate,
  t,
}: {
  candidate: QuestionCandidate
  t: Copy
}) {
  const { config, snapshot } = candidate
  return (
    <section className="wb-disclosure" data-testid="question-candidate-facts">
      <h3>{t('冻结研究候选', 'Frozen research candidate')}</h3>
      <strong>{config.title}</strong>
      <p className="wb-task-message-content">{config.objective}</p>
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
        <dt>{t('输入哈希', 'Input hash')}</dt>
        <dd>
          <code className="wb-wrap">{snapshot.input_hash}</code>
        </dd>
        <dt>{t('模型', 'Model')}</dt>
        <dd>
          {snapshot.model.name} ·{' '}
          <code className="wb-wrap">{snapshot.model.id}</code>
        </dd>
        <dt>Provider</dt>
        <dd>{snapshot.model.kind}</dd>
        <dt>Endpoint</dt>
        <dd>
          <code className="wb-wrap">{snapshot.model.endpoint}</code>
        </dd>
        <dt>{t('模型名称', 'Model name')}</dt>
        <dd>
          <code className="wb-wrap">{snapshot.model.model}</code>
        </dd>
        <dt>{t('本轮调用上限', 'This Run call limit')}</dt>
        <dd>1</dd>
        <dt>{t('输出 Token 上限', 'Output token limit')}</dt>
        <dd>{config.max_output_tokens}</dd>
        <dt>{t('单次调用时限（秒）', 'Call timeout (seconds)')}</dt>
        <dd>{config.call_timeout_seconds}</dd>
        <dt>{t('本轮时限（分钟）', 'This Run timeout (minutes)')}</dt>
        <dd>{config.minutes}</dd>
        <dt>{t('冻结文件', 'Frozen files')}</dt>
        <dd>
          {snapshot.files.length
            ? snapshot.files.map((file) => (
                <div key={file.path}>
                  <code className="wb-wrap">{file.path}</code> · {file.bytes}{' '}
                  bytes · <code className="wb-wrap">{file.sha256}</code>
                </div>
              ))
            : t('未选择文件', 'No files selected')}
        </dd>
      </dl>
      {snapshot.reply && (
        <div data-testid="question-frozen-answer">
          <h4>{t('原问题与本次回答', 'Original question and this answer')}</h4>
          <p className="wb-task-message-content">{snapshot.reply.question}</p>
          <p className="wb-task-message-content">{snapshot.reply.reason}</p>
          <p className="wb-task-message-content">{snapshot.reply.answer}</p>
          <code className="wb-wrap">
            {snapshot.reply.source_run_id} · {snapshot.reply.source_call_id}
          </code>
        </div>
      )}
    </section>
  )
}

export function QuestionRunFacts({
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
  const facts = questionRunFacts(detail)
  if (!facts) return null
  const { candidate, projection } = facts
  const question = projection.question
  if (candidate.snapshot.reply && question)
    assertQuestionReply(candidate.snapshot.reply, question)
  return (
    <section data-testid="question-run-facts">
      <h3>{t('提问研究凭据', 'Clarification research facts')}</h3>
      <code className="wb-wrap">{projection.request_id}</code>
      {projection.result?.type === 'question' && (
        <p>
          <AppBadge tone="warning">
            {question?.state === 'pending'
              ? t('需要回答', 'Needs answer')
              : question?.state === 'answered'
                ? t('已授权回答接续', 'Answer continuation authorized')
                : t('问题已放弃', 'Question dismissed')}
          </AppBadge>
        </p>
      )}
      {question && (
        <>
          <QuestionBody question={question} t={t} />
          <p className="wb-muted">
            {t(
              '问题已持久保存；等待回答期间没有运行中的模型进程。这不是最终报告。',
              'The question is persisted; no model process waits for the answer. This is not a final report.',
            )}
          </p>
          {question.answer_run_id && (
            <AppButton
              label={t('打开回答运行', 'Open answer Run')}
              tone="ghost"
              href={`#run/${encodeURIComponent(question.answer_run_id)}`}
            />
          )}
          {question.answered_at && (
            <p>
              {t('回答入队授权时间', 'Answer queue authorization')}:{' '}
              {question.answered_at}
            </p>
          )}
          {question.dismissed_at && (
            <p>
              {t('放弃时间', 'Dismissed at')}: {question.dismissed_at}
            </p>
          )}
        </>
      )}
      <div className="wb-form-actions">
        {projection.call_id && (
          <AppButton
            label={t('打开调用', 'Open call')}
            tone="ghost"
            onClick={() => onCall(projection.call_id!)}
          />
        )}
        {projection.result?.type === 'report' && (
          <AppButton
            label={t('打开报告', 'Open report')}
            tone="ghost"
            onClick={() => {
              if (projection.result?.type === 'report')
                onArtifact(projection.result.artifact_id)
            }}
          />
        )}
      </div>
      <QuestionCandidateFacts candidate={candidate} t={t} />
    </section>
  )
}
