import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  GitBranch,
  MessageSquare,
  Pause,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Workflow,
} from 'lucide-react'
import {
  AppBadge,
  AppButton,
  AppCheckbox,
  AppDialog,
  AppSelect,
} from '../components/ui'
import { AppMarkdown } from '../components/ui/Markdown'
import { AppAvatarGroup } from '../components/ui/Avatars'
import { ApiError, api, post, type Artifact, type RunDetail } from './api'
import { resolveCallSelection } from './call-selection'
import { recordedRunWorkflow } from './run-workflow'
import {
  recordedRunExecution,
  runControlAllowed,
  type RunControl,
  type ExecutionProjection,
} from './run-execution'
import {
  parseCodingTest,
  recordedCodingCandidate,
  parseCodeCheckpoint,
  codingProfileLabel,
  type CodingTest,
} from './coding'
import './coding-results.css'
import { CodingTestHistory } from './CodingTestHistory'
import {
  codingTestHistory,
  codingTestStateLabel,
  type CodingTestHistory as TestHistory,
} from './coding-test-history'
import { runStageTitle } from './run-stages'
import { parseArtifactSources } from './task-artifacts'
import { parseAnyDependencyGate } from './task-plans'
import { parseTaskPlanScope } from './task-plan-scope'
import { TaskDependencyFacts } from './TaskPlanPanel'
import { pushWorkbenchNavigation } from './navigation-guard'
import { PiToolRunFacts, piToolRunFacts } from './PiToolRunFacts'
import {
  WorkerDispatchRunFacts,
  workerDispatchRunFacts,
} from './WorkerDispatchRunFacts'
import { QuestionRunFacts, questionRunFacts } from './QuestionRunFacts'
import {
  assertDispatchRunGroup,
  QuestionDispatchGroupPanel,
  QuestionDispatchRunFacts,
  questionDispatchRunFacts,
  useDispatchGroupFacts,
} from './QuestionDispatchFacts'
import { isTaskReadIdentifier } from './task-query'
import { allowWorkbenchNavigation, WORKBENCH_NAVIGATION_EVENT } from './navigation-guard'
import {
  activeStatuses,
  errorText,
  preferredArtifact,
  statusText,
  statusTone,
  usageSummary,
  type Copy,
  type Locale,
} from './state'

const RunGraph = lazy(() =>
  import('./RunGraph').then((module) => ({ default: module.RunGraph })),
)
const AppTranscript = lazy(() =>
  import('../components/ui/Transcript').then((module) => ({
    default: module.AppTranscript,
  })),
)
const RunRecovery = lazy(() =>
  import('./RunRecovery').then((module) => ({ default: module.RunRecovery })),
)

export function RunWorkspace({
  runId,
  t,
  locale,
  legacyUrl,
  embedded = false,
  expectedTaskId,
  initialTab = 'work',
  executionContractRequired = false,
  presentedDispatchGroupId,
  externalBlocked = false,
}: {
  runId?: string
  t: Copy
  locale: Locale
  legacyUrl: string
  embedded?: boolean
  expectedTaskId?: string
  initialTab?: 'work' | 'artifacts'
  executionContractRequired?: boolean
  presentedDispatchGroupId?: string
  externalBlocked?: boolean
}) {
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [tab, setTab] = useState<string>(initialTab)
  const [artifactId, setArtifactId] = useState('')
  const [callId, setCallId] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [consent, setConsent] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [recoveryMode, setRecoveryMode] = useState<'retry' | 'resume' | null>(
    null,
  )
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [recoveryUncertain, setRecoveryUncertain] = useState(false)
  const request = useRef<AbortController | null>(null)
  const admission = useRef({
    detail,
    runId,
    expectedTaskId,
    blocked: true,
    executionContractRequired,
  })
  admission.current = {
    detail,
    runId,
    expectedTaskId,
    blocked:
      externalBlocked ||
      refreshing ||
      !!busy ||
      !!error ||
      !detail ||
      detail.run.id !== runId ||
      (expectedTaskId !== undefined && detail.task.id !== expectedTaskId),
    executionContractRequired,
  }
  let execution: ExecutionProjection | undefined
  let executionError = ''
  if (detail) {
    try {
      execution = recordedRunExecution(detail, executionContractRequired)
    } catch (reason) {
      executionError = reason instanceof Error ? reason.message : String(reason)
      admission.current.blocked = true
    }
  }
  const dispatchProjection = detail && !executionError ? questionDispatchRunFacts(detail)?.projection : undefined
  const dispatchGroupRead = useDispatchGroupFacts(
    dispatchProjection?.task_id, dispatchProjection?.group_request_id, detail,
  )
  let dispatchGroupError = Boolean(dispatchGroupRead.error)
  if (dispatchProjection) {
    if (!dispatchGroupRead.facts || dispatchGroupRead.busy) admission.current.blocked = true
    else {
      try { assertDispatchRunGroup(detail!, dispatchGroupRead.facts) }
      catch { dispatchGroupError = true }
    }
    if (dispatchGroupError) admission.current.blocked = true
  }
  useEffect(() => {
    if (!detail || detail.run.id !== runId) return
    const select = (event?: Event) => {
      if (event && !allowWorkbenchNavigation(event)) return
      const url = new URL(window.location.href)
      const [route, query = ''] = url.hash.slice(1).split('?')
      if (route !== `run/${encodeURIComponent(runId ?? '')}`) return
      const params = new URLSearchParams(query)
      const artifacts = params.getAll('runArtifact'), calls = params.getAll('runCall')
      if (artifacts.length + calls.length !== 1) return
      const artifact = artifacts[0], call = calls[0]
      if (artifact && isTaskReadIdentifier(artifact)) {
        if (!detail.artifacts.some((item) => item.id === artifact)) {
          setDetail(null)
          setError(t('精确来源成果不可用。', 'The exact source artifact is unavailable.'))
          return
        }
        setArtifactId(artifact); setTab('artifacts')
      }
      if (call && isTaskReadIdentifier(call)) {
        if (!detail.calls.some((item) => item.id === call)) {
          setDetail(null)
          setError(t('精确来源调用不可用。', 'The exact source Call is unavailable.'))
          return
        }
        setCallId(call); setTab('calls')
      }
    }
    select()
    window.addEventListener(WORKBENCH_NAVIGATION_EVENT, select)
    return () => window.removeEventListener(WORKBENCH_NAVIGATION_EVENT, select)
  }, [runId, detail])
  const canControl = (control: RunControl, sourceId = runId) => {
    const current = admission.current
    return (
      !!current.detail &&
      !current.blocked &&
      current.runId === sourceId &&
      current.detail.run.id === sourceId &&
      (current.expectedTaskId === undefined ||
        current.detail.task.id === current.expectedTaskId) &&
      runControlAllowed(
        current.detail,
        control,
        current.executionContractRequired,
      )
    )
  }
  const refresh = useCallback(async () => {
    if (!runId) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    admission.current.blocked = true
    setRefreshing(true)
    try {
      const next = await api<RunDetail>(`/runs/${encodeURIComponent(runId)}`, {
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (
        !next?.run ||
        next.run.id !== runId ||
        !next.task ||
        next.run.task_id !== next.task.id ||
        (expectedTaskId !== undefined && next.task.id !== expectedTaskId) ||
        !next.project ||
        next.project.id !== next.task.project_id
      ) {
        setDetail(null)
        throw new Error(
          locale === 'zh'
            ? '运行与当前任务不匹配。'
            : 'The run does not belong to this task.',
        )
      }
      try {
        recordedRunExecution(next, executionContractRequired)
        recordedRunWorkflow(next.run.context)
        if (next.run.context.artifacts !== undefined)
          parseArtifactSources(next.run.context.artifacts, next.task.id)
        recordedCodingCandidate(next.run.context, next.task.id)
        piToolRunFacts(next)
        if (next.run.context.mode === 'bounded-workers-v1')
          workerDispatchRunFacts(next)
        questionRunFacts(next)
        questionDispatchRunFacts(next)
        if (next.run.context.task_dependencies !== undefined)
          parseAnyDependencyGate(
            next.run.context.task_dependencies,
            next.task.id,
          )
        if (next.run.context.task_plan_scope !== undefined)
          parseTaskPlanScope(next.run.context.task_plan_scope, next.task.id)
      } catch (reason) {
        setDetail(null)
        throw reason
      }
      if (!controller.signal.aborted) {
        setDetail(next)
        setError('')
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setConfirmCancel(false)
        setConsent(false)
        if (
          reason instanceof ApiError &&
          [401, 403, 404].includes(reason.status)
        )
          setDetail(null)
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    } finally {
      if (!controller.signal.aborted) setRefreshing(false)
    }
  }, [runId, expectedTaskId, locale, executionContractRequired])
  useEffect(() => {
    void refresh()
    return () => request.current?.abort()
  }, [refresh])
  useEffect(() => {
    if (!detail || !activeStatuses.has(detail.run.status)) return
    const timer = window.setInterval(() => {
      if (!document.hidden && !refreshing && !busy) void refresh()
    }, 2500)
    return () => clearInterval(timer)
  }, [detail, refresh, refreshing, busy])
  async function mutate(
    key: string,
    path: string,
    body: unknown,
    sourceId: string,
  ) {
    if (
      admission.current.blocked ||
      admission.current.detail?.run.id !== sourceId ||
      admission.current.runId !== sourceId ||
      (['pause', 'cancel'].includes(key) &&
        !canControl(key as RunControl, sourceId))
    )
      return
    admission.current.blocked = true
    setBusy(key)
    setError('')
    try {
      await post(path, body)
      if (admission.current.runId !== sourceId) return
      setConfirmCancel(false)
      await refresh()
      if (admission.current.runId === sourceId)
        window.dispatchEvent(new Event('mybot:task-evidence-changed'))
      if (admission.current.runId === sourceId &&
          admission.current.detail?.run.context.mode === 'question-workers-v1')
        window.dispatchEvent(new Event('mybot:question-dispatch-changed'))
    } catch (reason) {
      if (admission.current.runId !== sourceId) return
      if (reason instanceof ApiError && [401, 403, 404].includes(reason.status))
        setDetail(null)
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (admission.current.runId === sourceId) setBusy('')
    }
  }
  const when = (value: string) =>
    new Date(value).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  const badge = (status: string) => (
    <AppBadge tone={statusTone(status)}>{statusText(status, t)}</AppBadge>
  )
  if (
    !runId ||
    !detail ||
    !!executionError ||
    detail.run.id !== runId ||
    (expectedTaskId !== undefined && detail.task.id !== expectedTaskId)
  )
    return (
      <div className="wb-empty">
        <GitBranch size={28} />
        <h1>
          {!runId
            ? t('尚无运行可查看', 'No run to view')
            : error || executionError || t('正在读取运行记录', 'Loading run')}
        </h1>
        <div className="wb-inline">
          <AppButton
            label={t('返回工作台', 'Back to workbench')}
            href="#workbench"
          />
          {runId && (error || executionError) && (
            <AppButton
              label={t('重新读取', 'Retry loading')}
              onClick={() => void refresh()}
            />
          )}
        </div>
      </div>
    )
  const { run, task, project, agents, calls, artifacts, events, harness } =
    detail
  const coding = run.context.mode === 'coding-v1'
  const piTools = run.context.mode === 'pi-tools-v1'
  const workerDispatch = run.context.mode === 'bounded-workers-v1'
  const questionWorker = run.context.mode === 'question-worker-v1'
  const questionDispatch = run.context.mode === 'question-workers-v1'
  const controls = {
    pause: canControl('pause'),
    cancel: canControl('cancel'),
    retry: canControl('retry'),
    resume: canControl('resume') && !recoveryUncertain,
    history: canControl('history'),
  }
  const codingCandidate = recordedCodingCandidate(run.context, task.id)
  let codeCheckpoint: ReturnType<typeof parseCodeCheckpoint> | undefined
  let checkpointError = false
  let testHistory: TestHistory | undefined
  let selectedTest: CodingTest | undefined
  let testError = false
  if (coding) {
    try {
      testHistory = codingTestHistory(detail)
    } catch {
      testError = true
    }
  }
  const recordedWorkflow = recordedRunWorkflow(run.context)
  const callSelection = resolveCallSelection(callId, calls)
  const artifact =
    artifacts.find((item) => item.id === artifactId) ??
    preferredArtifact(artifacts)
  if (artifact?.kind === 'test_result') {
    try {
      const result = coding
        ? testHistory?.rows.find((row) => row.artifactId === artifact.id)?.result
        : parseCodingTest(artifact.content)
      if (!result) throw new Error('coding_test_source_unavailable')
      if (
        codingCandidate &&
        result.profile !== codingCandidate.snapshot.profile
      )
        throw new Error('coding_test_profile_mismatch')
      selectedTest = result
    } catch {
      testError = true
    }
  }
  const summary = usageSummary(calls)
  if (artifact?.kind === 'code_checkpoint') {
    try {
      codeCheckpoint = parseCodeCheckpoint(artifact.content, task.id, run.id)
    } catch {
      checkpointError = true
    }
  }
  const report = preferredArtifact(artifacts)
  let workerDispatchError = false
  if (workerDispatch) {
    try {
      workerDispatchRunFacts(detail)
    } catch {
      workerDispatchError = true
    }
  }
  const decisionText = (value: string) =>
    value === 'pending' ? t('待审查', 'Awaiting review') : statusText(value, t)
  const artifactView = artifact ? (
    <>
      <div className="wb-artifact-toolbar">
        <FileText size={17} />
        <strong>{t('工作成果', 'Artifacts')}</strong>
        <span>{artifacts.length}</span>
      </div>
      {artifacts.length > 1 && (
        <div className="wb-artifact-select">
          <AppSelect
            label={t('选择成果', 'Select artifact')}
            hiddenLabel
            value={artifact.id}
            options={artifacts.map((item) => ({
              value: item.id,
              label: item.title,
            }))}
            onChange={setArtifactId}
          />
        </div>
      )}
      <article className="wb-artifact-content">
        <div className="wb-inline">
          <AppBadge tone={statusTone(artifact.decision)}>
            {decisionText(artifact.decision)}
          </AppBadge>
          <small className="wb-muted">{artifact.kind}</small>
        </div>
        <h2>{artifact.title}</h2>
        <p className="wb-hint">{when(artifact.created_at)}</p>
        {['diff', 'incremental_diff'].includes(artifact.kind) ? (
          <pre className="wb-coding-log" tabIndex={0} data-testid="coding-diff">
            {artifact.content}
          </pre>
        ) : artifact.kind === 'code_checkpoint' ? (
          codeCheckpoint && !checkpointError ? (
            <div data-testid="code-checkpoint">
              <p>
                {t('代码快照轮次', 'Code snapshot round')}{' '}
                {codeCheckpoint.round}
              </p>
              <code className="wb-wrap">{codeCheckpoint.origin_hash}</code>
              {codeCheckpoint.files.map((file) => (
                <details key={file.path} className="wb-disclosure">
                  <summary>
                    {file.path} · {file.bytes} bytes
                  </summary>
                  <pre className="wb-coding-log">{file.content}</pre>
                </details>
              ))}
            </div>
          ) : (
            <p role="alert" className="wb-error">
              {t(
                '代码检查点无法验证。',
                'Code checkpoint could not be verified.',
              )}
            </p>
          )
        ) : artifact.kind === 'test_result' ? (
          selectedTest ? (
            <>
              <dl className="wb-details">
                <dt>{t('测试框架', 'Test profile')}</dt>
                <dd>{codingProfileLabel(selectedTest.profile)}</dd>
                <dt>{t('测试结果', 'Test result')}</dt>
                <dd>
                  {selectedTest.passed
                    ? t('通过', 'Passed')
                    : t('未通过', 'Did not pass')}
                </dd>
                <dt>
                  {selectedTest.profile === 'node-test'
                    ? t('测试项', 'Test cases')
                    : t('实际测试数', 'Tests run')}
                </dt>
                <dd>{selectedTest.tests_run}</dd>
                <dt>{t('退出码', 'Exit code')}</dt>
                <dd>{selectedTest.exit_code}</dd>
                <dt>{t('实际命令参数', 'Actual command arguments')}</dt>
                <dd>
                  <code className="wb-wrap">
                    {JSON.stringify(selectedTest.command)}
                  </code>
                </dd>
                <dt>{t('耗时', 'Duration')}</dt>
                <dd>{selectedTest.duration_ms} ms</dd>
                <dt>{t('轮次', 'Attempt')}</dt>
                <dd>
                  {selectedTest.round === 0
                    ? codingCandidate?.snapshot.reconciliation
                      ? t(
                          '人工核对后的起点基线',
                          'Reviewed starting point baseline',
                        )
                      : codingCandidate?.snapshot.continuation
                        ? t('继承代码基线', 'Inherited code baseline')
                        : t('原始基线', 'Original baseline')
                    : selectedTest.round}
                </dd>
              </dl>
              <pre
                className="wb-coding-log"
                tabIndex={0}
                data-testid="coding-test-output"
              >
                {selectedTest.output}
              </pre>
            </>
          ) : (
            <p role="alert" className="wb-error">
              {t('测试证据无法验证。', 'Test evidence could not be verified.')}
            </p>
          )
        ) : (
          <AppMarkdown>{artifact.content}</AppMarkdown>
        )}
      </article>
      <div className="wb-artifact-actions">
        <AppButton
          label={t('接受方案', 'Accept')}
          icon={<Check size={15} />}
          size="sm"
          disabled={
            admission.current.blocked || artifact.decision === 'accepted'
          }
          busy={busy === 'accept'}
          onClick={() =>
            void mutate(
              'accept',
              `/artifacts/${artifact.id}/decision`,
              {
                decision: 'accepted',
              },
              run.id,
            )
          }
        />
        <AppButton
          label={t('要求修改', 'Request changes')}
          icon={<Pencil size={15} />}
          size="sm"
          disabled={
            admission.current.blocked ||
            artifact.decision === 'changes_requested'
          }
          busy={busy === 'changes'}
          onClick={() =>
            void mutate(
              'changes',
              `/artifacts/${artifact.id}/decision`,
              {
                decision: 'changes_requested',
              },
              run.id,
            )
          }
        />
        <AppButton
          label={t('下载成果', 'Download artifact')}
          icon={<Download size={16} />}
          iconOnly
          size="sm"
          tone="ghost"
          onClick={() => downloadArtifact(artifact)}
        />
      </div>
    </>
  ) : (
    <div className="wb-empty">
      <FileCheck2 size={28} />
      <h2>{t('等待研究成果', 'Waiting for artifacts')}</h2>
    </div>
  )
  return (
    <>
      {error && (
        <div role="alert" className="wb-error wb-banner">
          <span>{error}</span>
          <AppButton
            label={t('重新同步', 'Resync')}
            icon={<RefreshCw size={15} />}
            size="sm"
            onClick={() => void refresh()}
          />
        </div>
      )}
      <div
        className={`wb-run-heading${embedded ? ' wb-run-embedded-heading' : ''}`}
      >
        <div>
          <a
            className="wb-text-link"
            href={embedded ? `#run/${run.id}` : `#project/${project.id}`}
          >
            <ArrowLeft size={14} />
            {embedded
              ? t('完整运行工作区', 'Full run workspace')
              : project.name}
          </a>
          {embedded ? (
            <h2>
              {t('运行', 'Run')} {run.id.slice(0, 8)}
            </h2>
          ) : (
            <>
              <h1>{task.title}</h1>
              <p className="wb-muted">{task.goal}</p>
            </>
          )}
        </div>
        <div className="wb-inline">
          <AppButton
            label={t('刷新运行', 'Refresh run')}
            tone="ghost"
            icon={<RefreshCw size={16} />}
            iconOnly
            busy={refreshing}
            onClick={() => void refresh()}
          />
          {runControlAllowed(detail, 'pause', executionContractRequired) && (
            <AppButton
              label={t('暂停', 'Pause')}
              icon={<Pause size={16} />}
              busy={busy === 'pause'}
              disabled={!controls.pause}
              onClick={() =>
                void mutate('pause', `/runs/${run.id}/pause`, {}, run.id)
              }
            />
          )}
          {runControlAllowed(detail, 'cancel', executionContractRequired) && (
            <AppButton
              label={t('取消', 'Cancel')}
              icon={<Square size={14} />}
              disabled={!controls.cancel}
              onClick={() => {
                if (!canControl('cancel', run.id)) return
                setConsent(false)
                setConfirmCancel(true)
              }}
            />
          )}
          {runControlAllowed(detail, 'history', executionContractRequired) && (
            <AppButton
              label={t('恢复请求记录', 'Recovery request history')}
              icon={<RotateCcw size={15} />}
              disabled={!controls.history}
              onClick={() => {
                if (!canControl('history', run.id)) return
                setRecoveryMode('retry')
                setRecoveryOpen(true)
              }}
            />
          )}
          {runControlAllowed(detail, 'retry', executionContractRequired) && (
            <>
              <AppButton
                label={
                  recoveryUncertain
                    ? t('核对恢复请求', 'Check recovery request')
                    : t('重试与资源', 'Retry & resources')
                }
                icon={<RotateCcw size={15} />}
                disabled={!controls.retry}
                onClick={() => {
                  if (!canControl('retry', run.id)) return
                  if (!recoveryUncertain) setRecoveryMode('retry')
                  setRecoveryOpen(true)
                }}
              />
              {runControlAllowed(detail, 'resume', executionContractRequired) &&
                !recoveryUncertain && (
                  <AppButton
                    label={t('继续运行', 'Resume')}
                    icon={<ArrowRight size={15} />}
                    disabled={!controls.resume}
                    onClick={() => {
                      if (!canControl('resume', run.id) || recoveryUncertain)
                        return
                      setRecoveryMode('resume')
                      setRecoveryOpen(true)
                    }}
                  />
                )}
              <AppButton
                label={t('旧版：重试与资源', 'Classic: retry & resources')}
                icon={<ExternalLink size={15} />}
                tone="ghost"
                href={`${legacyUrl}/#run/${run.id}`}
                target="_blank"
                rel="noreferrer"
                disabled={!controls.retry}
              />
            </>
          )}
        </div>
      </div>
      {execution && (
        <details className="wb-disclosure" data-testid="run-execution">
          <summary className="wb-wrap">
            <code>
              {execution.harness.id} v{execution.harness.version}
            </code>
            {' · '}
            {execution.tool_scope === 'isolated_tests'
              ? t('隔离测试', 'Isolated tests')
              : execution.tool_scope === 'frozen_read_search'
                ? t('冻结文件读取与搜索', 'Frozen file read & search')
                : t('无工具', 'No tools')}
          </summary>
          <dl className="wb-details">
            <dt>{t('已绑定模型', 'Recorded models')}</dt>
            <dd>
              {execution.models.map((model) => (
                <div key={model.model_id}>
                  <code className="wb-wrap">{model.model_id}</code>
                  {' · '}
                  {model.provider}
                  {' · '}
                  {model.invocation}
                </div>
              ))}
            </dd>
            <dt>{t('取消范围', 'Cancellation scope')}</dt>
            <dd>
              {t(
                '仅请求本地停止；上游处理及费用可能仍未知。',
                'Local stop request only; upstream processing and costs may remain unknown.',
              )}
            </dd>
          </dl>
        </details>
      )}
      <div
        className="wb-run-workflow-binding"
        data-testid="run-workflow-binding"
      >
        <GitBranch size={16} />
        {questionDispatch ? (
          <AppBadge tone="neutral">{t('双 Worker 问答', 'Two-worker clarification')}</AppBadge>
        ) : questionWorker ? (
          <AppBadge tone="neutral">{t('可提问研究', 'Research with clarification')}</AppBadge>
        ) : piTools ? (
          <AppBadge tone="neutral">
            {t('Pi只读工具研究', 'Pi tool research')}
          </AppBadge>
        ) : workerDispatch ? (
          <AppBadge tone="neutral">
            {t('有界 Worker 派发', 'Bounded worker dispatch')}
          </AppBadge>
        ) : coding ? (
          <AppBadge tone="neutral">
            {t('隔离实现与测试', 'Isolated implementation & tests')}
          </AppBadge>
        ) : recordedWorkflow ? (
          <>
            <AppBadge tone="neutral">
              {recordedWorkflow.version === null
                ? t('内置流程快照', 'Built-in workflow snapshot')
                : `Workflow v${recordedWorkflow.version}`}
            </AppBadge>
            <details className="wb-disclosure">
              <summary>{recordedWorkflow.definition.name}</summary>
              <pre>{JSON.stringify(recordedWorkflow, null, 2)}</pre>
            </details>
          </>
        ) : (
          <span className="wb-muted">
            {t(
              '此历史运行未记录工作流版本',
              'Workflow version was not recorded for this historical run',
            )}
          </span>
        )}
      </div>
      {questionDispatch && (
        <>
          {(!embedded || presentedDispatchGroupId !== dispatchProjection?.group_request_id || dispatchGroupError) && (
            <QuestionDispatchGroupPanel facts={dispatchGroupRead.facts} busy={dispatchGroupRead.busy}
              error={dispatchGroupError} t={t} onRetry={dispatchGroupRead.retry} />
          )}
          <details className="wb-disclosure" open>
            <summary>{t('本轮 Worker 来源与结果', 'This Run worker sources and results')}</summary>
            <QuestionDispatchRunFacts detail={detail} t={t}
              onCall={(id) => { setCallId(id); setTab('calls') }}
              onArtifact={(id) => { setArtifactId(id); setTab('artifacts') }} />
          </details>
        </>
      )}
      {questionWorker && (
        <details className="wb-disclosure" open>
          <summary>{t('问题来源与结果账本', 'Question source and result ledger')}</summary>
          <QuestionRunFacts
            detail={detail} t={t}
            onCall={(id) => { setCallId(id); setTab('calls') }}
            onArtifact={(id) => { setArtifactId(id); setTab('artifacts') }}
          />
        </details>
      )}
      {piTools && (
        <details className="wb-disclosure">
          <summary>
            {t('冻结资料与工具审计', 'Frozen context & tool audit')}
          </summary>
          <PiToolRunFacts detail={detail} t={t} />
        </details>
      )}
      {workerDispatch && (
        <details className="wb-disclosure">
          <summary>
            {t('冻结 Worker 与结果账本', 'Frozen workers and outcome ledger')}
          </summary>
          {workerDispatchError ? (
            <p role="alert" className="wb-error">
              {t(
                'Worker 派发记录无法验证，控制与成果链接已阻止。',
                'Worker dispatch records could not be verified. Controls and report links are blocked.',
              )}
            </p>
          ) : (
            <WorkerDispatchRunFacts
              detail={detail}
              t={t}
              onCall={(id) => {
                setCallId(id)
                setTab('calls')
              }}
              onArtifact={(id) => {
                setArtifactId(id)
                setTab('artifacts')
              }}
            />
          )}
        </details>
      )}
      <div className="wb-run-axes">
        <div>
          <small>{t('执行', 'Execution')}</small>
          {badge(run.status)}
        </div>
        <div>
          <small>{coding ? t('最近测试', 'Latest tests') : t('测试', 'Tests')}</small>
          <span data-testid="run-test-state">
            {testError
              ? t('证据无效', 'Invalid evidence')
              : testHistory?.rows.length
                ? codingTestStateLabel(testHistory.rows.at(-1)!.state, t)
                : t('未执行', 'Not run')}
          </span>
          {codingCandidate && (
            <span className="wb-muted" data-testid="run-test-profile">
              {codingProfileLabel(codingCandidate.snapshot.profile)}
            </span>
          )}
          {codingCandidate?.config.new_files && (
            <span className="wb-muted wb-wrap" data-testid="run-new-file-scope">
              {t('新增路径', 'New paths')}: {codingCandidate.config.new_files.join(', ')}
            </span>
          )}
        </div>
        <div>
          <small>{t('人工审查', 'Human review')}</small>
          <span>
            {report
              ? decisionText(report.decision)
              : t('暂无成果', 'No artifact')}
          </span>
        </div>
        <AppAvatarGroup
          label={t('当前运行 Agent', 'Run agents')}
          items={agents.map((agent) => ({
            id: agent.id,
            name: agent.title,
            status: agent.status,
            stateLabel: statusText(agent.status, t),
          }))}
          onExpand={() => setTab('work')}
        />
        <code>RUN {run.id.slice(0, 8)}</code>
      </div>
      {coding && (
        <CodingTestHistory
          history={testHistory}
          invalid={testError}
          t={t}
          onArtifact={(id) => {
            const current = admission.current
            if (
              current.runId !== run.id || current.detail?.run.id !== run.id ||
              !current.detail.artifacts.some((item) => item.id === id &&
                item.run_id === run.id && item.kind === 'test_result')
            )
              return
            try {
              if (!codingTestHistory(current.detail)?.rows.some((row) => row.artifactId === id))
                return
            } catch {
              return
            }
            setArtifactId(id)
            setTab('artifacts')
          }}
        />
      )}
      {run.error && (
        <div className="wb-error wb-run-warning" role="status">
          <strong>{errorText(run.error, t)}</strong>
          <p>
            {piTools
              ? t(
                  '工具或中间文本不等于最终报告。未知结果或费用保持原请求锁定，请按原ID核对。',
                  'Tools or intermediate text are not a final report. Unknown outcome or cost keeps the original request locked; check its original ID.',
                )
              : workerDispatch
                ? t(
                    '每个 Worker 的报告独立保留；未知结果或费用保持原请求锁定，请按原ID核对。',
                    'Each worker report is retained independently; unknown outcome or cost keeps the original request locked. Check the original ID.',
                  )
              : t(
                  '已完成结果保留。未知结果或用量不等于未计费，重试前请检查预算。',
                  'Completed results are retained. Unknown outcomes or usage may still be billed. Check the budget before retrying.',
                )}
          </p>
          <code>{run.error}</code>
        </div>
      )}
      {run.status === 'pause_requested' && (
        <p className="wb-notice">
          {t(
            '当前阶段及在途调用结束后暂停，不表示 Provider 立即停止。',
            'Pauses after the current stage and in-flight calls finish; the provider may still be working.',
          )}
        </p>
      )}
      {!questionWorker && !questionDispatch && (run.source_run_id || detail.retry_runs.length > 0) && (
        <div className="wb-lineage">
          <GitBranch size={15} />
          {run.source_run_id && (
            <a href={`#run/${run.source_run_id}`}>
              {t('来源运行', 'Source run')} {run.source_run_id.slice(0, 7)}
            </a>
          )}
          {detail.retry_runs.map((item) => (
            <a href={`#run/${item.id}`} key={item.id}>
              {t('关联重试', 'Linked retry')} {item.id.slice(0, 7)}
              <ChevronRight size={13} />
            </a>
          ))}
        </div>
      )}
      {!workerDispatch && !questionWorker && !questionDispatch && (
        <section
          className="wb-workflow"
          aria-label={t('Agent 工作阶段', 'Agent work stages')}
        >
          {harness.stages.map((stage, index) => (
          <div className="wb-stage" key={stage.key} data-status={stage.status}>
            <span className="wb-stage-number">
              {stage.status === 'succeeded' ? (
                <Check size={16} />
              ) : (
                `0${index + 1}`
              )}
            </span>
            <div>
              <div className="wb-stage-title">
                <strong>{runStageTitle(stage, t)}</strong>
                {badge(stage.status)}
              </div>
              <small>
                {stage.agent_count} Agent · {stage.call_count}{' '}
                {t('调用', 'calls')} · {stage.artifact_count}{' '}
                {t('成果', 'artifacts')}
              </small>
            </div>
            {index < harness.stages.length - 1 && (
              <ChevronRight className="wb-stage-arrow" size={16} />
            )}
          </div>
          ))}
        </section>
      )}
      <div
        className="wb-run-tabs"
        role="group"
        aria-label={t('运行视图', 'Run view')}
      >
        {(
          [
            ['work', t('工作记录', 'Activity'), MessageSquare],
            ['graph', t('工作图', 'Work graph'), Workflow],
            ['chat', t('对话', 'Conversation'), MessageSquare],
            [
              'artifacts',
              `${t('成果', 'Artifacts')} ${artifacts.length}`,
              FileText,
            ],
            ['calls', `${t('调用', 'Calls')} ${calls.length}`, GitBranch],
            ['audit', t('审计', 'Audit'), ShieldCheck],
          ] as const
        ).map(([key, label, Icon]) => (
          <AppButton
            key={key}
            label={label}
            icon={<Icon size={15} />}
            tone={tab === key ? 'secondary' : 'ghost'}
            aria-pressed={tab === key}
            size="sm"
            onClick={() => setTab(key)}
          />
        ))}
        <small>
          {calls.length} / {run.config.max_calls} {t('次调用', 'calls')}
        </small>
      </div>
      {tab === 'graph' ? (
        <Suspense
          fallback={
            <p role="status">{t('正在读取工作图', 'Loading work graph')}</p>
          }
        >
          <RunGraph
            detail={detail}
            t={t}
            onCalls={() => setTab('calls')}
            onArtifact={(id) => {
              setArtifactId(id)
              setTab('artifacts')
            }}
          />
        </Suspense>
      ) : tab === 'chat' ? (
        <div className="wb-run-transcript">
          <Suspense
            fallback={
              <p role="status">{t('正在读取对话', 'Loading conversation')}</p>
            }
          >
            <AppTranscript
              items={[
                {
                  id: 'goal',
                  sender: 'user',
                  title: task.title,
                  content: task.goal,
                },
                ...[...agents].reverse().map((agent) => ({
                  id: agent.id,
                  sender: 'assistant' as const,
                  title: agent.title,
                  content: agent.output ?? agent.objective,
                  metadata: badge(agent.status),
                })),
              ]}
            />
          </Suspense>
        </div>
      ) : tab === 'work' ? (
        <div className="wb-run-studio">
          <section className="wb-activity">
            <details className="wb-disclosure">
              <summary>
                {t('已确认的上下文边界', 'Confirmed context boundary')}
              </summary>
              <p>{task.acceptance}</p>
              <p>
                {t('明确文件', 'Explicit files')}: {run.context.evidence.length}
              </p>
              {run.context.evidence.map((item) => (
                <p key={item.path}>
                  <code>{item.path}</code> · {item.bytes} bytes
                </p>
              ))}
              {run.context.task_dependencies && (
                <details
                  className="wb-disclosure"
                  data-testid="dependency-admission"
                >
                  <summary>
                    {t(
                      '启动时的依赖凭据',
                      'Dependency admission at queue time',
                    )}
                  </summary>
                  <TaskDependencyFacts
                    gate={run.context.task_dependencies}
                    t={t}
                    showReceipts
                  />
                  <code className="wb-wrap">
                    {'schema_version' in run.context.task_dependencies
                      ? run.context.task_dependencies.scope_hash
                      : run.context.task_dependencies.plan_hash}
                  </code>
                </details>
              )}
              {codingCandidate?.snapshot.continuation && (
                <details
                  className="wb-disclosure"
                  data-testid="coding-provenance"
                >
                  <summary>
                    {t('接续代码来源', 'Continued code source')}
                  </summary>
                  <p>
                    Run{' '}
                    <code>{codingCandidate.snapshot.continuation.run_id}</code>{' '}
                    · <code>{codingCandidate.snapshot.continuation.id}</code>
                  </p>
                  <p className="wb-wrap">
                    SHA-256 {codingCandidate.snapshot.continuation.sha256}
                  </p>
                  <p className="wb-wrap">
                    {t(
                      '来源检查点的旧项目基线',
                      'Source checkpoint project base',
                    )}{' '}
                    ·{' '}
                    <code>
                      {codingCandidate.snapshot.continuation.origin_hash}
                    </code>
                  </p>
                  <p className="wb-wrap">
                    {codingCandidate.config.continuation?.instruction}
                  </p>
                  <pre className="wb-coding-log">
                    {codingCandidate.snapshot.continuation.patch}
                  </pre>
                  {codingCandidate.snapshot.reconciliation && (
                    <>
                      <p className="wb-wrap">
                        {t(
                          '本轮采用的当前项目基线',
                          'Adopted project base for this Run',
                        )}{' '}
                        ·{' '}
                        <code>
                          {codingCandidate.snapshot.reconciliation.current_hash}
                        </code>
                      </p>
                      <p className="wb-wrap">
                        {t('人工核对的运行起点', 'Reviewed Run starting point')}{' '}
                        ·{' '}
                        <code>
                          {
                            codingCandidate.snapshot.reconciliation
                              .resolved_hash
                          }
                        </code>
                      </p>
                      <p>
                        {t(
                          '以上旧补丁仅记录检查点来源。本轮累计Diff相对采用的新基线，增量Diff相对人工核对后的起点。',
                          'The old patch records checkpoint provenance. This Run cumulative Diff compares with the adopted new base; incremental Diff compares with the reviewed starting point.',
                        )}
                      </p>
                      {codingCandidate.config.continuation?.reconciliation?.resolutions.map(
                        (choice) => (
                          <details className="wb-disclosure" key={choice.path}>
                            <summary>
                              {choice.path} · {choice.source}
                            </summary>
                            <pre className="wb-coding-log">
                              {
                                codingCandidate.snapshot.files.find(
                                  (file) => file.path === choice.path,
                                )?.content
                              }
                            </pre>
                          </details>
                        ),
                      )}
                    </>
                  )}
                </details>
              )}
              {run.context.artifacts?.map((item) => (
                <details className="wb-disclosure" key={item.id}>
                  <summary>
                    {t('引用成果', 'Referenced artifact')} · {item.title}
                  </summary>
                  <p>
                    Run <code>{item.run_id}</code> · <code>{item.id}</code>
                  </p>
                  <code className="wb-wrap">SHA-256 {item.sha256}</code>
                  <pre className="wb-wrap">{item.content}</pre>
                </details>
              ))}
              <p>
                {coding
                  ? t(
                      '修改只发生在隔离副本；实际测试日志与Diff独立保存，原项目未写入。',
                      'Changes stay in an isolated copy. Actual test logs and Diff are retained; the original project is unchanged.',
                    )
                  : t(
                      '工作台为只读研究模式；底层 CLI 工具隔离不等于已完整验收。',
                      'Workbench uses read-only research mode; this is not full verification of underlying CLI tool isolation.',
                    )}
              </p>
            </details>
            {[...agents].reverse().map((agent) => (
              <article className="wb-agent" key={agent.id}>
                <span className={`wb-agent-avatar wb-agent-${agent.role}`}>
                  <GitBranch size={17} />
                </span>
                <div className="wb-agent-body">
                  <div className="wb-agent-meta">
                    <strong>
                      {agent.role === 'coordinator'
                        ? 'Super-agent'
                        : agent.role === 'reviewer'
                          ? t('汇总 Agent', 'Synthesis agent')
                          : agent.role === 'implementer'
                            ? t('实现 Agent', 'Implementation agent')
                            : agent.role === 'validator'
                              ? t('本地测试', 'Local tests')
                              : t('研究 Agent', 'Research agent')}
                    </strong>
                    {badge(agent.status)}
                    {agent.source_agent_id && (
                      <AppBadge>{t('复用原结果', 'Reused result')}</AppBadge>
                    )}
                  </div>
                  <h2>{agent.title}</h2>
                  <p>{agent.objective}</p>
                  {agent.output && (
                    <details className="wb-agent-output">
                      <summary>{t('查看输出', 'View output')}</summary>
                      <AppMarkdown>{agent.output}</AppMarkdown>
                    </details>
                  )}
                </div>
              </article>
            ))}
            {!agents.length && (
              <div className="wb-empty">
                <GitBranch size={25} />
                <h2>{t('等待 Worker 接收任务', 'Waiting for worker')}</h2>
              </div>
            )}
          </section>
          <aside className="wb-artifact-pane">{artifactView}</aside>
        </div>
      ) : tab === 'artifacts' ? (
        <div className="wb-artifact-full">{artifactView}</div>
      ) : tab === 'calls' ? (
        <section>
          <div className="wb-usage-strip">
            <div>
              <small>{t('已返回 Token', 'Reported tokens')}</small>
              <strong>
                {calls.length &&
                summary.incomplete === calls.length &&
                summary.knownTokens === 0
                  ? t('未知', 'Unknown')
                  : summary.knownTokens.toLocaleString()}
              </strong>
              <span>
                {summary.incomplete}{' '}
                {t('次用量不完整', 'calls with incomplete usage')}
              </span>
            </div>
            <div>
              <small>{t('金额', 'Cost')}</small>
              <strong>{t('未知', 'Unknown')}</strong>
              <span>{t('未配置价格快照', 'No pricing snapshot')}</span>
            </div>
            <div>
              <small>
                {t('研究实际并行上限', 'Effective research concurrency')}
              </small>
              <strong>{harness.parallel_limit}</strong>
            </div>
          </div>
          <div
            className="wb-table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('模型调用', 'Model calls')}
          >
            <table className="wb-table">
              <thead>
                <tr>
                  {[
                    t('调用', 'Call'),
                    'Agent',
                    t('模型', 'Model'),
                    t('状态', 'Status'),
                    t('耗时', 'Duration'),
                    t('输入', 'Input'),
                    t('输出', 'Output'),
                    t('尝试', 'Attempt'),
                  ].map((title) => (
                    <th key={title}>{title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calls.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <AppButton
                        label={item.id.slice(0, 7)}
                        tone="ghost"
                        size="sm"
                        onClick={() => setCallId(item.id)}
                      />
                    </td>
                    <td>
                      {agents.find((agent) => agent.id === item.agent_id)
                        ?.title ?? 'Agent'}
                    </td>
                    <td>
                      <code>{item.requested_model}</code>
                    </td>
                    <td>{badge(item.status)}</td>
                    <td>
                      {item.duration_ms == null
                        ? t('未知', 'Unknown')
                        : `${(item.duration_ms / 1000).toFixed(1)}s`}
                    </td>
                    <td>{item.input_tokens ?? t('未知', 'Unknown')}</td>
                    <td>{item.output_tokens ?? t('未知', 'Unknown')}</td>
                    <td>{item.attempt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!calls.length && (
              <div className="wb-empty">
                <h2>{t('尚无模型调用', 'No model calls')}</h2>
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="wb-audit">
          {[...events].reverse().map((event) => (
            <details key={event.id}>
              <summary>
                <code>#{event.seq}</code>
                <strong>{event.kind}</strong>
                <time>{when(event.created_at)}</time>
              </summary>
              <pre>{JSON.stringify(event.payload, null, 2)}</pre>
            </details>
          ))}
        </section>
      )}
      {callSelection.kind !== 'closed' && (
        <AppDialog
          title={`${t('调用详情', 'Call details')} · ${callId.slice(0, 7)}`}
          closeLabel={t('关闭', 'Close')}
          onClose={() => setCallId('')}
        >
          {callSelection.kind === 'available' ? (
            <div className="wb-form">
              <div className="wb-inline">
                {badge(callSelection.call.status)}
                <code>{callSelection.call.requested_model}</code>
              </div>
              <p>
                {callSelection.call.error ??
                  t('无错误记录', 'No recorded error')}
              </p>
              <pre className="wb-call-diagnostics">
                {JSON.stringify(callSelection.call, null, 2)}
              </pre>
            </div>
          ) : (
            <p className="wb-error" role="status">
              {t(
                '调用记录暂不可用：最新运行记录中没有此调用，请重新同步后检查。',
                'Call record unavailable: this call is absent from the latest run data. Resync to check again.',
              )}
            </p>
          )}
        </AppDialog>
      )}
      {recoveryMode &&
        (runControlAllowed(detail, 'history', executionContractRequired) ||
          runControlAllowed(detail, 'retry', executionContractRequired)) &&
        !error && (
          <Suspense fallback={null}>
            <RunRecovery
              key={`${run.id}-${recoveryMode}`}
              source={detail}
              mode={recoveryMode}
              open={recoveryOpen}
              t={t}
              legacyUrl={legacyUrl}
              executionContractRequired={executionContractRequired}
              controlsEnabled={!refreshing && !busy && !error}
              onUncertain={() => setRecoveryUncertain(true)}
              onClose={() => {
                setRecoveryOpen(false)
                if (!recoveryUncertain) setRecoveryMode(null)
              }}
              onComplete={async (id) => {
                setRecoveryOpen(false)
                setRecoveryMode(null)
                setRecoveryUncertain(false)
                if (id === run.id) await refresh()
                else pushWorkbenchNavigation(`#run/${id}`)
              }}
            />
          </Suspense>
        )}
      {confirmCancel &&
        runControlAllowed(detail, 'cancel', executionContractRequired) && (
          <AppDialog
            title={t('取消当前运行', 'Cancel current run')}
            closeLabel={t('关闭', 'Close')}
            onClose={() => setConfirmCancel(false)}
            busy={!!busy}
          >
            <div className="wb-form">
              <p>
                {t(
                  '将请求停止后续工作。已经完成的调用和成果保留；取消不能撤销 Provider 已处理的请求或费用。',
                  'Requests stopping further work. Completed calls and artifacts are retained. Cancellation cannot undo provider processing or charges.',
                )}
              </p>
              <AppCheckbox
                label={t('确认取消此运行', 'Confirm cancellation')}
                value={consent}
                onChange={setConsent}
              />
              {error && (
                <p className="wb-error" role="alert">
                  {error}
                </p>
              )}
              <AppButton
                label={t('确认取消', 'Confirm cancellation')}
                tone="destructive"
                disabled={!consent || !controls.cancel}
                busy={busy === 'cancel'}
                onClick={() =>
                  consent &&
                  void mutate('cancel', `/runs/${run.id}/cancel`, {}, run.id)
                }
              />
            </div>
          </AppDialog>
        )}
    </>
  )
}

function downloadArtifact(artifact: Artifact) {
  const url = URL.createObjectURL(
    new Blob([artifact.content], { type: 'text/markdown;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  const extension = ['diff', 'incremental_diff'].includes(artifact.kind)
    ? 'patch'
    : ['test_result', 'code_checkpoint'].includes(artifact.kind)
      ? 'json'
      : 'md'
  link.download = `mybot-${artifact.id.slice(0, 12)}.${extension}`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
