import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Check, ChevronLeft, ChevronRight, History, Pencil, RefreshCw } from 'lucide-react'
import { AppButton, AppCheckbox, AppDialog, AppLoading, AppTextArea } from '../components/ui'
import { AppDraftGuard } from '../components/ui/DraftGuard'
import { ApiError } from './api'
import {
  cancelWorkbenchNavigation,
  confirmWorkbenchNavigation,
  registerWorkbenchNavigationBlocker,
} from './navigation-guard'
import {
  fetchAcceptanceHistory, fetchAcceptanceOperation, previewTaskAcceptance,
  sameAcceptanceFacts, validAcceptanceNotes, writeTaskAcceptance,
  type AcceptanceCandidate, type AcceptanceDecision, type AcceptanceDecisionKind,
  type AcceptanceHistory, type AcceptanceOperation, type AcceptanceReference, type TaskAcceptance,
} from './task-acceptance'
import {
  AcceptanceConversationLink, TaskAcceptanceBadge, TaskAcceptanceSnapshotFacts,
  acceptanceBlockerLabel,
} from './TaskAcceptanceFacts'
import type { Copy } from './state'
import './task-acceptance.css'

export function TaskAcceptancePanel({
  taskId, current, busy, error, enabled, blocked, identity, initial, visible,
  navigationAllowance, t, onRefresh, onRequestId, onSettled, onLockChange, onConversation,
  onDenied,
}: {
  taskId: string
  current?: TaskAcceptance
  busy: boolean
  error: boolean
  enabled: boolean
  blocked: boolean
  identity: string
  initial?: string
  visible: boolean
  navigationAllowance: MutableRefObject<boolean>
  t: Copy
  onRefresh: () => void
  onRequestId: (id: string) => boolean
  onSettled: () => boolean
  onLockChange: (locked: boolean) => void
  onConversation: () => void
  onDenied?: () => void
}) {
  const [notes, setNotes] = useState('')
  const [candidate, setCandidate] = useState<AcceptanceCandidate>()
  const [consent, setConsent] = useState(false)
  const [pending, setPending] = useState(initial)
  const [phase, setPhase] = useState<'idle' | 'previewing' | 'writing' | 'unknown' | 'checking' | 'settled'>(
    initial ? 'unknown' : 'idle',
  )
  const [receipt, setReceipt] = useState<AcceptanceOperation>()
  const [notice, setNotice] = useState<{ error: boolean; text: string }>()
  const [denied, setDenied] = useState(false)
  const [leave, setLeave] = useState(false)
  const [page, setPage] = useState(1)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [history, setHistory] = useState<AcceptanceHistory>()
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState(false)
  const [original, setOriginal] = useState<AcceptanceDecision>()
  const [originalBusy, setOriginalBusy] = useState(false)
  const [originalError, setOriginalError] = useState(false)
  const mounted = useRef(true)
  const operation = useRef(false)
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const historical = useRef<AbortController | undefined>(undefined)
  const submitted = useRef<AcceptanceCandidate | undefined>(undefined)
  const frozenIdentity = useRef('')
  const internal = useRef(false)
  const released = useRef(false)
  const privateDenied = useRef(false)
  const pendingRef = useRef(initial)
  const historyRoot = useRef<HTMLElement>(null)
  const pageFocus = useRef<{ origin: Element | null; direction: string } | undefined>(undefined)
  const factsIdentity = JSON.stringify([identity, enabled, blocked, current, error])
  const latest = useRef({ factsIdentity, current, busy, enabled, blocked, candidate, consent, pending, notes, denied, onDenied })
  latest.current = { factsIdentity, current, busy, enabled, blocked, candidate, consent, pending, notes, denied, onDenied }
  const uncertain = ['writing', 'checking', 'unknown'].includes(phase)
  const working = ['previewing', 'writing', 'checking'].includes(phase)
  const dirty = Boolean(notes || candidate)
  const locked = working || uncertain || dirty
  const guard = useRef({ dirty: false, busy: false })
  guard.current = { dirty: !released.current && dirty, busy: !released.current && (working || uncertain) }
  useEffect(() => {
    onLockChange(locked)
    return () => onLockChange(false)
  }, [locked, onLockChange])
  useEffect(() => {
    mounted.current = true
    const unauthorized = () => {
      privateDenied.current = true
      controllerRef.current?.abort()
      historical.current?.abort()
      clearTimeout(deadline.current)
      operation.current = false
      submitted.current = undefined
      setNotes('')
      setCandidate(undefined)
      setConsent(false)
      setReceipt(undefined)
      setHistory(undefined)
      setOriginal(undefined)
      setDenied(true)
      latest.current.onDenied?.()
      setPhase(pendingRef.current ? 'unknown' : 'idle')
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      mounted.current = false
      controllerRef.current?.abort()
      historical.current?.abort()
      clearTimeout(deadline.current)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [])
  useEffect(() => {
    if (!locked) return
    const unregister = registerWorkbenchNavigationBlocker({
      getState: () => internal.current || released.current ||
        (navigationAllowance.current && !guard.current.busy)
        ? { dirty: false, busy: false } : guard.current,
      onBlocked: () => setLeave(true),
      onReset: () => setLeave(false),
    })
    const unload = (event: BeforeUnloadEvent) => {
      if (guard.current.dirty || guard.current.busy) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', unload)
    return () => {
      unregister()
      window.removeEventListener('beforeunload', unload)
    }
  }, [locked, navigationAllowance])
  useEffect(() => {
    if (!frozenIdentity.current || frozenIdentity.current === factsIdentity) return
    frozenIdentity.current = ''
    setCandidate(undefined)
    setConsent(false)
    if (!pendingRef.current) {
      controllerRef.current?.abort()
      clearTimeout(deadline.current)
      operation.current = false
      setPhase('idle')
      setNotice({ error: true, text: t('要求、来源或准入事实已改变，请重新核对。', 'Requirements, source or admission facts changed. Review again.') })
    } else if (working) {
      controllerRef.current?.abort()
      clearTimeout(deadline.current)
      operation.current = false
      setPhase('unknown')
    }
  }, [factsIdentity])
  useEffect(() => {
    if (!initial || pendingRef.current) return
    pendingRef.current = initial
    setPending(initial)
    setPhase('unknown')
  }, [initial])
  useEffect(() => {
    if (initial) void reconcile()
  }, [])
  useEffect(() => {
    if (!enabled || !visible || denied) {
      setHistory(undefined)
      historical.current?.abort()
      setOriginal(undefined)
      setOriginalBusy(false)
      return
    }
    const controller = new AbortController()
    const live = () => mounted.current && !controller.signal.aborted && !privateDenied.current
    setHistoryBusy(true)
    setHistoryError(false)
    setHistory(undefined)
    const timer = setTimeout(() => {
      if (!live()) return
      controller.abort()
      setHistoryBusy(false)
      setHistoryError(true)
    }, 15_000)
    void fetchAcceptanceHistory(taskId, page, controller.signal)
      .then((value) => {
        if (!live()) return
        setHistory(value)
        setHistoryBusy(false)
      })
      .catch((reason) => {
        if (!live()) return
        if (reason instanceof ApiError && [401, 403].includes(reason.status)) { hardAuth(); return }
        setHistoryError(true)
        setHistoryBusy(false)
      })
      .finally(() => clearTimeout(timer))
    const unauthorized = () => {
      controller.abort()
      clearTimeout(timer)
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [taskId, enabled, visible, denied, page, historyVersion, current?.revision])
  useEffect(() => {
    const focus = pageFocus.current
    if (!focus || historyBusy || (!history && !historyError)) return
    pageFocus.current = undefined
    if (document.activeElement !== document.body && document.activeElement !== focus.origin) return
    const available = ':not(:disabled):not([aria-disabled="true"])'
    const target = historyRoot.current?.querySelector<HTMLElement>(
      `[data-acceptance-page="${historyError ? 'retry' : focus.direction}"]${available}`,
    ) ?? historyRoot.current?.querySelector<HTMLElement>(`button${available}`)
    target?.focus()
  }, [historyBusy, history, historyError])
  const live = (controller: AbortController) =>
    mounted.current && !privateDenied.current && !controller.signal.aborted && controllerRef.current === controller
  function hardAuth() {
    privateDenied.current = true
    latest.current.onDenied?.()
    controllerRef.current?.abort()
    historical.current?.abort()
    submitted.current = undefined
    setDenied(true)
    setNotes('')
    setCandidate(undefined)
    setConsent(false)
    setHistory(undefined)
    setOriginal(undefined)
    setReceipt(undefined)
    setPhase(pendingRef.current ? 'unknown' : 'idle')
    operation.current = false
  }
  function start(next: typeof phase) {
    operation.current = true
    controllerRef.current?.abort()
    clearTimeout(deadline.current)
    const controller = new AbortController()
    controllerRef.current = controller
    setPhase(next)
    setConsent(false)
    setNotice(undefined)
    deadline.current = setTimeout(() => {
      if (!live(controller)) return
      controller.abort()
      operation.current = false
      setCandidate(undefined)
      setConsent(false)
      setPhase(pendingRef.current ? 'unknown' : 'idle')
      setNotice({ error: true, text: t('读取或操作超时。已发送的请求只能按原ID核对。', 'The read or operation timed out. A submitted request can only be checked by its original ID.') })
    }, 15_000)
    return controller
  }
  function finish(controller: AbortController) {
    if (controllerRef.current === controller) clearTimeout(deadline.current)
    if (live(controller)) operation.current = false
  }
  async function preview(decision: AcceptanceDecisionKind) {
    const state = latest.current
    if (operation.current || pendingRef.current || !state.enabled || state.denied ||
      state.blocked || state.busy || !state.current || !validAcceptanceNotes(state.notes) ||
      !(decision === 'accepted' ? state.current.can_accept : state.current.can_request_changes)) return
    released.current = false
    frozenIdentity.current = state.factsIdentity
    const controller = start('previewing')
    try {
      const value = await previewTaskAcceptance(state.current, decision, state.notes, controller.signal)
      if (!live(controller) || latest.current.factsIdentity !== state.factsIdentity) return
      setCandidate(structuredClone(value))
      setPhase('idle')
    } catch (reason) {
      if (!live(controller)) return
      if (reason instanceof ApiError && [401, 403].includes(reason.status)) { hardAuth(); return }
      setCandidate(undefined)
      setPhase('idle')
      setNotice({ error: true, text: t('验收候选未通过核对。请刷新当前证据。', 'The acceptance candidate could not be validated. Refresh current evidence.') })
    } finally { finish(controller) }
  }
  function stamp(id: string) {
    internal.current = true
    let admitted = false
    try { admitted = onRequestId(id) } catch { admitted = false } finally { internal.current = false }
    if (!admitted) {
      setConsent(false)
      setNotice({ error: true, text: t('原请求地址未准入，未发送决定。', 'The original request address was not admitted. No decision was sent.') })
    }
    return admitted
  }
  function settle(value: AcceptanceOperation) {
    setReceipt(value)
    setCandidate(undefined)
    setConsent(false)
    setNotes('')
    setPhase('settled')
    setHistoryVersion((version) => version + 1)
    try { onRefresh() } catch {
      setNotice({ error: true, text: t('回执已确认，但当前视图刷新失败。', 'The receipt is confirmed, but the current view could not refresh.') })
    }
  }
  async function write() {
    const state = latest.current
    if (operation.current || pendingRef.current || !state.candidate || !state.consent ||
      state.denied || !state.enabled || state.blocked || state.busy ||
      state.factsIdentity !== frozenIdentity.current ||
      !state.current || !sameAcceptanceFacts(state.current.snapshot, state.candidate.snapshot) ||
      state.current.revision !== state.candidate.expected_revision ||
      !(state.candidate.decision === 'accepted' ? state.current.can_accept : state.current.can_request_changes)) return
    const id = crypto.randomUUID()
    if (!stamp(id)) return
    pendingRef.current = id
    submitted.current = structuredClone(state.candidate)
    setPending(id)
    const controller = start('writing')
    try {
      const value = await writeTaskAcceptance(submitted.current, id, controller.signal)
      if (!live(controller)) return
      settle(value)
    } catch (reason) {
      if (!live(controller)) return
      if (reason instanceof ApiError && [401, 403].includes(reason.status)) { hardAuth(); return }
      setPhase('unknown')
      setNotice({ error: true, text: t('决定结果未确认。仅核对原请求，不会重发或换ID。', 'The decision outcome is unresolved. Check its original request only; it will not be resent or replaced.') })
    } finally { finish(controller) }
  }
  async function reconcile() {
    const id = pendingRef.current
    if (!id || operation.current || privateDenied.current || !stamp(id)) return
    const controller = start('checking')
    try {
      const value = await fetchAcceptanceOperation(taskId, id, controller.signal, submitted.current)
      if (!live(controller)) return
      settle(value)
    } catch (reason) {
      if (!live(controller)) return
      if (reason instanceof ApiError && [401, 403].includes(reason.status)) { hardAuth(); return }
      setPhase('unknown')
      setNotice({ error: true, text: t('原回执仍未确认。404不证明在途写入已结束；保留原ID锁。', 'The original receipt is unresolved. A 404 does not prove an in-flight write ended; its original ID stays locked.') })
    } finally { finish(controller) }
  }
  function release() {
    if (!receipt || working) return
    released.current = true
    internal.current = true
    let admitted = false
    try { admitted = onSettled() } catch { admitted = false } finally { internal.current = false }
    if (!admitted) {
      released.current = false
      setNotice({ error: true, text: t('回执已确认，但原请求地址仍未清除。', 'The receipt is confirmed, but the original request address is still present.') })
      return
    }
    pendingRef.current = undefined
    submitted.current = undefined
    setPending(undefined)
    setPhase('idle')
    setReceipt(undefined)
    cancelWorkbenchNavigation()
  }
  async function openOriginal(ref: AcceptanceReference) {
    if (originalBusy || privateDenied.current || !latest.current.enabled) return
    historical.current?.abort()
    const controller = new AbortController()
    historical.current = controller
    const alive = () => mounted.current && !privateDenied.current && !controller.signal.aborted && historical.current === controller
    setOriginal(undefined)
    setOriginalBusy(true)
    setOriginalError(false)
    const timer = setTimeout(() => {
      if (!alive()) return
      controller.abort()
      setOriginalBusy(false)
      setOriginalError(true)
    }, 15_000)
    try {
      const value = await fetchAcceptanceOperation(taskId, ref.request_id, controller.signal)
      if (!alive()) return
      const decision = value.decision
      if (value.state !== 'applied' || !decision ||
        Object.entries(ref).some(([key, field]) => decision[key as keyof AcceptanceReference] !== field))
        throw new Error('task_acceptance_history_identity_changed')
      setOriginal(decision)
    } catch (reason) {
      if (!alive()) return
      if (reason instanceof ApiError && [401, 403].includes(reason.status)) { hardAuth(); return }
      setOriginalError(true)
    } finally {
      clearTimeout(timer)
      if (alive()) setOriginalBusy(false)
    }
  }
  const candidateCurrent = Boolean(candidate && frozenIdentity.current === factsIdentity)
  const canPreview = enabled && !blocked && !busy && !error && !denied &&
    Boolean(current) && !working && !pending && validAcceptanceNotes(notes)
  return <section className="wb-task-acceptance" hidden={!visible && !pending}
    data-testid="task-acceptance" aria-busy={busy || working || undefined}>
    <header className="wb-acceptance-heading">
      <h2>{t('任务交付验收', 'Task delivery review')}</h2>
      <TaskAcceptanceBadge status={enabled && !error && !denied ? current?.status : undefined} t={t} />
      <AppButton label={t('刷新交付证据', 'Refresh delivery evidence')} icon={<RefreshCw size={15} />}
        tone="ghost" disabled={!enabled || working || uncertain || denied} onClick={() => {
          setCandidate(undefined); setConsent(false); frozenIdentity.current = ''; onRefresh()
        }} />
    </header>
    {busy && current && <p role="status" className="wb-hint">
      {t('正在重新核对当前交付证据。', 'Rechecking current delivery evidence.')}
    </p>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'wb-error' : 'wb-notice'}>{notice.text}</p>}
    {(!enabled || error || denied) ? <p className="wb-error" role="alert">
      {t('交付验收读取不可用，当前结论未知。', 'Delivery review is unavailable. The current conclusion is unknown.')}
    </p> : current ? <>
      {current.status === 'stale' && <p className="wb-error" role="status">
        {t('要求、来源、报告审查或计划范围已变化。旧结论仅保留在历史中，须重新验收。', 'Requirements, source, report review or plan scope changed. The earlier conclusion is retained in history; review the current evidence again.')}
      </p>}
      <TaskAcceptanceSnapshotFacts snapshot={current.snapshot} t={t} />
      {current.latest && <div className="wb-acceptance-last">
        <strong>{t('最近人工结论', 'Latest human decision')} · v{current.latest.revision}</strong>
        <p>{current.latest.notes}</p>
        <time dateTime={current.latest.created_at}>{current.latest.created_at}</time>
        {current.latest.decision === 'changes_requested' && <AcceptanceConversationLink t={t} onClick={onConversation} />}
      </div>}
      {current.blockers.length > 0 && <ul className="wb-acceptance-blockers">
        {current.blockers.map((code) => <li key={code}>{acceptanceBlockerLabel(code, t)}</li>)}
      </ul>}
      {!pending && <div className="wb-form">
        <AppTextArea label={t('验收意见（必填）', 'Review notes (required)')} value={notes}
          maxLength={8000} isDisabled={!enabled || denied || working || blocked}
          onChange={(value) => {
            if (operation.current || pendingRef.current || privateDenied.current || latest.current.blocked) return
            released.current = false
            setNotes(value); setConsent(false); setCandidate(undefined); frozenIdentity.current = ''
          }} />
        {notes && !validAcceptanceNotes(notes) && <p className="wb-error" role="alert">
          {t('意见必须为1–4000个有效字符。', 'Notes must contain 1–4000 valid characters.')}
        </p>}
        <div className="wb-form-actions">
          <AppButton label={t('核对并接受交付', 'Review & accept delivery')} icon={<Check size={16} />}
            tone="primary" disabled={!canPreview || !current.can_accept}
            busy={phase === 'previewing'} onClick={() => void preview('accepted')} />
          <AppButton label={t('核对并要求返工', 'Review & request rework')} icon={<Pencil size={16} />}
            disabled={!canPreview || !current.can_request_changes} onClick={() => void preview('changes_requested')} />
          {notes && <AppButton label={t('清除验收草稿', 'Clear review draft')} tone="ghost"
            disabled={working} onClick={() => { setNotes(''); setCandidate(undefined); setConsent(false) }} />}
        </div>
      </div>}
    </> : enabled && <AppLoading label={t('正在读取交付证据', 'Loading delivery evidence')} />}
    {pending && <div className="wb-acceptance-operation" data-testid="task-acceptance-operation">
      <p>{t('原验收请求', 'Original acceptance request')}: <code>{pending}</code></p>
      {receipt ? <>
        <p role={receipt.state === 'rejected' ? 'alert' : 'status'}
          className={receipt.state === 'rejected' ? 'wb-error' : 'wb-notice'}>
          {receipt.state === 'applied'
            ? t('人工交付结论已保存。', 'The human delivery decision is saved.')
            : `${t('决定未应用', 'Decision rejected')}: ${acceptanceBlockerLabel(receipt.error!, t)}`}
        </p>
        {receipt.decision && <TaskAcceptanceSnapshotFacts snapshot={receipt.decision.snapshot} t={t} />}
        <AppButton label={t('完成回执核对', 'Finish receipt review')} icon={<Check size={15} />} onClick={release} />
      </> : <AppButton label={t('核对原验收回执', 'Check original acceptance receipt')}
        icon={<RefreshCw size={15} />} disabled={working || denied} busy={phase === 'checking'}
        onClick={() => void reconcile()} />}
    </div>}
    {enabled && !denied && <section ref={historyRoot} className="wb-acceptance-history" data-testid="task-acceptance-history">
      <h3><History size={16} />{t('人工验收历史', 'Human review history')}</h3>
      {historyBusy ? <AppLoading label={t('正在读取验收历史', 'Loading review history')} />
        : historyError ? <div className="wb-error" role="alert">
          <p>{t('验收历史读取失败。', 'Review history could not be read.')}</p>
          <AppButton data-acceptance-page="retry" label={t('重试验收历史', 'Retry review history')}
            icon={<RefreshCw size={15} />} onClick={() => setHistoryVersion((value) => value + 1)} />
        </div> : history && <>
          {history.items.map((item) => <div className="wb-acceptance-history-row" key={item.id}>
            <AppButton label={`${t('查看原验收', 'View original review')} v${item.revision}`}
              tone="ghost" disabled={originalBusy} onClick={() => void openOriginal(item)} />
            <TaskAcceptanceBadge status={item.decision} t={t} />
            <time dateTime={item.created_at}>{item.created_at}</time>
            <p>{item.notes}</p>
          </div>)}
          {!history.items.length && <p className="wb-muted">{t('尚无人工交付结论', 'No human delivery decisions yet')}</p>}
          {history.total_pages > 1 && <nav className="wb-form-actions" aria-label={t('验收历史分页', 'Review history pagination')}>
            <AppButton label={t('上一页验收历史', 'Previous review history')} iconOnly tone="ghost"
              icon={<ChevronLeft size={15} />} data-acceptance-page="previous" disabled={history.page <= 1}
              onClick={() => { pageFocus.current = { origin: document.activeElement, direction: 'previous' }; setPage(history.page - 1) }} />
            <span>{history.page} / {history.total_pages} · {history.total}</span>
            <AppButton label={t('下一页验收历史', 'Next review history')} iconOnly tone="ghost"
              icon={<ChevronRight size={15} />} data-acceptance-page="next" disabled={!history.has_more}
              onClick={() => { pageFocus.current = { origin: document.activeElement, direction: 'next' }; setPage(history.page + 1) }} />
          </nav>}
        </>}
      {originalBusy && <AppLoading label={t('正在读取原始验收快照', 'Loading original review snapshot')} />}
      {originalError && <p role="alert" className="wb-error">{t('原始验收快照未通过核对。', 'The original review snapshot could not be validated.')}</p>}
    </section>}
    {original && enabled && !denied && <AppDialog title={`${t('原始人工验收', 'Original human review')} v${original.revision}`}
      closeLabel={t('关闭原验收', 'Close original review')} onClose={() => setOriginal(undefined)}>
      <div className="wb-form">
        <TaskAcceptanceBadge status={original.decision} t={t} />
        <p className="wb-acceptance-notes">{original.notes}</p>
        <code>{original.request_id}</code>
        <TaskAcceptanceSnapshotFacts snapshot={original.snapshot} t={t} />
      </div>
    </AppDialog>}
    {candidateCurrent && !pending && <AppDialog title={candidate!.decision === 'accepted'
      ? t('确认接受任务交付', 'Confirm Task delivery acceptance')
      : t('确认要求任务返工', 'Confirm Task rework')}
      closeLabel={t('返回验收意见', 'Return to review notes')} busy={working}
      onClose={() => { if (!operation.current) { setCandidate(undefined); setConsent(false) } }}>
      <div className="wb-form" data-testid="task-acceptance-confirm">
        <TaskAcceptanceSnapshotFacts snapshot={candidate!.snapshot} t={t} />
        <p className="wb-acceptance-notes">{candidate!.notes}</p>
        <AppCheckbox label={t('我已核对以上冻结要求、实际证据和意见，确认保存此人工结论。', 'I reviewed these frozen requirements, actual evidence and notes and consent to save this human decision.')}
          value={consent} isDisabled={busy || !enabled || blocked}
          onChange={(value) => { if (!operation.current && !pendingRef.current && latest.current.factsIdentity === frozenIdentity.current) setConsent(value) }} />
        <AppButton label={t('保存人工结论', 'Save human decision')} icon={<Check size={16} />}
          tone="primary" disabled={!consent || busy || !enabled || blocked || denied}
          onClick={() => void write()} />
      </div>
    </AppDialog>}
    {leave && <AppDraftGuard title={t('放弃验收草稿？', 'Discard review draft?')}
      description={t('尚未保存的验收意见将丢失。', 'Unsaved review notes will be lost.')}
      keepLabel={t('继续核对', 'Keep reviewing')} discardLabel={t('放弃草稿并离开', 'Discard draft & leave')}
      onKeep={() => { setLeave(false); cancelWorkbenchNavigation() }}
      onDiscard={() => {
        if (guard.current.busy || pendingRef.current) return
        released.current = true
        guard.current = { dirty: false, busy: false }
        setLeave(false); setNotes(''); setCandidate(undefined); setConsent(false)
        confirmWorkbenchNavigation()
      }} />}
  </section>
}
