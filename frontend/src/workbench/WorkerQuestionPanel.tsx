import { useEffect, useState } from 'react'
import { MessageSquare, RefreshCw, Trash2 } from 'lucide-react'
import { AppBadge, AppButton, AppLoading } from '../components/ui'
import { QuestionBody } from './QuestionRunFacts'
import { fetchWorkerQuestionFacts } from './worker-question-source'
import type { Copy } from './state'

export function WorkerQuestionPanel({
  taskId,
  questionId,
  enabled,
  blocked,
  answerBlocked = false,
  revision,
  t,
  onAnswer,
  onDismiss,
  onRefresh,
}: {
  taskId: string
  questionId: string
  enabled: boolean
  blocked: boolean
  answerBlocked?: boolean
  revision: number
  t: Copy
  onAnswer: (id: string) => void
  onDismiss: (id: string) => void
  onRefresh: () => void
}) {
  const [state, setState] = useState<{
    taskId: string
    questionId: string
    facts?: Awaited<ReturnType<typeof fetchWorkerQuestionFacts>>
    error?: boolean
  }>()
  useEffect(() => {
    const controller = new AbortController()
    setState(undefined)
    const timeout = setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setState({ taskId, questionId, error: true })
    }, 15_000)
    void fetchWorkerQuestionFacts(taskId, questionId, controller.signal)
      .then((facts) => {
        if (!controller.signal.aborted) setState({ taskId, questionId, facts })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ taskId, questionId, error: true })
      })
      .finally(() => clearTimeout(timeout))
    const unauthorized = () => {
      controller.abort()
      clearTimeout(timeout)
      setState({ taskId, questionId, error: true })
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      controller.abort()
      clearTimeout(timeout)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [taskId, questionId, revision])
  const current =
    state?.taskId === taskId && state.questionId === questionId
      ? state
      : undefined
  const question = current?.facts?.question
  const available = enabled && !blocked && question?.state === 'pending'
  return (
    <section
      className="wb-task-brief-section"
      data-testid="worker-question-panel"
      aria-busy={!current || undefined}
    >
      <h2>{t('研究问题', 'Research question')}</h2>
      {current?.error ? (
        <p role="alert" className="wb-error">
          {t(
            '问题来源尚未验证，回答和放弃已阻止。',
            'The question source is unverified. Answer and dismiss are blocked.',
          )}
        </p>
      ) : !question ? (
        <AppLoading label={t('正在读取原问题', 'Loading the exact question')} />
      ) : (
        <>
          <AppBadge tone="warning">
            {question.state === 'pending'
              ? t('需要回答', 'Needs answer')
              : question.state === 'answered'
                ? t('已授权回答接续', 'Answer continuation authorized')
                : t('问题已放弃', 'Question dismissed')}
          </AppBadge>
          <h3>{current!.facts!.source.candidate.config.title}</h3>
          <QuestionBody question={question} t={t} />
          <p className="wb-muted">
            {t(
              '问题已保存，模型调用已结束；等待不会保持运行进程。',
              'The question is saved and the model call ended; waiting keeps no live process.',
            )}
          </p>
          <div className="wb-form-actions">
            <AppButton
              label={t('回答问题', 'Answer question')}
              icon={<MessageSquare size={16} />}
              disabled={!available || answerBlocked}
              onClick={() => {
                if (available && !answerBlocked) onAnswer(question.id)
              }}
            />
            <AppButton
              label={t('放弃问题', 'Dismiss question')}
              icon={<Trash2 size={16} />}
              tone="ghost"
              disabled={!available}
              onClick={() => {
                if (available) onDismiss(question.id)
              }}
            />
            <AppButton
              label={t('打开来源运行', 'Open source Run')}
              tone="ghost"
              href={`#run/${encodeURIComponent(question.source_run_id)}`}
            />
          </div>
        </>
      )}
      <AppButton
        label={t('刷新问题', 'Refresh question')}
        icon={<RefreshCw size={16} />}
        tone="ghost"
        disabled={!current || blocked}
        onClick={onRefresh}
      />
    </section>
  )
}
