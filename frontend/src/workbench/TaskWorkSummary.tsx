import type { ReactNode } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { AppButton } from '../components/ui'
import { acceptanceBlockerLabel } from './TaskAcceptanceFacts'
import type { Copy } from './state'
import type { TaskWorkSummary as Summary, WorkAction, WorkProgress } from './task-work-summary'
import './task-work-summary.css'

const progressLabels: Record<WorkProgress, [string, string]> = {
  not_started: ['尚未开始，先安排本次工作。', 'Not started. Arrange the work first.'],
  needs_reconciliation: ['有操作结果尚未确认，先核对原请求。', 'An operation outcome is unconfirmed. Check the original request.'],
  awaiting_confirmation: ['工作已准备，等待你核对并确认。', 'Work is prepared and awaiting your confirmation.'],
  needs_answer: ['研究需要你的回答，已有成果保留。', 'Research needs your answer. Existing results are retained.'],
  active: ['工作正在执行，过程记录持续更新。', 'Work is in progress. Recorded activity is updating.'],
  paused: ['本轮执行已暂停或中断，需核对后继续。', 'Execution is paused or interrupted. Review it before continuing.'],
  retired: ['当前任务属于旧计划，请查看当前任务安排。', 'This task belongs to an earlier plan. Check the current plan.'],
  prerequisite: ['前置工作尚未通过审查。', 'Prerequisite work has not passed review.'],
  accepted: ['本版交付已获人工接受。', 'Delivery is accepted for the current evidence.'],
  stale: ['工作来源已变化，需要重新核对交付。', 'Work sources changed. Delivery needs a fresh review.'],
  rework: ['交付已要求返工，请核对意见与成果。', 'Rework was requested. Review the feedback and evidence.'],
  coding_failed: ['代码修改尚未通过最后实际测试。', 'Code changes have not passed the final actual tests.'],
  coding_passed: ['代码与实际测试已完成，等待成果审查。', 'Code and actual tests are ready for review.'],
  failed: ['本轮未成功结束，请查看原因与保留成果。', 'Execution did not succeed. Check the cause and retained evidence.'],
  needs_review: ['报告已接受，任务交付仍需人工确认。', 'Reports are accepted. Task delivery still needs human review.'],
  research_ready: ['分析已结束，方案仍需审查。', 'Analysis has ended. The findings still need review.'],
}
export function workActionLabel(action: WorkAction, t: Copy) {
  if (action.kind === 'request') return action.target?.state === 'prepared'
    ? t('继续确认原工作', 'Continue prepared work') : t('核对原请求', 'Check original request')
  return ({
    question: t('查看待答问题', 'View pending question'),
    work: t('查看当前工作', 'View current work'),
    plan: t('查看任务安排', 'View task plan'),
    arrange: t('安排工作', 'Arrange work'),
    review: t('检查本次成果', 'Inspect current results'),
  } as Record<string, string>)[action.kind]
}
export function TaskWorkSummary({ value, busy, error, disabled, onAction, onRetry, t }: {
  value?: Summary; busy: boolean; error: boolean; disabled: boolean
  onAction: (source: Summary, action: WorkAction) => void
  onRetry: () => void; t: Copy
}) {
  const available = !!value && !busy && !error
  const blockers = value?.blockers.filter((code) => value.progress !== 'not_started' || code !== 'task_acceptance_no_source') ?? []
  return <section className="wb-task-progress" data-testid="task-work-summary" aria-label={t('当前工作', 'Current work')} aria-busy={busy || undefined}>
    <div className="wb-task-progress-copy">
      <h2>{t('当前进展', 'Current progress')}</h2>
      <p role={error ? 'alert' : 'status'} className={error ? 'wb-error' : undefined}>
        {error ? t('工作状态暂时无法核实，原请求与记录保留。', 'Work state could not be verified. Original requests and records are retained.')
          : busy ? t('正在核对当前工作与下一步…', 'Checking current work and the next step…')
          : value ? t(...progressLabels[value.progress]) : t('尚未取得工作状态。', 'Work state is not available yet.')}
      </p>
      {value && blockers.length > 0 && <details className="wb-task-progress-blockers">
        <summary>{t(`需要处理 · ${blockers.length}项`, `Needs attention · ${blockers.length}`)}</summary>
        <ul>{blockers.map((code) => <li key={code}>{acceptanceBlockerLabel(code, t)}</li>)}</ul>
        {value.pending.has_more && <p>{t(`另有待处理记录，共${value.pending.total}条。`, `Pending observations: ${value.pending.total} in total.`)}</p>}
      </details>}
    </div>
    <div className="wb-task-progress-actions">
      {value && <AppButton label={workActionLabel(value.recommended_action, t)}
        icon={<ArrowRight size={16} />} tone="primary" disabled={!available || disabled}
        onClick={() => { if (available && !disabled) onAction(value, value.recommended_action) }} />}
      <AppButton label={t('刷新工作状态', 'Refresh work status')} icon={<RefreshCw size={16} />}
        iconOnly tone="ghost" disabled={busy} onClick={onRetry} />
    </div>
  </section>
}
export function TaskWorkOptions({ enabled, children, t }: { enabled: boolean; children: ReactNode; t: Copy }) {
  return enabled ? <details className="wb-task-work-options" data-testid="task-work-options">
    <summary>{t('更多工作方式', 'More work options')}</summary>
    {children}
  </details> : <>{children}</>
}
