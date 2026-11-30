import { useEffect, useRef, useState } from 'react'
import { Check, FileSearch, Play, RefreshCw, Trash2 } from 'lucide-react'
import {
  AppBadge,
  AppButton,
  AppCheckbox,
  AppDialog,
  AppInput,
  AppNumber,
  AppSelect,
  AppTextArea,
} from '../components/ui'
import { AppDraftGuard } from '../components/ui/DraftGuard'
import { ApiError, type Model, type Task } from './api'
import type { Copy } from './state'
import {
  applyWorkerDispatch,
  fetchWorkerDispatch,
  newWorkerDispatchConfig,
  parseWorkerDispatchConfig,
  prepareWorkerDispatch,
  previewWorkerDispatch,
  type WorkerDispatchCandidate,
  type WorkerDispatchConfig,
  type WorkerDispatchJob,
} from './worker-dispatch'
import {
  cancelWorkbenchNavigation,
  confirmWorkbenchNavigation,
  registerWorkbenchNavigationBlocker,
} from './navigation-guard'

type Phase = 'edit' | 'preview' | 'prepared' | 'sending' | 'unknown' | 'applied'

export function WorkerDispatchDialog({
  task,
  models,
  enabled,
  initial,
  t,
  onClose,
  onRequestId,
  onStarted,
}: {
  task: Task
  models: Model[]
  enabled: boolean
  initial?: string
  t: Copy
  onClose: (settled: boolean) => void
  onRequestId: (requestId: string) => boolean
  onStarted: (job: WorkerDispatchJob) => void
}) {
  const [config, setConfig] = useState(newWorkerDispatchConfig)
  const [candidate, setCandidate] = useState<WorkerDispatchCandidate>()
  const [job, setJob] = useState<WorkerDispatchJob>()
  const [pending, setPending] = useState(initial)
  const [phase, setPhase] = useState<Phase>(initial ? 'unknown' : 'edit')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const mounted = useRef(true)
  const operation = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  const internal = useRef(false)
  const released = useRef(false)
  const navigationLeave = useRef(false)
  const identity = JSON.stringify({
    task,
    enabled,
    models: models.map(({ id, kind, name, endpoint, model, key_env }) => ({
      id,
      kind,
      name,
      endpoint,
      model,
      key_env,
    })),
  })
  const identityRef = useRef(identity)
  identityRef.current = identity
  const previewIdentity = useRef('')
  const latest = useRef({
    task,
    config,
    candidate,
    job,
    pending,
    phase,
    consent,
    enabled,
    identity,
  })
  latest.current = {
    task,
    config,
    candidate,
    job,
    pending,
    phase,
    consent,
    enabled,
    identity,
  }
  const busy = phase === 'sending' || phase === 'unknown'
  const dirty =
    !pending &&
    (Boolean(candidate) ||
      JSON.stringify(config) !== JSON.stringify(newWorkerDispatchConfig()))
  const guard = useRef({ dirty, busy })
  guard.current = { dirty, busy }
  const activeCandidate = candidate ?? job?.candidate
  const selectedModels = config.workers.map((worker) =>
    models.find((model) => model.id === worker.model_id),
  )
  const effectiveParallel =
    selectedModels.some((model) => model?.kind === 'codex_cli') ? 1 : config.parallel
  const sameTask = (left: Task, right: Task) =>
    left.id === right.id &&
    left.project_id === right.project_id &&
    left.title === right.title &&
    left.goal === right.goal &&
    left.acceptance === right.acceptance &&
    left.created_at === right.created_at &&
    JSON.stringify(left.files) === JSON.stringify(right.files)
  const current = Boolean(
    enabled &&
      (!activeCandidate || sameTask(activeCandidate.snapshot.task, task)) &&
      config.workers.every((worker, index) => {
        const model = selectedModels[index]
        return (
          model &&
          worker.files.every((file) => task.files.includes(file)) &&
          (!activeCandidate ||
            (activeCandidate.config.workers[index].key === worker.key &&
              activeCandidate.config.workers[index].title === worker.title &&
              activeCandidate.config.workers[index].objective === worker.objective &&
              activeCandidate.config.workers[index].model_id === worker.model_id &&
              JSON.stringify(activeCandidate.config.workers[index].files) ===
                JSON.stringify(worker.files) &&
              activeCandidate.snapshot.workers[index].model.id === model.id &&
              activeCandidate.snapshot.workers[index].model.kind === model.kind &&
              activeCandidate.snapshot.workers[index].model.endpoint === model.endpoint &&
              activeCandidate.snapshot.workers[index].model.model === model.model))
        )
      }),
  )
  const admissible = useRef(current)
  admissible.current = current

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      request.current?.abort()
      operation.current = false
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
    if (!initial) return
    internal.current = true
    let admitted = false
    try {
      admitted = onRequestId(initial)
    } finally {
      internal.current = false
    }
    if (admitted) void reconcile()
    else
      setError(
        t(
          '原请求地址未恢复，请保留原ID核对。',
          'The original request address could not be restored. Retain the original ID.',
        ),
      )
  }, [])
  useEffect(() => {
    if (
      !latest.current.pending &&
      previewIdentity.current &&
      previewIdentity.current !== identity
    ) {
      request.current?.abort()
      operation.current = false
      setCandidate(undefined)
      setPhase('edit')
      setError(
        t(
          '任务或模型已变化，请重新核对。',
          'Task or model bindings changed. Review the context again.',
        ),
      )
    }
  }, [identity])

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
  function changeWorker(index: 0 | 1, next: Partial<WorkerDispatchConfig['workers'][number]>) {
    if (operation.current || latest.current.pending) return
    setConfig((value) => {
      const workers = value.workers.map((worker, workerIndex) =>
        workerIndex === index ? { ...worker, ...next } : worker,
      ) as WorkerDispatchConfig['workers']
      return { ...value, workers }
    })
    setCandidate(undefined)
    setConsent(false)
    setError('')
    setPhase('edit')
  }
  function change(next: Partial<Omit<WorkerDispatchConfig, 'workers'>>) {
    if (operation.current || latest.current.pending) return
    setConfig((value) => ({ ...value, ...next }))
    setCandidate(undefined)
    setConsent(false)
    setError('')
    setPhase('edit')
  }
  function start() {
    operation.current = true
    setPhase('sending')
    setError('')
    setConsent(false)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    return controller
  }
  const live = (controller: AbortController) =>
    mounted.current &&
    !controller.signal.aborted &&
    request.current === controller
  function finish(controller: AbortController) {
    if (live(controller)) operation.current = false
  }
  function clearPrivateData() {
    setCandidate(undefined)
    setJob(undefined)
    setConfig(newWorkerDispatchConfig())
    setConsent(false)
  }
  function clearOnHardFailure(reason: unknown) {
    if (reason instanceof ApiError && [403, 404].includes(reason.status))
      clearPrivateData()
  }
  function accept(value: WorkerDispatchJob) {
    if (value.state === 'discarded') {
      setJob(undefined)
      setCandidate(undefined)
    } else {
      setJob(value)
      setCandidate(value.candidate)
      setConfig(value.candidate.config)
    }
    setConsent(false)
    if (value.state === 'discarded') closeNow(true)
    else if (value.state === 'prepared') setPhase('prepared')
    else if (value.run?.outcome_unknown) {
      setPhase('unknown')
      setError(
        t(
          'Worker 结果或费用未知，原请求保持锁定；只能核对，不能放弃或重发。',
          'Worker outcome or cost is unknown. The original request stays locked; check it without discarding or resending.',
        ),
      )
    } else {
      setPhase('applied')
      released.current = true
      cancelWorkbenchNavigation()
      onStarted(value)
    }
  }
  async function preview() {
    const state = latest.current
    if (operation.current || state.pending || !admissible.current) return
    try {
      parseWorkerDispatchConfig(state.config)
      if (state.config.workers.some((worker) => !worker.model_id)) throw new Error()
    } catch {
      setError(
        t(
          '请填写两个 Worker 的目标、模型和范围内预算。',
          'Enter both worker objectives, models, and bounded budgets.',
        ),
      )
      return
    }
    const controller = start()
    previewIdentity.current = state.identity
    try {
      const value = await previewWorkerDispatch(
        state.task,
        state.config,
        controller.signal,
      )
      if (!live(controller) || identityRef.current !== state.identity) return
      setCandidate(value)
      setPhase('preview')
    } catch (reason) {
      if (!live(controller) || identityRef.current !== state.identity) return
      clearOnHardFailure(reason)
      setPhase('edit')
      setError(
        reason instanceof ApiError && reason.status === 409
          ? t(
              '当前任务已有未结束的 Worker 派发，请先核对或放弃原请求。',
              'This task already has an unresolved worker dispatch. Reconcile or discard the original request first.',
            )
          : t(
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
      operation.current ||
      state.pending ||
      !state.candidate ||
      state.phase !== 'preview' ||
      !state.consent ||
      !admissible.current ||
      previewIdentity.current !== state.identity
    )
      return
    const id = crypto.randomUUID()
    internal.current = true
    let admitted = false
    try {
      admitted = onRequestId(id)
    } finally {
      internal.current = false
    }
    if (!admitted) {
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
      const value = await prepareWorkerDispatch(
        state.task,
        id,
        state.candidate,
        controller.signal,
      )
      if (!live(controller)) return
      accept(value)
    } catch (reason) {
      if (!live(controller)) return
      clearOnHardFailure(reason)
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
      (action === 'execute' && (!state.consent || !admissible.current))
    )
      return
    const controller = start()
    setDiscardOpen(false)
    try {
      const value = await applyWorkerDispatch(
        state.task.id,
        state.job,
        action,
        controller.signal,
      )
      if (!live(controller)) return
      accept(value)
    } catch (reason) {
      if (!live(controller)) return
      const knownRejection =
        reason instanceof ApiError && reason.status === 409
      if (action === 'execute' && state.job && state.pending) {
        try {
          const settled = await fetchWorkerDispatch(
            state.task.id,
            state.pending,
            controller.signal,
          )
          if (!live(controller)) return
          if (knownRejection && settled.state === 'prepared') {
            setJob(settled)
            setCandidate(settled.candidate)
            setConfig(settled.candidate.config)
            setConsent(false)
            setPhase('prepared')
            setError(reason.message)
            return
          }
          accept(settled)
          if (knownRejection) setError(reason.message)
          return
        } catch {
          if (knownRejection) {
            setConsent(false)
            setPhase('prepared')
            setError(reason.message)
            return
          }
          // A failed GET leaves the original request sticky and unknown.
        }
      }
      clearOnHardFailure(reason)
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
    const controller = start()
    try {
      const value = await fetchWorkerDispatch(
        state.task.id,
        state.pending,
        controller.signal,
      )
      if (!live(controller)) return
      if (
        state.job &&
        (value.candidate_hash !== state.job.candidate_hash ||
          JSON.stringify(value.candidate) !== JSON.stringify(state.job.candidate) ||
          (state.job.run_id !== null && value.run_id !== state.job.run_id) ||
          (state.job.state === 'applied' && value.state !== 'applied'))
      )
        throw new Error('worker_dispatch_receipt_changed')
      accept(value)
    } catch (reason) {
      if (!live(controller)) return
      clearOnHardFailure(reason)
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
        title={t('派发两个研究 Worker', 'Dispatch two research workers')}
        closeLabel={t('关闭', 'Close')}
        busy={busy}
        onClose={close}
      >
        <div className="wb-form wb-worker-dispatch" data-testid="worker-dispatch-dialog">
          <strong>{task.title}</strong>
          <p className="wb-muted">
            {t(
              '两个 Worker 各自使用一份冻结资料并只调用一次文本模型。准备不调用模型；没有自动规划、重试或工具权限。',
              'Each worker receives separate frozen input and makes one text-model request. Preparation calls no model; there is no hidden planner, retry, or tool access.',
            )}
          </p>
          {error && (
            <p role="alert" className="wb-error">
              {error}
            </p>
          )}
          {!enabled && (
            <p role="alert" className="wb-error">
              {t(
                'Worker 派发能力不可用。原请求仍可核对，已知准备可明确放弃。',
                'Worker dispatch is unavailable. You can still check the original request or explicitly discard a known preparation.',
              )}
            </p>
          )}
          {(phase === 'edit' || (phase === 'sending' && !candidate && !pending)) && (
            <>
              {config.workers.map((worker, index) => (
                <fieldset key={`worker-slot-${index}`} disabled={operation.current}>
                  <legend>
                    {t('Worker', 'Worker')} {index + 1}
                  </legend>
                  <AppInput
                    label={t('键', 'Key')}
                    value={worker.key}
                    maxLength={32}
                    onChange={(value) =>
                      changeWorker(index as 0 | 1, { key: value })
                    }
                  />
                  <AppInput
                    label={t('标题', 'Title')}
                    value={worker.title}
                    maxLength={100}
                    onChange={(value) =>
                      changeWorker(index as 0 | 1, { title: value })
                    }
                  />
                  <AppTextArea
                    label={t('目标', 'Objective')}
                    value={worker.objective}
                    maxLength={4000}
                    onChange={(value) =>
                      changeWorker(index as 0 | 1, {
                        objective: value,
                      })
                    }
                  />
                  <AppSelect
                    label={t('模型', 'Model')}
                    value={worker.model_id}
                    options={[
                      { value: '', label: t('请选择模型', 'Select a model') },
                      ...models
                        .filter((model) =>
                          ['chat_completions', 'codex_cli', 'pi_sdk'].includes(
                            model.kind,
                          ),
                        )
                        .map((model) => ({
                          value: model.id,
                          label: `${model.name} · ${model.model}`,
                        })),
                    ]}
                    onChange={(model_id) =>
                      changeWorker(index as 0 | 1, { model_id })
                    }
                  />
                  <fieldset>
                    <legend>{t('明确选择文件', 'Selected files')}</legend>
                    {!task.files.length && (
                      <p className="wb-muted">{t('无任务文件', 'No Task files')}</p>
                    )}
                    {task.files.map((file) => (
                      <AppCheckbox
                        key={file}
                        label={file}
                        value={worker.files.includes(file)}
                        onChange={(checked) =>
                          changeWorker(index as 0 | 1, {
                            files: checked
                              ? [...worker.files, file]
                              : worker.files.filter((path) => path !== file),
                          })
                        }
                      />
                    ))}
                  </fieldset>
                </fieldset>
              ))}
              <div className="wb-form-grid">
                <AppNumber
                  label={t('请求并行度', 'Requested parallelism')}
                  value={config.parallel}
                  min={1}
                  max={2}
                  onChange={(parallel) => change({ parallel: parallel as 1 | 2 })}
                />
                <AppNumber
                  label={t('每次输出 Token 上限', 'Output tokens per worker')}
                  value={config.max_output_tokens}
                  min={256}
                  max={8192}
                  onChange={(max_output_tokens) => change({ max_output_tokens })}
                />
                <AppNumber
                  label={t('单次调用时限（秒）', 'Call timeout (seconds)')}
                  value={config.call_timeout_seconds}
                  min={10}
                  max={180}
                  onChange={(call_timeout_seconds) => change({ call_timeout_seconds })}
                />
                <AppNumber
                  label={t('总时限（分钟）', 'Total timeout (minutes)')}
                  value={config.minutes}
                  min={1}
                  max={10}
                  onChange={(minutes) => change({ minutes })}
                />
              </div>
              <p className="wb-muted">
                {t('有效并行度', 'Effective parallelism')}: {effectiveParallel} ·{' '}
                {t('总模型调用上限', 'Total model-call limit')}: 2
              </p>
              <div className="wb-form-actions">
                <AppButton
                  label={t('核对 Worker 资料', 'Review worker context')}
                  icon={<FileSearch size={16} />}
                  disabled={busy || !current}
                  busy={phase === 'sending'}
                  onClick={() => void preview()}
                />
              </div>
            </>
          )}
          {activeCandidate && (
            <section className="wb-disclosure">
              <h3>{t('冻结 Worker 候选', 'Frozen worker candidate')}</h3>
              <p>
                {t('候选哈希', 'Candidate hash')}: <code>{activeCandidate.candidate_hash}</code>
              </p>
              <dl className="wb-details">
                <dt>{t('请求并行度', 'Requested parallelism')}</dt>
                <dd>{activeCandidate.config.parallel}</dd>
                <dt>{t('有效并行度', 'Effective parallelism')}</dt>
                <dd>
                  {activeCandidate.config.workers.some((worker) =>
                    activeCandidate.snapshot.workers.find(
                      (snapshot) => snapshot.key === worker.key,
                    )?.model.kind === 'codex_cli',
                  )
                    ? 1
                    : activeCandidate.config.parallel}
                </dd>
                <dt>{t('每次输出 Token 上限', 'Output tokens per worker')}</dt>
                <dd>{activeCandidate.config.max_output_tokens}</dd>
                <dt>{t('单次调用时限（秒）', 'Call timeout (seconds)')}</dt>
                <dd>{activeCandidate.config.call_timeout_seconds}</dd>
                <dt>{t('总时限（分钟）', 'Total timeout (minutes)')}</dt>
                <dd>{activeCandidate.config.minutes}</dd>
                <dt>{t('总模型调用上限', 'Total model-call limit')}</dt>
                <dd>2</dd>
              </dl>
              {activeCandidate.snapshot.workers.map((worker) => (
                <article key={worker.key}>
                  <strong>{worker.title}</strong>
                  <p>{worker.objective}</p>
                  <dl className="wb-details">
                    <dt>{t('模型', 'Model')}</dt>
                    <dd>
                      {worker.model.name} · <code>{worker.model.id}</code>
                    </dd>
                    <dt>{t('Provider', 'Provider')}</dt>
                    <dd>{worker.model.kind}</dd>
                    <dt>{t('Endpoint', 'Endpoint')}</dt>
                    <dd><code className="wb-wrap">{worker.model.endpoint}</code></dd>
                    <dt>{t('模型名称', 'Model name')}</dt>
                    <dd><code>{worker.model.model}</code></dd>
                    <dt>{t('输入哈希', 'Input hash')}</dt>
                    <dd><code className="wb-wrap">{worker.input_hash}</code></dd>
                    <dt>{t('冻结文件', 'Frozen files')}</dt>
                    <dd>
                      {worker.files.length ? (
                        worker.files.map((file) => (
                          <div key={file.path}>
                            <code>{file.path}</code> · {file.bytes} bytes ·{' '}
                            <code className="wb-wrap">{file.sha256}</code>
                          </div>
                        ))
                      ) : (
                        <span className="wb-muted">
                          {t('未选择文件', 'No files selected')}
                        </span>
                      )}
                    </dd>
                  </dl>
                </article>
              ))}
            </section>
          )}
          {pending && (
            <p className="wb-wrap">
              {t('原请求', 'Original request')}: <code>{pending}</code>
            </p>
          )}
          {job?.run_id && job.run?.outcome_unknown && (
            <p>
              <AppButton
                label={t('打开只读运行记录', 'Open read-only Run')}
                tone="ghost"
                href={`#run/${encodeURIComponent(job.run_id)}`}
                target="_blank"
                rel="noreferrer"
              />
            </p>
          )}
          {phase === 'preview' && (
            <>
              <AppCheckbox
                label={t(
                  '我已核对两个 Worker 的目标、模型、文件哈希、预算和有效并行度，确认冻结候选。',
                  'I reviewed both worker objectives, models, file hashes, budgets, and effective parallelism, and confirm this frozen candidate.',
                )}
                value={consent}
                onChange={setConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('返回修改', 'Back to edit')}
                  tone="ghost"
                  onClick={() => {
                    setCandidate(undefined)
                    setConsent(false)
                    setPhase('edit')
                  }}
                />
                <AppButton
                  label={t('准备 Worker 派发', 'Prepare worker dispatch')}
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
                  '我重新确认按上述冻结 Worker 资料和预算调用两个模型，费用与结果可能未知。',
                  'I give fresh consent to call both models with the frozen worker inputs and budgets; cost or outcome may be unknown.',
                )}
                value={consent}
                onChange={setConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('执行 Worker 派发', 'Execute worker dispatch')}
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
                <AppButton label={t('关闭', 'Close')} tone="ghost" onClick={close} />
              </div>
            </>
          )}
          {phase === 'unknown' && (
            <AppButton
              label={t('核对原 Worker 请求', 'Check original worker request')}
              icon={<RefreshCw size={16} />}
              onClick={() => void reconcile()}
            />
          )}
          {phase === 'applied' && (
            <p role="status">
              {t(
                '入队授权已确认，两个 Worker 的运行和报告请在本任务查看。',
                'Queue authorization is confirmed. Review both worker runs and reports in this Task.',
              )}
            </p>
          )}
        </div>
      </AppDialog>
      {discardOpen && phase === 'prepared' && (
        <AppDialog
          title={t('放弃 Worker 派发准备？', 'Discard worker dispatch preparation?')}
          closeLabel={t('保留准备', 'Keep preparation')}
          onClose={() => setDiscardOpen(false)}
        >
          <p>
            {t(
              '只放弃这个已知准备候选，原请求凭据保留。',
              'Discard this known prepared candidate and retain its original receipt.',
            )}
          </p>
          <div className="wb-form-actions">
            <AppButton label={t('保留准备', 'Keep preparation')} onClick={() => setDiscardOpen(false)} />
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
          title={t('放弃 Worker 草稿？', 'Discard worker draft?')}
          description={t('未准备的选择将丢失。', 'Unprepared selections will be lost.')}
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
