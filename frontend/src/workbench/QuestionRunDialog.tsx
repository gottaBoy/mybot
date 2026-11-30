import { useEffect, useRef, useState } from 'react'
import { Check, FileSearch, Play, RefreshCw, Trash2 } from 'lucide-react'
import {
  AppBadge,
  AppButton,
  AppCheckbox,
  AppDialog,
  AppInput,
  AppLoading,
  AppNumber,
  AppSelect,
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
  applyQuestionRun,
  assertQuestionReply,
  fetchQuestionJob,
  newAnswerConfig,
  newQuestionConfig,
  parseAnswerConfig,
  parseQuestionConfig,
  prepareQuestionRun,
  previewQuestionAnswer,
  previewQuestionRun,
  sameQuestionTask,
  sameQuestionValue,
  type AnswerConfig,
  type QuestionCandidate,
  type QuestionConfig,
  type QuestionJob,
} from './worker-questions'
import { QuestionBody, QuestionCandidateFacts } from './QuestionRunFacts'
import { fetchWorkerQuestionFacts } from './worker-question-source'

type Phase =
  | 'loading'
  | 'unavailable'
  | 'edit'
  | 'preview'
  | 'prepared'
  | 'sending'
  | 'unknown'
  | 'applied'
type SourceFacts = Awaited<ReturnType<typeof fetchWorkerQuestionFacts>>

export function QuestionRunDialog({
  task,
  project,
  models,
  enabled,
  executionReady,
  initial,
  questionId,
  scopeKnown,
  currentScope,
  t,
  onClose,
  onRequestId,
  onStarted,
}: {
  task: Task
  project?: Project
  models: Model[]
  enabled: boolean
  executionReady: boolean
  initial?: string
  questionId?: string
  scopeKnown: boolean
  currentScope?: TaskPlanScope
  t: Copy
  onClose: (settled: boolean) => void
  onRequestId: (id: string) => boolean
  onStarted: (job: QuestionJob) => void
}) {
  const [config, setConfig] = useState(newQuestionConfig)
  const [answer, setAnswer] = useState(newAnswerConfig)
  const [source, setSource] = useState<SourceFacts>()
  const [candidate, setCandidate] = useState<QuestionCandidate>()
  const [job, setJob] = useState<QuestionJob>()
  const [pending, setPending] = useState(initial)
  const [phase, setPhase] = useState<Phase>(
    initial ? 'unknown' : questionId ? 'loading' : 'edit',
  )
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const mounted = useRef(true)
  const operation = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  const requestTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )
  const internal = useRef(false)
  const released = useRef(false)
  const navigationLeave = useRef(false)
  const identity = JSON.stringify({
    task,
    project,
    enabled,
    executionReady,
    scopeKnown,
    currentScope,
    questionId,
    initial,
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
  const previewIdentity = useRef('')
  const consentIdentity = useRef('')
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
  const facts = frozen ?? source?.source.candidate
  const selected = models.find(
    (model) => model.id === (facts?.config.model_id ?? config.model_id),
  )
  const current = Boolean(
    enabled &&
    executionReady &&
    !denied &&
    scopeKnown &&
    project &&
    selected &&
    selected.key_available === true &&
    !(initial !== undefined && pending !== undefined && initial !== pending) &&
    ['chat_completions', 'codex_cli', 'pi_sdk'].includes(selected.kind) &&
    (!facts ||
      (sameQuestionTask(facts.snapshot.task, task) &&
        sameTaskPlanScope(facts.snapshot.task_plan_scope, currentScope) &&
        ['id', 'name', 'goal', 'notes'].every(
          (key) =>
            facts.snapshot.project[
              key as keyof typeof facts.snapshot.project
            ] === project[key as keyof Project],
        ) &&
        ['id', 'name', 'kind', 'endpoint', 'model'].every(
          (key) =>
            facts.snapshot.model[key as keyof typeof facts.snapshot.model] ===
            selected[key as keyof Model],
        ))) &&
    (!answerMode ||
      Boolean(
        source?.question.state === 'pending' &&
        (!questionId || source.question.id === questionId) &&
        (!frozen || frozen.snapshot.reply?.question_id === source.question.id),
      )),
  )
  const admissible = useRef(current)
  admissible.current = current
  const busy = ['loading', 'sending', 'unknown'].includes(phase)
  const dirty =
    !pending &&
    (Boolean(candidate) ||
      (answerMode
        ? JSON.stringify(answer) !== JSON.stringify(newAnswerConfig())
        : JSON.stringify(config) !== JSON.stringify(newQuestionConfig())))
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
      clearTimeout(requestTimeout.current)
      operation.current = false
      clearPrivate()
      setDenied(true)
      setPhase(latest.current.pending ? 'unknown' : 'unavailable')
      setError(
        t(
          '身份已失效，私有资料已清除；原请求标识保留。',
          'Authorization expired. Private facts were cleared; original request IDs are retained.',
        ),
      )
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      mounted.current = false
      request.current?.abort()
      clearTimeout(requestTimeout.current)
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
    if (initial) {
      void reconcile()
    } else if (questionId) void loadSource()
  }, [])
  useEffect(() => {
    setConsent(false)
    if (
      !latest.current.pending &&
      previewIdentity.current &&
      previewIdentity.current !== identity
    ) {
      request.current?.abort()
      clearTimeout(requestTimeout.current)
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
    setConfig(newQuestionConfig())
    setAnswer(newAnswerConfig())
    setSource(undefined)
    setCandidate(undefined)
    setJob(undefined)
    setConsent(false)
  }
  function hardFailure(reason: unknown) {
    if (reason instanceof ApiError && [401, 403, 404].includes(reason.status)) {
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
    clearTimeout(requestTimeout.current)
    const controller = new AbortController()
    request.current = controller
    requestTimeout.current = setTimeout(() => {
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
          '读取或操作超时。原请求标识保留；未确认的写入只能按原ID核对。',
          'The read or operation timed out. Original request IDs are retained; unresolved writes require original-ID reconciliation.',
        ),
      )
    }, 15_000)
    return controller
  }
  function finish(controller: AbortController) {
    if (request.current === controller) clearTimeout(requestTimeout.current)
    if (live(controller)) operation.current = false
  }
  function stamp(id: string) {
    internal.current = true
    let admitted = false
    try {
      admitted = onRequestId(id)
    } finally {
      internal.current = false
    }
    if (!admitted) {
      setConsent(false)
      setError(
        t(
          '原请求地址不匹配，未发送操作；请保留原ID核对。',
          'The original request address does not match. No operation was sent; retain the original ID.',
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
  function change(next: Partial<QuestionConfig>) {
    if (operation.current || latest.current.pending) return
    setConfig((value) => ({ ...value, ...next }))
    invalidate()
  }
  function changeAnswer(next: Partial<AnswerConfig>) {
    if (operation.current || latest.current.pending) return
    setAnswer((value) => ({ ...value, ...next }))
    invalidate()
  }
  function invalidate() {
    setCandidate(undefined)
    setConsent(false)
    setError('')
    setPhase('edit')
  }
  function confirmConsent(checked: boolean) {
    consentIdentity.current = checked ? latest.current.identity : ''
    setConsent(checked)
  }
  async function loadSource() {
    if (!questionId || operation.current) return
    const controller = start('loading')
    try {
      const value = await fetchWorkerQuestionFacts(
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
          '原问题与来源读取失败，未允许回答。',
          'The exact question and source could not be read. Answering is blocked.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function accept(value: QuestionJob, controller: AbortController) {
    const before = latest.current
    if (
      before.job &&
      (value.request_id !== before.job.request_id ||
        !sameQuestionValue(value.candidate, before.job.candidate) ||
        (before.job.run_id !== null && value.run_id !== before.job.run_id) ||
        (before.job.state === 'applied' && value.state !== 'applied'))
    )
      throw new Error('question_receipt_changed')
    if (value.state === 'prepared' && value.stage === 'answer') {
      const reply = value.candidate.snapshot.reply!
      const original = await fetchWorkerQuestionFacts(
        task.id,
        reply.question_id,
        controller.signal,
      )
      if (!live(controller)) return
      assertQuestionReply(reply, original.question)
      if (original.question.state !== 'pending')
        throw new Error('question_no_longer_pending')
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
          '模型结果或费用未知，原请求保持锁定；只能核对，不能放弃或重发。',
          'Model outcome or cost is unknown. The original request stays locked; check it without discarding or resending.',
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
    if (operation.current || state.pending || !admissible.current) return
    try {
      if (answerMode) parseAnswerConfig(state.answer)
      else parseQuestionConfig(state.config)
    } catch {
      setError(
        t(
          '请填写目标、模型或回答，并使用范围内的预算。',
          'Enter the objective, model or answer and bounded budgets.',
        ),
      )
      return
    }
    const controller = start()
    previewIdentity.current = state.identity
    try {
      const value =
        answerMode && state.source
          ? await previewQuestionAnswer(
              state.task,
              state.source.question,
              state.answer,
              state.source.source.candidate,
              controller.signal,
            )
          : await previewQuestionRun(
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
          '研究资料核对失败，未调用模型。请检查当前任务、来源和模型。',
          'Research context could not be verified. No model was called. Check the current Task, source and model.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function prepare() {
    const state = latest.current
    if (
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
    if (!stamp(id)) {
      setError(
        t(
          '原请求地址未保存，未发送准备请求。',
          'The original request address was not saved. Preparation was not sent.',
        ),
      )
      return
    }
    setPending(id)
    const controller = start()
    try {
      const value = await prepareQuestionRun(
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
          '准备结果未确认。请按原ID核对，不会重发准备请求。',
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
    if (!stamp(state.pending)) return
    const controller = start()
    setDiscardOpen(false)
    try {
      const value = await applyQuestionRun(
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
          const original = await fetchQuestionJob(
            task.id,
            state.pending!,
            controller.signal,
          )
          if (!live(controller)) return
          await accept(original, controller)
          if (original.state === 'prepared')
            setError(
              t(
                '操作未获授权，请重新核对并确认。',
                'The operation was not authorized. Review it and give fresh consent.',
              ),
            )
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
          '操作结果未确认。请按原ID核对，不会重发操作。',
          'The operation is unresolved. Check the original ID; it will not be resent.',
        ),
      )
    } finally {
      finish(controller)
    }
  }
  async function reconcile() {
    const state = latest.current
    if (operation.current || !state.pending) return
    if (!stamp(state.pending)) return
    const controller = start()
    try {
      const value = await fetchQuestionJob(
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
  const budget = answerMode ? answer : config
  const changeBudget = (next: Partial<AnswerConfig>) =>
    answerMode ? changeAnswer(next) : change(next)
  return (
    <>
      <AppDialog
        title={
          answerMode
            ? t('回答研究问题', 'Answer research question')
            : t('可提问研究', 'Research with clarification')
        }
        closeLabel={t('关闭', 'Close')}
        busy={busy}
        onClose={close}
      >
        <div
          className="wb-form wb-question-run"
          data-testid="question-run-dialog"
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
                '提问研究能力不可用。原请求仍可核对，已知准备可明确放弃。',
                'Clarification research is unavailable. Original requests remain readable; known preparations can be explicitly discarded.',
              )}
            </p>
          )}
          {facts && !current && (
            <p role="alert" className="wb-error">
              {t(
                '当前资料或执行准入尚未确认，执行同意已撤回。',
                'Current input or execution admission is unconfirmed. Execution consent was withdrawn.',
              )}
            </p>
          )}
          {phase === 'loading' && (
            <AppLoading
              label={t(
                '正在读取原问题与冻结来源',
                'Loading the exact question and frozen source',
              )}
            />
          )}
          {source && (
            <>
              <h3>{source.source.candidate.config.title}</h3>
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
                    onChange={(value) => changeAnswer({ answer: value })}
                    rows={5}
                  />
                ) : (
                  <>
                    <AppInput
                      label={t('Worker 标题', 'Worker title')}
                      value={config.title}
                      maxLength={100}
                      onChange={(title) => change({ title })}
                    />
                    <AppTextArea
                      label={t('Worker 目标', 'Worker objective')}
                      value={config.objective}
                      maxLength={4000}
                      onChange={(objective) => change({ objective })}
                    />
                    <AppSelect
                      label={t('模型', 'Model')}
                      value={config.model_id}
                      options={[
                        { value: '', label: t('请选择模型', 'Select a model') },
                        ...models
                          .filter((model) =>
                            [
                              'chat_completions',
                              'codex_cli',
                              'pi_sdk',
                            ].includes(model.kind),
                          )
                          .map((model) => ({
                            value: model.id,
                            label: `${model.name} · ${model.model}`,
                          })),
                      ]}
                      onChange={(model_id) => change({ model_id })}
                    />
                    <fieldset>
                      <legend>{t('明确选择文件', 'Selected files')}</legend>
                      {task.files.map((file) => (
                        <AppCheckbox
                          key={file}
                          label={file}
                          value={config.files.includes(file)}
                          onChange={(checked) =>
                            change({
                              files: checked
                                ? [...config.files, file]
                                : config.files.filter((path) => path !== file),
                            })
                          }
                        />
                      ))}
                      {!task.files.length && (
                        <p className="wb-muted">
                          {t('无任务文件', 'No Task files')}
                        </p>
                      )}
                    </fieldset>
                  </>
                )}
                <div className="wb-form-grid">
                  <AppNumber
                    label={t('输出 Token 上限', 'Output token limit')}
                    value={budget.max_output_tokens}
                    min={256}
                    max={8192}
                    onChange={(max_output_tokens) =>
                      changeBudget({ max_output_tokens })
                    }
                  />
                  <AppNumber
                    label={t('单次调用时限（秒）', 'Call timeout (seconds)')}
                    value={budget.call_timeout_seconds}
                    min={10}
                    max={180}
                    onChange={(call_timeout_seconds) =>
                      changeBudget({ call_timeout_seconds })
                    }
                  />
                  <AppNumber
                    label={t('本轮时限（分钟）', 'This Run timeout (minutes)')}
                    value={budget.minutes}
                    min={1}
                    max={10}
                    onChange={(minutes) => changeBudget({ minutes })}
                  />
                </div>
              </fieldset>
              <p className="wb-muted">
                {t(
                  '本轮最多1次模型调用；准备不调用模型。',
                  'This Run allows one model call; preparation calls no model.',
                )}
              </p>
              <AppButton
                label={t('核对研究资料', 'Review research context')}
                icon={<FileSearch size={16} />}
                busy={phase === 'sending'}
                disabled={busy || !current}
                onClick={() => void preview()}
              />
            </>
          )}
          {frozen && <QuestionCandidateFacts candidate={frozen} t={t} />}
          {!frozen && source && (
            <details className="wb-disclosure">
              <summary>{t('原始冻结资料', 'Original frozen context')}</summary>
              <QuestionCandidateFacts
                candidate={source.source.candidate}
                t={t}
              />
            </details>
          )}
          {pending && (
            <p className="wb-wrap">
              {t('原请求', 'Original request')}: <code>{pending}</code>
            </p>
          )}
          {job?.run_id && job.run?.outcome_unknown && (
            <AppButton
              label={t('打开只读运行记录', 'Open read-only Run')}
              tone="ghost"
              href={`#run/${encodeURIComponent(job.run_id)}`}
              target="_blank"
              rel="noreferrer"
            />
          )}
          {phase === 'preview' && (
            <>
              <AppCheckbox
                label={t(
                  '我已核对目标、模型、文件哈希、问题或回答及本轮预算，确认冻结候选。',
                  'I reviewed the objective, model, file hashes, question or answer and this Run budget, and confirm this frozen candidate.',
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
                  label={t('准备研究', 'Prepare research')}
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
                label={t(
                  '我重新确认按上述冻结资料和本轮预算调用一次模型；结果和费用可能未知。',
                  'I give fresh consent to one model call with the frozen input and this Run budget; cost or outcome may be unknown.',
                )}
                value={consent}
                onChange={confirmConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('执行研究', 'Execute research')}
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
              label={t('核对原研究请求', 'Check original research request')}
              icon={<RefreshCw size={16} />}
              disabled={operation.current}
              onClick={() => void reconcile()}
            />
          )}
          {phase === 'applied' && (
            <p role="status">
              {t(
                '入队授权已确认，请在本任务查看独立运行与结果。',
                'Queue authorization is confirmed. Review the independent Run and result in this Task.',
              )}
            </p>
          )}
        </div>
      </AppDialog>
      {discardOpen && phase === 'prepared' && (
        <AppDialog
          title={t('放弃研究准备？', 'Discard research preparation?')}
          closeLabel={t('保留准备', 'Keep preparation')}
          onClose={() => setDiscardOpen(false)}
        >
          <p>
            {t(
              '只放弃这个已知准备候选；原凭据保留，尚待回答的问题保持待回答。',
              'Discard only this known prepared candidate. Its receipt is retained and a pending question stays pending.',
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
          title={t('放弃研究草稿？', 'Discard research draft?')}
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
