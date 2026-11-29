import { useEffect, useRef, useState } from 'react'
import { Check, FileSearch, Play, RefreshCw, Trash2 } from 'lucide-react'
import {
  AppBadge,
  AppButton,
  AppCheckbox,
  AppDialog,
  AppNumber,
  AppSelect,
} from '../components/ui'
import { AppDraftGuard } from '../components/ui/DraftGuard'
import type { Model, Task } from './api'
import type { Copy } from './state'
import type { TaskPlanScope } from './task-plan-scope'
import { sameTaskPlanScope } from './task-plan-scope'
import {
  applyPiToolRun,
  fetchPiToolRun,
  newPiToolConfig,
  parsePiToolConfig,
  preparePiToolRun,
  previewPiToolRun,
  samePiToolTask,
  type PiToolCandidate,
  type PiToolConfig,
  type PiToolJob,
} from './pi-tools'
import {
  cancelWorkbenchNavigation,
  confirmWorkbenchNavigation,
  registerWorkbenchNavigationBlocker,
} from './navigation-guard'
import './pi-tools.css'
import { PiToolCandidateFacts } from './PiToolCandidateFacts'

type Phase = 'edit' | 'preview' | 'prepared' | 'sending' | 'unknown' | 'applied'
export function PiToolRunDialog({
  task,
  models,
  enabled,
  initial,
  scopeKnown = true,
  currentScope,
  t,
  onClose,
  onRequestId,
  onStarted,
}: {
  task: Task
  models: Model[]
  enabled: boolean
  initial?: string
  scopeKnown?: boolean
  currentScope?: TaskPlanScope
  t: Copy
  onClose: (settled: boolean) => void
  onRequestId: (requestId: string) => boolean
  onStarted: (job: PiToolJob) => void
}) {
  const [config, setConfig] = useState(newPiToolConfig)
  const [candidate, setCandidate] = useState<PiToolCandidate>()
  const [job, setJob] = useState<PiToolJob>()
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
    scopeKnown,
    currentScope,
    models: models
      .filter((model) => model.kind === 'pi_sdk')
      .map(({ id, kind, name, model, endpoint, key_env, key_available }) => ({
        id,
        kind,
        name,
        model,
        endpoint,
        key_env,
        key_available,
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
      JSON.stringify(config) !== JSON.stringify(newPiToolConfig()))
  const guard = useRef({ busy, dirty })
  guard.current = { busy, dirty }
  const publicModel = (job?.candidate ?? candidate)?.snapshot.model
  const selectedModel = models.find(
    (model) =>
      model.id === (publicModel?.id ?? config.model_id) &&
      model.kind === 'pi_sdk',
  )
  const frozen = job?.candidate ?? candidate
  const current = Boolean(
    enabled &&
    scopeKnown &&
    selectedModel &&
    (!frozen ||
      (samePiToolTask(frozen.snapshot.task, task) &&
        sameTaskPlanScope(frozen.snapshot.task_plan_scope, currentScope) &&
        frozen.snapshot.model.name === selectedModel.name &&
        frozen.snapshot.model.kind === selectedModel.kind &&
        frozen.snapshot.model.endpoint === selectedModel.endpoint &&
        frozen.snapshot.model.model === selectedModel.model)),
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
    let admitted: boolean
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
    setConsent(false)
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
          '任务、模型或准入已变化，请重新核对。',
          'Task, model or admission changed. Review the context again.',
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
  function change(next: Partial<PiToolConfig>) {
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
    const controller = new AbortController()
    request.current?.abort()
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
  function accept(value: PiToolJob) {
    setJob(value)
    setCandidate(undefined)
    setConsent(false)
    if (value.state === 'discarded') {
      closeNow(true)
    } else if (value.state === 'prepared') {
      setPhase('prepared')
    } else if (value.run?.outcome_unknown) {
      setPhase('unknown')
      setError(
        t(
          '模型结果或费用未知，原请求保持锁定；只能核对，不能放弃或重发。',
          'The model outcome or cost is unknown. The original request stays locked; check it without discarding or resending.',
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
      parsePiToolConfig(state.config)
    } catch {
      setError(
        t(
          '请填写范围内的整数预算。',
          'Enter integer budgets within the allowed ranges.',
        ),
      )
      return
    }
    const controller = start()
    previewIdentity.current = state.identity
    try {
      const value = await previewPiToolRun(
        state.task,
        state.config,
        controller.signal,
      )
      if (!live(controller) || identityRef.current !== state.identity) return
      if (!sameTaskPlanScope(value.snapshot.task_plan_scope, currentScope))
        throw new Error('pi_tool_scope_changed')
      setCandidate(value)
      setPhase('preview')
    } catch {
      if (!live(controller) || identityRef.current !== state.identity) return
      setPhase('edit')
      setError(
        t(
          '资料核对失败，未准备候选或调用模型。',
          'Context review failed. No candidate was prepared or model called.',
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
    let admitted: boolean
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
      const value = await preparePiToolRun(
        state.task,
        id,
        state.candidate,
        controller.signal,
      )
      if (!live(controller)) return
      accept(value)
    } catch {
      if (!live(controller)) return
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
      const value = await applyPiToolRun(
        state.task.id,
        state.job,
        action,
        controller.signal,
      )
      if (!live(controller)) return
      accept(value)
    } catch {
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
    const controller = start()
    try {
      const value = await fetchPiToolRun(
        state.task.id,
        state.pending,
        controller.signal,
      )
      if (!live(controller)) return
      if (
        state.job &&
        (value.candidate_hash !== state.job.candidate_hash ||
          JSON.stringify(value.candidate) !==
            JSON.stringify(state.job.candidate) ||
          (state.job.run_id !== null && value.run_id !== state.job.run_id) ||
          (state.job.state === 'applied' && value.state !== 'applied'))
      )
        throw new Error('pi_tool_receipt_changed')
      if (
        state.candidate &&
        value.candidate_hash !== state.candidate.candidate_hash
      )
        throw new Error('pi_tool_candidate_changed')
      accept(value)
    } catch {
      if (!live(controller)) return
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
  const fields: Array<
    [keyof Omit<PiToolConfig, 'model_id' | 'files'>, string, number, number]
  > = [
    ['max_calls', t('模型调用上限', 'Model call limit'), 2, 8],
    ['max_tool_calls', t('工具调用上限', 'Tool call limit'), 1, 16],
    [
      'max_tool_result_bytes',
      t('累计工具结果字节上限', 'Cumulative tool result bytes'),
      256,
      65536,
    ],
    [
      'max_output_tokens',
      t('每次输出Token上限', 'Output tokens per call'),
      256,
      8192,
    ],
    [
      'call_timeout_seconds',
      t('单次调用时限（秒）', 'Call timeout (seconds)'),
      10,
      180,
    ],
    ['minutes', t('总时限（分钟）', 'Total timeout (minutes)'), 1, 10],
  ]
  return (
    <>
      <AppDialog
        title={t('Pi只读工具研究', 'Pi tool research')}
        closeLabel={t('关闭', 'Close')}
        busy={busy}
        onClose={close}
      >
        <div className="wb-form wb-pi-tools" data-testid="pi-tool-dialog">
          <strong>{task.title}</strong>
          <p className="wb-muted">
            {t(
              '工具仅能读取明确选中的冻结文件或进行字面文本搜索。准备不调用模型；执行将创建本任务的研究Run。',
              'Tools read explicitly selected frozen files or search literal text. Preparation calls no model; execution creates a research Run in this Task.',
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
                'Pi工具能力不可用。原请求仍可核对，已知准备可明确放弃。',
                'Pi tools are unavailable. You can still check the original request or explicitly discard a known preparation.',
              )}
            </p>
          )}
          {(phase === 'edit' ||
            (phase === 'sending' && !frozen && !pending)) && (
            <>
              <AppSelect
                label={t('Pi模型', 'Pi model')}
                value={config.model_id}
                options={[
                  { value: '', label: t('请选择模型', 'Select a model') },
                  ...models
                    .filter((model) => model.kind === 'pi_sdk')
                    .map((model) => ({
                      value: model.id,
                      label: `${model.name} · ${model.model}`,
                    })),
                ]}
                onChange={(model_id) => change({ model_id })}
              />
              <fieldset disabled={operation.current}>
                <legend>{t('明确选择文件', 'Selected files')}</legend>
                {!task.files.length && (
                  <p className="wb-muted">{t('无任务文件', 'No Task files')}</p>
                )}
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
              </fieldset>
              <div className="wb-form-grid">
                {fields.map(([key, label, min, max]) => (
                  <AppNumber
                    key={key}
                    label={label}
                    value={config[key]}
                    min={min}
                    max={max}
                    onChange={(value) => change({ [key]: value })}
                  />
                ))}
              </div>
              <div className="wb-form-actions">
                <AppButton
                  label={t('核对Pi工具资料', 'Review Pi tool context')}
                  icon={<FileSearch size={16} />}
                  disabled={busy || !current}
                  busy={phase === 'sending'}
                  onClick={() => void preview()}
                />
              </div>
            </>
          )}
          {frozen && <PiToolCandidateFacts candidate={frozen} t={t} />}
          {pending && (
            <p className="wb-wrap">
              {t('原请求', 'Original request')}: <code>{pending}</code>
            </p>
          )}
          {phase === 'preview' && (
            <>
              <AppCheckbox
                label={t(
                  '我已核对任务/项目元数据、所选模型、文件哈希、工具和全部预算，确认冻结候选。',
                  'I reviewed Task and Project metadata, the selected model, file hashes, tools and all budgets, and confirm freezing this candidate.',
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
                  label={t('准备Pi工具候选', 'Prepare Pi tool candidate')}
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
              {!current && (
                <p role="alert" className="wb-error">
                  {t(
                    '当前任务、模型或准入与冻结候选不符，执行已阻止。',
                    'Current Task, model or admission differs from the frozen candidate. Execution is blocked.',
                  )}
                </p>
              )}
              <AppCheckbox
                label={t(
                  '我重新确认按上述冻结资料、工具和预算调用Pi模型，费用与结果可能未知。',
                  'I give fresh consent to call the Pi model with this frozen context, toolset and budgets; cost or outcome may be unknown.',
                )}
                value={consent}
                onChange={setConsent}
              />
              <div className="wb-form-actions">
                <AppButton
                  label={t('运行Pi工具研究', 'Run Pi tool research')}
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
              label={t('核对原Pi工具请求', 'Check original Pi tool request')}
              icon={<RefreshCw size={16} />}
              onClick={() => void reconcile()}
            />
          )}
          {phase === 'applied' && (
            <p role="status">
              {t(
                '入队授权已确认，运行和报告结果请在本任务查看。',
                'Queue authorization is confirmed. Review Run and report results in this Task.',
              )}
            </p>
          )}
        </div>
      </AppDialog>
      {discardOpen && phase === 'prepared' && (
        <AppDialog
          title={t('放弃Pi工具准备？', 'Discard Pi tool preparation?')}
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
          title={t('放弃Pi工具草稿？', 'Discard Pi tool draft?')}
          description={t(
            '未准备的选择将丢失。',
            'Unprepared selections will be lost.',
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
