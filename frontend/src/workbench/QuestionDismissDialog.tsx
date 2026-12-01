import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import { AppButton, AppCheckbox, AppDialog, AppLoading } from '../components/ui'
import { ApiError } from './api'
import { QuestionBody } from './QuestionRunFacts'
import { fetchWorkerQuestionFacts } from './worker-question-source'
import {
  dismissWorkerQuestion,
  fetchQuestionDismissal,
  type QuestionDismissal,
  type WorkerQuestion,
} from './worker-questions'
import {
  cancelWorkbenchNavigation,
  registerWorkbenchNavigationBlocker,
} from './navigation-guard'
import type { Copy } from './state'
import {
  dismissDispatchQuestion,
  fetchDispatchDismissal,
  type DispatchQuestion,
  type DispatchQuestionDismissal,
} from './question-dispatch'
import { fetchDispatchQuestionFacts } from './QuestionDispatchFacts'

export function QuestionDismissDialog({
  taskId,
  questionId,
  initial,
  enabled,
  identity,
  t,
  onRequestId,
  onClose,
  onDismissed,
  dispatch = false,
}: {
  taskId: string
  questionId?: string
  initial?: string
  enabled: boolean
  identity: string
  t: Copy
  onRequestId: (id: string) => boolean
  onClose: () => void
  onDismissed: (receipt: QuestionDismissal | DispatchQuestionDismissal) => void
  dispatch?: boolean
}) {
  const [question, setQuestion] = useState<WorkerQuestion | DispatchQuestion>()
  const [pending, setPending] = useState(initial)
  const [phase, setPhase] = useState<
    'loading' | 'ready' | 'unknown' | 'sending' | 'unavailable' | 'applied'
  >(initial ? 'unknown' : 'loading')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const mounted = useRef(true)
  const operation = useRef(false)
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const requestTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )
  const internal = useRef(false)
  const released = useRef(false)
  const consentIdentity = useRef('')
  const latest = useRef({
    question,
    pending,
    phase,
    consent,
    enabled,
    identity,
  })
  latest.current = { question, pending, phase, consent, enabled, identity }
  const busy = ['loading', 'unknown', 'sending'].includes(phase)
  const busyRef = useRef(busy)
  busyRef.current = busy
  useEffect(() => {
    mounted.current = true
    const unauthorized = () => {
      controllerRef.current?.abort()
      clearTimeout(requestTimeout.current)
      operation.current = false
      setQuestion(undefined)
      setConsent(false)
      setDenied(true)
      setPhase(latest.current.pending ? 'unknown' : 'unavailable')
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      mounted.current = false
      controllerRef.current?.abort()
      clearTimeout(requestTimeout.current)
      operation.current = false
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [])
  useEffect(() => {
    const unregister = registerWorkbenchNavigationBlocker({
      getState: () => ({
        dirty: false,
        busy: !internal.current && !released.current && busyRef.current,
      }),
      onBlocked: () => {},
      onReset: () => {},
    })
    const unload = (event: BeforeUnloadEvent) => {
      if (!released.current && busyRef.current) {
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
    } else void load()
  }, [])
  useEffect(() => {
    setConsent(false)
  }, [identity, enabled])
  function start() {
    operation.current = true
    setConsent(false)
    setError('')
    controllerRef.current?.abort()
    clearTimeout(requestTimeout.current)
    const controller = new AbortController()
    controllerRef.current = controller
    requestTimeout.current = setTimeout(() => {
      if (!live(controller)) return
      controller.abort()
      operation.current = false
      setConsent(false)
      setPhase(latest.current.pending ? 'unknown' : 'unavailable')
      setError(
        t(
          '读取或操作超时。原放弃请求保持锁定，只能核对原回执。',
          'The read or operation timed out. An original dismissal request stays locked; check only its original receipt.',
        ),
      )
    }, 15_000)
    return controller
  }
  const live = (controller: AbortController) =>
    mounted.current &&
    !controller.signal.aborted &&
    controllerRef.current === controller
  function hardFailure(reason: unknown) {
    if (reason instanceof ApiError && [401, 403, 404].includes(reason.status)) {
      setQuestion(undefined)
      setConsent(false)
      if (reason.status !== 404) setDenied(true)
    }
  }
  function close() {
    if (busyRef.current || operation.current) return
    released.current = true
    cancelWorkbenchNavigation()
    onClose()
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
          '原请求地址不匹配，未发送操作；请保留原ID。',
          'The original request address does not match. No operation was sent; retain its ID.',
        ),
      )
    }
    return admitted
  }
  async function load() {
    if (!questionId || operation.current) return
    const controller = start()
    setPhase('loading')
    try {
      const facts = await (dispatch ? fetchDispatchQuestionFacts : fetchWorkerQuestionFacts)(
        taskId,
        questionId,
        controller.signal,
      )
      if (!live(controller)) return
      setQuestion(facts.question)
      setPhase(facts.question.state === 'pending' ? 'ready' : 'unavailable')
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unavailable')
      setError(
        t(
          '原问题读取失败，未允许放弃。',
          'The exact question could not be read. Dismissal is blocked.',
        ),
      )
    } finally {
      if (controllerRef.current === controller)
        clearTimeout(requestTimeout.current)
      if (live(controller)) operation.current = false
    }
  }
  function accept(receipt: QuestionDismissal | DispatchQuestionDismissal) {
    const original = latest.current.question
    if (
      original &&
      (receipt.question_id !== original.id ||
        receipt.question_hash !== original.question_hash ||
        original.unit === 'dispatch_question' && (receipt.unit !== 'dispatch_question_dismissal' ||
          receipt.group_request_id !== original.group_request_id))
    )
      throw new Error('question_dismissal_identity_changed')
    released.current = true
    cancelWorkbenchNavigation()
    setPhase('applied')
    try {
      onDismissed(receipt)
    } catch {
      setError(
        t(
          '放弃已确认，但界面刷新失败。',
          'Dismissal is confirmed, but the view could not refresh.',
        ),
      )
    }
  }
  async function dismiss() {
    const state = latest.current
    if (
      operation.current ||
      state.pending ||
      phase !== 'ready' ||
      !state.consent ||
      consentIdentity.current !== state.identity ||
      !state.enabled ||
      denied ||
      !state.question ||
      state.question.state !== 'pending'
    )
      return
    const request = crypto.randomUUID()
    if (!stamp(request)) {
      setError(
        t(
          '原请求地址未保存，未发送放弃请求。',
          'The original request address was not saved. Dismissal was not sent.',
        ),
      )
      return
    }
    setPending(request)
    const controller = start()
    setPhase('sending')
    try {
      const receipt = state.question.unit === 'dispatch_question'
        ? await dismissDispatchQuestion(state.question, request, controller.signal)
        : await dismissWorkerQuestion(state.question, request, controller.signal)
      if (!live(controller)) return
      accept(receipt)
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unknown')
      setError(
        t(
          '放弃结果未确认。只核对原回执，不会自动重发。',
          'Dismissal is unresolved. Check the original receipt; it will not be resent automatically.',
        ),
      )
    } finally {
      if (controllerRef.current === controller)
        clearTimeout(requestTimeout.current)
      if (live(controller)) operation.current = false
    }
  }
  async function reconcile() {
    const state = latest.current
    if (operation.current || !state.pending) return
    if (!stamp(state.pending)) return
    const controller = start()
    setPhase('sending')
    try {
      const receipt = await (dispatch ? fetchDispatchDismissal : fetchQuestionDismissal)(
        taskId,
        state.pending,
        controller.signal,
      )
      if (!live(controller)) return
      accept(receipt)
    } catch (reason) {
      if (!live(controller)) return
      hardFailure(reason)
      setPhase('unknown')
      setError(
        t(
          '原放弃回执仍未确认。404不表示在途请求已结束；原ID保持锁定。',
          'The original dismissal is unresolved. A 404 does not prove an in-flight request ended; its original ID remains locked.',
        ),
      )
    } finally {
      if (controllerRef.current === controller)
        clearTimeout(requestTimeout.current)
      if (live(controller)) operation.current = false
    }
  }
  return (
    <AppDialog
      title={t('放弃研究问题？', 'Dismiss research question?')}
      closeLabel={t('保留问题', 'Keep question')}
      busy={busy}
      onClose={close}
    >
      <div className="wb-form" data-testid="question-dismiss-dialog">
        {error && (
          <p role="alert" className="wb-error">
            {error}
          </p>
        )}
        {!enabled && (
          <p role="alert" className="wb-error">
            {t(
              '能力不可用；原放弃回执仍可读取。',
              'The capability is unavailable; the original dismissal receipt remains readable.',
            )}
          </p>
        )}
        {phase === 'loading' && (
          <AppLoading
            label={t('正在读取原问题', 'Loading the exact question')}
          />
        )}
        {question && <QuestionBody question={question} t={t} />}
        {pending && (
          <p className="wb-wrap">
            {t('原放弃请求', 'Original dismissal request')}:{' '}
            <code>{pending}</code>
          </p>
        )}
        {phase === 'ready' && (
          <>
            <AppCheckbox
              label={t(
                '我确认放弃这个精确问题；不调用模型，也不完成任务。',
                'I consent to dismiss this exact question. It calls no model and does not complete the Task.',
              )}
              value={consent}
              onChange={(checked) => {
                consentIdentity.current = checked ? latest.current.identity : ''
                setConsent(checked)
              }}
            />
            <div className="wb-form-actions">
              <AppButton
                label={t('保留问题', 'Keep question')}
                tone="ghost"
                onClick={close}
              />
              <AppButton
                label={t('确认放弃问题', 'Confirm dismiss question')}
                icon={<Trash2 size={16} />}
                tone="destructive"
                disabled={!consent || !enabled || denied}
                onClick={() => void dismiss()}
              />
            </div>
          </>
        )}
        {phase === 'unknown' && (
          <AppButton
            label={t('核对原放弃回执', 'Check original dismissal receipt')}
            icon={<RefreshCw size={16} />}
            disabled={operation.current}
            onClick={() => void reconcile()}
          />
        )}
        {phase === 'unavailable' && !pending && (
          <AppButton
            label={t('重新读取原问题', 'Read exact question again')}
            icon={<RefreshCw size={16} />}
            onClick={() => void load()}
          />
        )}
        {phase === 'applied' && (
          <p role="status">
            {t(
              '问题放弃已确认，未调用模型。',
              'Question dismissal is confirmed. No model was called.',
            )}
          </p>
        )}
      </div>
    </AppDialog>
  )
}
