import { ArrowRight, FileCheck2 } from 'lucide-react'
import { AppBadge, AppButton } from '../components/ui'
import type { Copy } from './state'
import type { AcceptanceBlocker, AcceptanceSnapshot, AcceptanceStatus } from './task-acceptance'

export function acceptanceLabel(status: AcceptanceStatus | undefined, t: Copy) {
  return status === 'accepted' ? t('交付已接受', 'Delivery accepted')
    : status === 'changes_requested' ? t('交付需返工', 'Delivery needs rework')
      : status === 'stale' ? t('交付验收已过期', 'Delivery review stale')
        : status === 'unreviewed' ? t('交付未验收', 'Delivery unreviewed')
          : t('交付验收未知', 'Delivery review unknown')
}
export function TaskAcceptanceBadge({ status, t }: { status?: AcceptanceStatus; t: Copy }) {
  return <AppBadge tone={status === 'accepted' ? 'success'
    : status === 'changes_requested' || status === 'stale' ? 'warning' : 'neutral'}>
    {acceptanceLabel(status, t)}
  </AppBadge>
}
export function acceptanceBlockerLabel(code: AcceptanceBlocker | string, t: Copy) {
  const labels: Record<string, [string, string]> = {
    task_acceptance_no_source: ['尚无执行来源', 'No execution source'],
    task_acceptance_source_unfinished: ['当前执行尚未结束', 'Current execution is unfinished'],
    task_acceptance_source_unknown: ['来源或调用结果未确认', 'Source or Call outcome is unknown'],
    task_acceptance_source_failed: ['当前执行未成功', 'Current execution did not succeed'],
    task_acceptance_reports_unaccepted: ['当前最终报告尚未全部接受', 'Current final reports are not all accepted'],
    task_acceptance_tests_unavailable: ['实际最终测试证据不可用', 'Actual final test evidence is unavailable'],
    task_acceptance_tests_failed: ['实际最终测试未通过', 'Actual final tests failed'],
    task_acceptance_scope_blocked: ['当前计划范围或前置条件未就绪', 'Current plan scope or prerequisites are not ready'],
    task_acceptance_retired: ['此任务执行路径已退役', 'This Task execution path is retired'],
    task_acceptance_operation_pending: ['任务存在待确认或在途操作', 'The Task has a pending or unresolved operation'],
    task_acceptance_evidence_unavailable: ['所需证据不可用', 'Required evidence is unavailable'],
    task_acceptance_record_invalid: ['验收记录未通过验证', 'The acceptance record could not be validated'],
    task_acceptance_candidate_changed: ['当前证据与冻结候选不同', 'Current evidence differs from the frozen candidate'],
    task_acceptance_revision_conflict: ['验收版本已改变', 'The acceptance revision changed'],
  }
  const label = labels[code]
  return label ? t(...label) : t('验收不可用', 'Acceptance is unavailable')
}
export function TaskAcceptanceSnapshotFacts({
  snapshot, t,
}: { snapshot: AcceptanceSnapshot; t: Copy }) {
  return <div className="wb-acceptance-facts" data-testid="task-acceptance-snapshot">
    <div className="wb-acceptance-requirements">
      <section><h3>{t('任务目标', 'Task goal')}</h3><p>{snapshot.task.goal}</p></section>
      <section><h3>{t('验收要求', 'Acceptance requirements')}</h3><p>{snapshot.task.acceptance || t('未填写', 'Not provided')}</p></section>
    </div>
    <div className="wb-acceptance-source">
      <span>{t('来源执行', 'Source execution')}: <code>{snapshot.run?.id ?? t('无', 'None')}</code></span>
      {snapshot.run && <AppBadge>{snapshot.run.status}</AppBadge>}
      <span>{t('最终报告审查', 'Final report review')}: <strong>{snapshot.review.state}</strong></span>
      {snapshot.group && <code>{snapshot.group.request_id}</code>}
    </div>
    <ul className="wb-acceptance-artifacts">
      {snapshot.artifacts.map((artifact) => {
        const report = snapshot.review.reports.find((item) => item.id === artifact.id)
        return <li key={artifact.id}>
          <AppButton
            label={`${t('打开来源成果', 'Open source artifact')}: ${artifact.title}`}
            icon={<FileCheck2 size={15} />} tone="ghost"
            className="wb-acceptance-artifact-link"
            href={`#run/${encodeURIComponent(artifact.run_id)}?runArtifact=${encodeURIComponent(artifact.id)}`}
          ><span className="wb-acceptance-artifact-title">{artifact.title}</span></AppButton>
          <span>{artifact.kind} · {artifact.bytes} B{report ? ` · ${report.decision}` : ''}</span>
          <code>{artifact.run_id}</code>
        </li>
      })}
    </ul>
    {!snapshot.artifacts.length && <p className="wb-muted">{t('当前来源没有成果', 'No artifacts in the current source')}</p>}
    <details>
      <summary>{t('保存的任务与项目资料', 'Saved Task and Project context')}</summary>
      <dl className="wb-acceptance-hashes">
        <dt>{t('任务', 'Task')}</dt><dd>{snapshot.task.title} · <code>{snapshot.task.id}</code></dd>
        <dt>{t('创建时间', 'Created')}</dt><dd>{snapshot.task.created_at}</dd>
        <dt>{t('项目', 'Project')}</dt><dd>{snapshot.project.name} · <code>{snapshot.project.id}</code></dd>
        <dt>{t('项目目标', 'Project goal')}</dt><dd className="wb-acceptance-notes">{snapshot.project.goal}</dd>
        <dt>{t('项目备注', 'Project notes')}</dt><dd className="wb-acceptance-notes">{snapshot.project.notes}</dd>
        <dt>{t('显式文件', 'Explicit files')}</dt><dd>{snapshot.task.files.map((path) => <div key={path}><code>{path}</code></div>)}</dd>
        {snapshot.run && <>
          <dt>{t('执行模式', 'Execution mode')}</dt><dd>{snapshot.run.mode}</dd>
          <dt>{t('来源时间', 'Source created')}</dt><dd>{snapshot.run.created_at}</dd>
          <dt>{t('来源身份', 'Source identity')}</dt><dd><code>{snapshot.run.identity_hash}</code></dd>
        </>}
        {snapshot.group && <>
          <dt>{t('初始组运行', 'Initial group Run')}</dt><dd><code>{snapshot.group.initial_run_id}</code></dd>
          <dt>{t('报告集合', 'Report set')}</dt><dd><code>{snapshot.group.report_set_hash}</code></dd>
        </>}
      </dl>
    </details>
    <details>
      <summary>{t('冻结范围与来源标识', 'Frozen scope and source identities')}</summary>
      <dl className="wb-acceptance-hashes">
        <dt>Snapshot</dt><dd><code>{snapshot.snapshot_hash}</code></dd>
        <dt>Scope</dt><dd><code>{snapshot.scope_hash}</code></dd>
        <dt>Ledger</dt><dd><code>{snapshot.ledger_hash}</code></dd>
        {snapshot.artifacts.map((artifact) => <div className="wb-acceptance-artifact-identity" key={artifact.id}>
          <dt><code>{artifact.id}</code></dt>
          <dd><code>{artifact.agent_id}</code></dd>
          <dt>{t('正文 SHA256', 'Body SHA256')}</dt><dd><code>{artifact.sha256}</code></dd>
          {snapshot.review.reports.filter((report) => report.id === artifact.id).map((report) => <div key={report.id}>
            <dt>{t('报告记录 SHA256', 'Report record SHA256')}</dt><dd><code>{report.sha256}</code></dd>
          </div>)}
        </div>)}
      </dl>
    </details>
  </div>
}

export function AcceptanceConversationLink({ t, onClick }: { t: Copy; onClick: () => void }) {
  return <AppButton label={t('回到此任务继续工作', 'Continue work in this Task')}
    icon={<ArrowRight size={15} />} tone="secondary" onClick={onClick} />
}
