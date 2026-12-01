import { useEffect, useRef, useState } from 'react'
import { Check, FileSearch, Play, RefreshCw, Trash2 } from 'lucide-react'
import {
  AppBadge,
  AppButton,
  AppCheckbox,
  AppDialog,
  AppLoading,
  AppNumber,
  AppTextArea,
} from '../components/ui'
import { AppDraftGuard } from '../components/ui/DraftGuard'
import { ApiError, type Model, type Project, type Task } from './api'
import type { Copy } from './state'
import { sameTaskPlanScope, type TaskPlanScope } from './task-plan-scope'
import {
  cancelWorkbenchNavigation,
  confirmWorkbenchNavigation,
  registerWorkbenchNavigationBlocker,
} from './navigation-guard'
import {
  newAnswerConfig,
  parseAnswerConfig,
  sameQuestionTask,
  sameQuestionValue as same,
  type AnswerConfig,
} from './worker-questions'
import {
  applyQuestionDispatch,
  assertDispatchReply,
  fetchQuestionDispatch,
  newQuestionDispatchConfig,
  parseQuestionDispatchConfig,
  prepareQuestionDispatch,
  previewDispatchAnswer,
  previewQuestionDispatch,
  type QuestionDispatchCandidate,
  type QuestionDispatchConfig,
  type QuestionDispatchJob,
} from './question-dispatch'
import {
  fetchDispatchQuestionFacts,
  QuestionDispatchCandidateFacts,
} from './QuestionDispatchFacts'
import { QuestionBody } from './QuestionRunFacts'
import {
  ResearchBudgetFields,
  ResearchWorkerFields,
} from './ResearchWorkerFields'

type Phase =
  | 'loading'
  | 'unavailable'
  | 'edit'
  | 'preview'
  | 'prepared'
  | 'sending'
  | 'unknown'
  | 'applied'
type SourceFacts = Awaited<ReturnType<typeof fetchDispatchQuestionFacts>>

export function QuestionDispatchDialog({
  task,
  project,
  models,
  enabled,
  executionReady,
  initial,
  questionId,
  initialAction = false,
  scopeKnown,
  currentScope,
  t,
  onClose,
  onRequestId,
  onActionRequestId,
  onStarted,
}: {
  task: Task
  project?: Project
  models: Model[]
  enabled: boolean
  executionReady: boolean
  initial?: string
  initialAction?: boolean
  questionId?: string
  scopeKnown: boolean
  currentScope?: TaskPlanScope
  t: Copy
  onClose: (settled: boolean) => void
  onRequestId: (id: string) => boolean
  onActionRequestId: (id: string) => boolean
  onStarted: (job: QuestionDispatchJob) => void
}) {
  const [config, setConfig] = useState(newQuestionDispatchConfig)
  const [answer, setAnswer] = useState(newAnswerConfig)
  const [source, setSource] = useState<SourceFacts>()
  const [candidate, setCandidate] = useState<QuestionDispatchCandidate>()
  const [job, setJob] = useState<QuestionDispatchJob>()
  const [pending, setPending] = useState(initial)
  const [recordedRunId, setRecordedRunId] = useState<string>()
  const [phase, setPhase] = useState<Phase>(
    initial ? 'unknown' : questionId ? 'loading' : 'edit',
  )
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const mounted = useRef(true),
    operation = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const internal = useRef(false),
    released = useRef(false),
    navigationLeave = useRef(false)
  const actionIntent = useRef(initialAction)
  if (initialAction) actionIntent.current = true
  const identity = JSON.stringify({
    task,
    project,
    enabled,
    executionReady,
    scopeKnown,
    currentScope,
    questionId,
    initial,
    initialAction,
    models: models.map(
      ({ id, name, kind, endpoint, model, key_env, key_available }) => ({
        id,
        name,
        kind,
        endpoint,
        model,
        key_env,
        key_available,
      }),
    ),
  })
  const identityRef = useRef(identity)
  identityRef.current = identity
  const previewIdentity = useRef(''),
    consentIdentity = useRef('')
  const latest = useRef({
    task,
    config,
    answer,
    source,
    candidate,
    job,
    pending,
    phase,
    consent,
    identity,
  })
  latest.current = {
    task,
    config,
    answer,
    source,
    candidate,
    job,
    pending,
    phase,
    consent,
    identity,
  }
  const answerMode = Boolean(
    questionId || job?.stage === 'answer' || candidate?.stage === 'answer',
  )
  const frozen = job?.candidate ?? candidate
  const original = source?.source.candidate
  const facts = frozen ?? original
  const workers =
    facts?.snapshot.workers.filter(
      (worker) => !answerMode || worker.key === source?.question.worker_key,
    ) ?? []
  const selected = facts
    ? workers.map((worker) =>
        models.find((model) => model.id === worker.model.id),
      )
    : config.workers.map((worker) =>
        models.find((model) => model.id === worker.model_id),
      )
  const current = Boolean(
    enabled &&
    executionReady &&
    !denied &&
    scopeKnown &&
    project &&
    !(initial !== undefined && pending !== undefined && initial !== pending) &&
    selected.length === (answerMode ? 1 : 2) &&
    selected.every(
      (model, index) =>
        model?.key_available === true &&
        ['chat_completions', 'codex_cli', 'pi_sdk'].includes(model.kind) &&
        (!facts ||
          ['id', 'name', 'kind', 'endpoint', 'model'].every(
            (field) =>
              workers[index].model[
                field as keyof (typeof workers)[number]['model']
              ] === model[field as keyof Model],
          )),
    ) &&
    (!facts ||
      (sameQuestionTask(facts.snapshot.task, task) &&
        sameTaskPlanScope(facts.snapshot.task_plan_scope, currentScope) &&
        ['id', 'name', 'goal', 'notes'].every(
          (field) =>
            facts.snapshot.project[
              field as keyof typeof facts.snapshot.project
            ] === project[field as keyof Project],
        ))) &&
    (!answerMode ||
      (source?.question.state === 'pending' &&
        !source.group.outcome_unknown &&
        !source.group.active_run_ids.length &&
        (!questionId || source.question.id === questionId) &&
        (!frozen ||
          frozen.snapshot.reply?.question_id === source.question.id))),
  )
  const admissible = useRef(current)
  admissible.current = current
  const busy = ['loading', 'sending', 'unknown'].includes(phase)
  const dirty =
    !pending &&
    (Boolean(candidate) ||
      (answerMode
        ? !same(answer, newAnswerConfig())
        : !same(config, newQuestionDispatchConfig())))
  const guard = useRef({ dirty, busy })
  guard.current = { dirty, busy }
  const live = (controller: AbortController) =>
    mounted.current &&
    !controller.signal.aborted &&
    request.current === controller

  useEffect(() => {
    mounted.current = true
    const unauthorized = () => {
      request.current?.abort()
      clearTimeout(timeout.current)
      operation.current = false
      admissible.current = false
      clearPrivate()
      setDenied(true)
      setPhase(latest.current.pending ? 'unknown' : 'unavailable')
      setError(
        t(
          '身份已失效，原请求标识保留。',
          'Authorization expired. Original request IDs are retained.',
        ),
      )
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      mounted.current = false
      request.current?.abort()
      clearTimeout(timeout.current)
      operation.current = false
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [])
  useEffect(() => {
    const unregister = registerWorkbenchNavigationBlocker({
      getState: () =>
        internal.current || released.current
          ? { dirty: false, busy: false }
          : guard.current,
      onBlocked: () => {
        if (!guard.current.busy) {
          navigationLeave.current = true
          setLeaveOpen(true)
        }
      },
      onReset: () => setLeaveOpen(false),
    })
    const unload = (event: BeforeUnloadEvent) => {
      if (!released.current && (guard.current.dirty || guard.current.busy)) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', unload)
    return () => {
      unregister()
      window.removeEventListener('beforeunload', unload)
    }
  }, [])
  useEffect(() => {
    if (initial) void reconcile()
    else if (questionId) void loadSource()
  }, [])
  useEffect(() => {
    setConsent(false)
    if (
      !latest.current.pending &&
      previewIdentity.current &&
      previewIdentity.current !== identity
    ) {
      request.current?.abort()
      clearTimeout(timeout.current)
      operation.current = false
      setCandidate(undefined)
      setPhase('edit')
      setError(
        t(
          '任务、模型或准入已变化，请重新核对。',
          'Task, model or admission changed. Review the context again.',
        ),
      )
    }
  }, [identity])

  function clearPrivate() {
    setConfig(newQuestionDispatchConfig())
    setAnswer(newAnswerConfig())
    setSource(undefined)
    setCandidate(undefined)
    setJob(undefined)
    setConsent(false)
  }
  function hardFailure(reason: unknown) {
    if (reason instanceof ApiError && [401, 403, 404].includes(reason.status)) {
      admissible.current = false
      clearPrivate()
      if (reason.status !== 404) setDenied(true)
    }
  }
  function start(next: Phase = 'sending') {
    operation.current = true
    setPhase(next)
    setConsent(false)
    setError('')
    request.current?.abort()
    clearTimeout(timeout.current)
    const controller = new AbortController()
    request.current = controller
    timeout.current = setTimeout(() => {
      if (!live(controller)) return
      controller.abort()
      operation.current = false
      setConsent(false)
      setPhase(
        latest.current.pending
          ? 'unknown'
          : questionId && !latest.current.source
            ? 'unavailable'
            : 'edit',
      )
      setError(
        t(
          '操作超时。未知写入只可按原ID核对。',
          'The operation timed out. Unresolved writes require original-ID reconciliation.',
        ),
      )
    }, 15_000)
    return controller
  }
  function finish(controller: AbortController) {
    if (request.current === controller) clearTimeout(timeout.current)
    if (live(controller)) operation.current = false
  }
  function stamp(id: string, action = actionIntent.current) {
    internal.current = true
    let admitted = false
    try {
      admitted = action ? onActionRequestId(id) : onRequestId(id)
    } finally {
      internal.current = false
    }
    if (admitted && action) actionIntent.current = true
    if (!admitted) {
      setConsent(false)
      setError(
        t(
          '原请求地址不匹配，未发送操作；保留原ID。',
          'The original request address does not match. No operation was sent; retain its ID.',
        ),
      )
    }
    return admitted
  }
  function closeNow(settled = false) {
    released.current = true
    cancelWorkbenchNavigation()
    onClose(settled)
  }
  function close() {
    if (guard.current.busy || operation.current) return
    if (guard.current.dirty) {
      navigationLeave.current = false
      setLeaveOpen(true)
    } else closeNow()
  }
  function invalidate() {
    setCandidate(undefined)
    setConsent(false)
    setError('')
    setPhase('edit')
  }
  function change(next: Partial<QuestionDispatchConfig>) {
    if (operation.current || latest.current.pending) return
    setConfig((value) => ({ ...value, ...next }))
    invalidate()
  }
  function changeAnswer(next: Partial<AnswerConfig>) {
    if (operation.current || latest.current.pending) return
    setAnswer((value) => ({ ...value, ...next }))
    invalidate()
  }
  function confirmConsent(checked: boolean) {
    consentIdentity.current = checked ? latest.current.identity : ''
    setConsent(checked)
  }
  async function loadSource() {
    if (!mounted.current || !questionId || operation.current) return
    const controller = start('loading')
    try {
      const value = await fetchDispatchQuestionFacts(
        task.id,
        questionId,
        controller.signal,
      )
      if (!live(controller)) return
      setSource(value)
      setPhase(value.question.state === 'pending' ? 'edit' : 'unavailable')
      if (value.question.state !== 'pending')
        setError(
          t(
            '此问题已回答或放弃，不能再次回答。',
            'This question was answered or dismissed and cannot be answered again.',
          ),
        )
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unavailable')
      setError(
        t(
          '原问题、组与来源读取失败，未允许回答。',
          'The exact question, group and source could not be read. Answering is blocked.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function accept(
    value: QuestionDispatchJob,
    controller: AbortController,
  ) {
    const before = latest.current
    if (
      before.job &&
      (value.request_id !== before.job.request_id ||
        value.group_request_id !== before.job.group_request_id ||
        !same(value.candidate, before.job.candidate) ||
        (before.job.run_id !== null && value.run_id !== before.job.run_id) ||
        (before.job.state === 'applied' && value.state !== 'applied'))
    )
      throw new Error('dispatch_receipt_changed')
    if (value.run_id) setRecordedRunId(value.run_id)
    if (value.state === 'prepared' && actionIntent.current) {
      setJob(value)
      setCandidate(value.candidate)
      setConfig(value.candidate.config)
      setConsent(false)
      setPhase('unknown')
      setError(
        t(
          '原执行或放弃请求仍未确认；prepared 读取可能早于在途操作。只核对原ID，不能再执行或放弃。',
          'The original execute or discard request is unresolved. A prepared read may precede an in-flight operation. Check only the original ID; do not execute or discard again.',
        ),
      )
      return
    }
    if (value.state === 'prepared' && value.stage === 'answer') {
      const reply = value.candidate.snapshot.reply!
      const original = await fetchDispatchQuestionFacts(
        task.id,
        reply.question_id,
        controller.signal,
      )
      if (!live(controller)) return
      assertDispatchReply(reply, original.question)
      if (original.question.state !== 'pending')
        throw new Error('dispatch_question_no_longer_pending')
      const worker = original.source.candidate.snapshot.workers.find(
        (worker) => worker.key === reply.worker_key,
      )!
      const frozenWorker = value.candidate.snapshot.workers[0]
      if (
        !same(
          value.candidate.config.workers[0],
          original.source.candidate.config.workers.find(
            (worker) => worker.key === reply.worker_key,
          ),
        ) ||
        !same(worker.model, frozenWorker.model) ||
        !same(worker.files, frozenWorker.files)
      )
        throw new Error('dispatch_answer_source_changed')
      setSource(original)
      setAnswer({
        answer: reply.answer,
        max_output_tokens: value.candidate.config.max_output_tokens,
        call_timeout_seconds: value.candidate.config.call_timeout_seconds,
        minutes: value.candidate.config.minutes,
      })
    }
    if (!live(controller)) return
    setConsent(false)
    if (value.state === 'discarded') {
      closeNow(true)
      return
    }
    setJob(value)
    setCandidate(value.candidate)
    setConfig(value.candidate.config)
    if (value.state === 'prepared') setPhase('prepared')
    else if (value.run?.outcome_unknown) {
      setPhase('unknown')
      setError(
        t(
          '组内结果或费用未知；原请求保持锁定，只能核对。',
          'A group outcome or cost is unknown. The original request stays locked; check it without discarding or resending.',
        ),
      )
    } else {
      setPhase('applied')
      released.current = true
      cancelWorkbenchNavigation()
      try {
        onStarted(value)
      } catch {
        setError(
          t(
            '入队授权已确认，但界面刷新失败。',
            'Queue authorization is confirmed, but the view could not refresh.',
          ),
        )
      }
    }
  }
  async function preview() {
    const state = latest.current
    if (
      !mounted.current ||
      operation.current ||
      state.pending ||
      !admissible.current
    )
      return
    try {
      if (answerMode) parseAnswerConfig(state.answer)
      else parseQuestionDispatchConfig(state.config)
    } catch {
      setError(
        t(
          '请填写 Worker 目标、模型或回答，并核对预算范围。',
          'Enter worker objectives, models or an answer and bounded budgets.',
        ),
      )
      return
    }
    const controller = start()
    previewIdentity.current = state.identity
    try {
      const value =
        answerMode && state.source
          ? await previewDispatchAnswer(
              state.task,
              state.source.question,
              state.answer,
              state.source.source.candidate,
              controller.signal,
            )
          : await previewQuestionDispatch(
              state.task,
              state.config,
              controller.signal,
            )
      if (!live(controller) || identityRef.current !== state.identity) return
      setCandidate(value)
      setPhase('preview')
    } catch (reason) {
      if (!live(controller) || identityRef.current !== state.identity) return
      hardFailure(reason)
      setPhase('edit')
      setError(
        t(
          'Worker 资料核对失败，未调用模型。',
          'Worker context could not be verified. No model was called.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function prepare() {
    const state = latest.current
    if (
      !mounted.current ||
      operation.current ||
      state.pending ||
      state.phase !== 'preview' ||
      !state.candidate ||
      !state.consent ||
      consentIdentity.current !== state.identity ||
      !admissible.current ||
      previewIdentity.current !== state.identity
    )
      return
    const id = crypto.randomUUID()
    if (!stamp(id)) return
    setPending(id)
    const controller = start()
    try {
      const value = await prepareQuestionDispatch(
        state.task,
        id,
        state.candidate,
        controller.signal,
      )
      if (!live(controller)) return
      await accept(value, controller)
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unknown')
      setError(
        t(
          '准备结果未确认；只核对原ID，不会重发。',
          'Preparation is unresolved. Check the original ID; preparation will not be resent.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function apply(action: 'execute' | 'discard') {
    const state = latest.current
    if (
      !mounted.current ||
      operation.current ||
      state.phase !== 'prepared' ||
      !state.job ||
      state.job.state !== 'prepared' ||
      state.pending !== state.job.request_id ||
      (action === 'execute' &&
        (!state.consent ||
          consentIdentity.current !== state.identity ||
          !admissible.current))
    )
      return
    if (!stamp(state.pending, true)) return
    const controller = start()
    setDiscardOpen(false)
    try {
      const value = await applyQuestionDispatch(
        task.id,
        state.job,
        action,
        controller.signal,
      )
      if (!live(controller)) return
      await accept(value, controller)
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      if (!(
        reason instanceof ApiError && [401, 403, 404].includes(reason.status)
      )) {
        try {
          const original = await fetchQuestionDispatch(
            task.id,
            state.pending!,
            controller.signal,
          )
          if (!live(controller)) return
          await accept(original, controller)
          return
        } catch (readReason) {
          if (!live(controller)) return
          hardFailure(readReason)
        }
      }
      if (!live(controller)) return
      setPhase('unknown')
      setError(
        t(
          '操作结果未确认；只核对原ID，不会重发。',
          'The operation is unresolved. Check the original ID; it will not be resent.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function reconcile() {
    const state = latest.current
    if (
      !mounted.current ||
      operation.current ||
      !state.pending ||
      !stamp(state.pending)
    )
      return
    const controller = start()
    try {
      const value = await fetchQuestionDispatch(
        state.task.id,
        state.pending,
        controller.signal,
      )
      if (!live(controller)) return
      await accept(value, controller)
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unknown')
      setError(
        t(
          '原请求仍未确认。404不表示在途请求已结束；保留原ID。',
          'The original request is unresolved. A 404 does not prove an in-flight request ended; retain the original ID.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  return (
    <>
      <AppDialog
        title={
          answerMode
            ? t('回答 Worker 问题', 'Answer worker question')
            : t(
                '派发两个可提问 Worker',
                'Dispatch two workers with clarification',
              )
        }
        closeLabel={t('关闭', 'Close')}
        busy={busy}
        onClose={close}
      >
        <div
          className="wb-form wb-question-run"
          data-testid="question-dispatch-dialog"
        >
          <strong>{task.title}</strong>
          {error && (
            <p role="alert" className="wb-error">
              {error}
            </p>
          )}
          {!enabled && (
            <p role="alert" className="wb-error">
              {t(
                '能力不可用；原请求仍可核对，已知准备可放弃。',
                'The capability is unavailable. Original requests remain readable; known preparations can be explicitly discarded.',
              )}
            </p>
          )}
          {facts && !current && (
            <p role="alert" className="wb-error">
              {t(
                '当前资料或准入未确认，执行同意已撤回。',
                'Current input or admission is unconfirmed. Execution consent was withdrawn.',
              )}
            </p>
          )}
          {phase === 'loading' && (
            <AppLoading
              label={t(
                '正在读取精确问题与来源',
                'Loading the exact question and source',
              )}
            />
          )}
          {source && (
            <>
              <h3>
                {
                  source.source.candidate.snapshot.workers.find(
                    (worker) => worker.key === source.question.worker_key,
                  )?.title
                }
              </h3>
              <QuestionBody question={source.question} t={t} />
            </>
          )}
          {phase === 'unavailable' && questionId && !pending && (
            <AppButton
              label={t('重新读取原问题', 'Read exact question again')}
              icon={<RefreshCw size={16} />}
              onClick={() => void loadSource()}
            />
          )}
          {(phase === 'edit' ||
            (phase === 'sending' && !candidate && !pending)) && (
            <>
              <fieldset disabled={operation.current || denied}>
                {answerMode ? (
                  <AppTextArea
                    label={t('本次回答', 'This answer')}
                    value={answer.answer}
                    maxLength={4000}
                    rows={5}
                    onChange={(value) => changeAnswer({ answer: value })}
                  />
                ) : (
                  <>
                    {config.workers.map((worker, index) => (
                      <ResearchWorkerFields
                        key={`worker-slot-${index}`}
                        worker={worker}
                        index={index}
                        task={task}
                        models={models}
                        disabled={operation.current || denied}
                        t={t}
                        onChange={(next) =>
                          change({
                            workers: config.workers.map((item, slot) =>
                              slot === index ? { ...item, ...next } : item,
                            ),
                          })
                        }
                      />
                    ))}
                    <AppNumber
                      label={t('请求并行度', 'Requested parallelism')}
                      value={config.parallel}
                      min={1}
                      max={2}
                      onChange={(parallel) =>
                        change({ parallel: parallel as 1 | 2 })
                      }
                    />
                  </>
                )}
                <ResearchBudgetFields
                  budget={answerMode ? answer : config}
                  t={t}
                  onChange={(next) =>
                    answerMode ? changeAnswer(next) : change(next)
                  }
                />
              </fieldset>
              <p className="wb-muted">
                {answerMode
                  ? t(
                      '本轮只调用所选 Worker 一次，准备不调用模型。',
                      'This Run calls only the selected worker once; preparation calls no model.',
                    )
                  : t(
                      '初始两次调用分别发送各自选定资料。后续回答各需新预算、新同意和新 Run。',
                      'The two initial calls each send only their selected input. Each later answer requires a new budget, fresh consent and a new Run.',
                    )}
              </p>
              {!answerMode && (
                <p>
                  {t('有效并行度', 'Effective parallelism')}:{' '}
                  {selected.some((model) => model?.kind === 'codex_cli')
                    ? 1
                    : config.parallel}
                </p>
              )}
              <AppButton
                label={t(
                  '核对 Worker 问答资料',
                  'Review worker clarification context',
                )}
                icon={<FileSearch size={16} />}
                disabled={busy || !current}
                busy={phase === 'sending'}
                onClick={() => void preview()}
              />
            </>
          )}
          {frozen && (
            <QuestionDispatchCandidateFacts candidate={frozen} t={t} />
          )}
          {!frozen && original && (
            <details className="wb-disclosure">
              <summary>
                {t(
                  '此 Worker 原始冻结资料',
                  'This worker original frozen context',
                )}
              </summary>
              <QuestionDispatchCandidateFacts
                candidate={original}
                selectedWorkerKey={source?.question.worker_key}
                t={t}
              />
            </details>
          )}
          {pending && (
            <p className="wb-wrap">
              {t('原请求', 'Original request')}: <code>{pending}</code>
            </p>
          )}
          {phase === 'unknown' && recordedRunId && (
            <AppButton
              label={t('打开只读运行记录', 'Open read-only Run')}
              tone="ghost"
              href={`#run/${encodeURIComponent(recordedRunId)}`}
              target="_blank"
              rel="noreferrer"
            />
          )}
          {phase === 'preview' && (
            <>
              <AppCheckbox
                label={t(
                  '我已核对各 Worker 目标、模型、文件哈希、问题或回答及预算，确认冻结候选。',
                  'I reviewed the worker objectives, models, file hashes, question or answer and budgets, and confirm this frozen candidate.',
                )}
                value={consent}
                onChange={confirmConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('返回修改', 'Back to edit')}
                  tone="ghost"
                  onClick={invalidate}
                />
                <AppButton
                  label={t('准备 Worker 问答', 'Prepare worker clarification')}
                  icon={<Check size={16} />}
                  disabled={!consent || !current}
                  onClick={() => void prepare()}
                />
              </div>
            </>
          )}
          {phase === 'prepared' && (
            <>
              <AppBadge tone="warning">
                {t('已准备，尚未调用模型', 'Prepared; no model called')}
              </AppBadge>
              <AppCheckbox
                label={
                  answerMode
                    ? t(
                        '我重新确认按冻结资料与本轮预算调用所选 Worker 一次；费用或结果可能未知。',
                        'I give fresh consent to one selected-worker call with this frozen input and Run budget; cost or outcome may be unknown.',
                      )
                    : t(
                        '我重新确认按各自冻结资料与预算调用两个 Worker；费用或结果可能未知。',
                        'I give fresh consent to two worker calls with their separate frozen inputs and budgets; cost or outcome may be unknown.',
                      )
                }
                value={consent}
                onChange={confirmConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('执行 Worker 问答', 'Execute worker clarification')}
                  icon={<Play size={16} />}
                  disabled={!consent || !current}
                  onClick={() => void apply('execute')}
                />
                <AppButton
                  label={t('放弃准备', 'Discard preparation')}
                  icon={<Trash2 size={16} />}
                  tone="ghost"
                  onClick={() => setDiscardOpen(true)}
                />
                <AppButton
                  label={t('关闭', 'Close')}
                  tone="ghost"
                  onClick={close}
                />
              </div>
            </>
          )}
          {phase === 'unknown' && (
            <AppButton
              label={t(
                '核对原 Worker 问答请求',
                'Check original worker clarification request',
              )}
              icon={<RefreshCw size={16} />}
              disabled={operation.current}
              onClick={() => void reconcile()}
            />
          )}
          {phase === 'applied' && (
            <p role="status">
              {t(
                '入队授权已确认，请核对本任务的独立 Run。',
                'Queue authorization is confirmed. Review the independent Run in this Task.',
              )}
            </p>
          )}
        </div>
      </AppDialog>
      {discardOpen && phase === 'prepared' && (
        <AppDialog
          title={t(
            '放弃 Worker 问答准备？',
            'Discard worker clarification preparation?',
          )}
          closeLabel={t('保留准备', 'Keep preparation')}
          onClose={() => setDiscardOpen(false)}
        >
          <p>
            {t(
              '只放弃已知准备候选，原凭据保留，待回答问题保持待回答。',
              'Discard only the known prepared candidate. Its receipt is retained; pending questions remain pending.',
            )}
          </p>
          <div className="wb-form-actions">
            <AppButton
              label={t('保留准备', 'Keep preparation')}
              onClick={() => setDiscardOpen(false)}
            />
            <AppButton
              label={t('确认放弃准备', 'Confirm discard')}
              icon={<Trash2 size={16} />}
              tone="destructive"
              onClick={() => void apply('discard')}
            />
          </div>
        </AppDialog>
      )}
      {leaveOpen && (
        <AppDraftGuard
          title={t(
            '放弃 Worker 问答草稿？',
            'Discard worker clarification draft?',
          )}
          description={t(
            '未准备的输入将丢失。',
            'Unprepared input will be lost.',
          )}
          keepLabel={t('继续编辑', 'Keep editing')}
          discardLabel={t('放弃草稿', 'Discard draft')}
          onKeep={() => {
            setLeaveOpen(false)
            cancelWorkbenchNavigation()
          }}
          onDiscard={() => {
            released.current = true
            setLeaveOpen(false)
            if (navigationLeave.current) confirmWorkbenchNavigation()
            else closeNow()
          }}
        />
      )}
    </>
  )
}
