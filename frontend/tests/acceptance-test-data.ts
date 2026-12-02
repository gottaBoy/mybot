import type {
  AcceptanceCandidate, AcceptanceDecision, AcceptanceHistory, AcceptanceOperation,
  AcceptanceSnapshot, TaskAcceptance,
} from '../src/workbench/task-acceptance'

export function acceptanceSnapshot(): AcceptanceSnapshot {
  return {
    schema_version: 1, unit: 'task_acceptance_snapshot',
    task: { id: 'task-acceptance', project_id: 'project-one', title: 'Acceptance Task',
      goal: 'Deliver a verified change', acceptance: 'Tests pass and reports are reviewed',
      files: ['src/example.py'], created_at: '2026-12-01T00:00:00Z' },
    project: { id: 'project-one', name: 'Project', goal: 'Research delivery', notes: 'Saved project notes' },
    run: { id: 'run-current', task_id: 'task-acceptance', status: 'succeeded',
      created_at: '2026-12-01T00:01:00Z', mode: 'local-superagent', identity_hash: '1'.repeat(64) },
    group: null,
    review: { state: 'accepted', reports: [{ id: 'report-one', run_id: 'run-current',
      decision: 'accepted', sha256: '2'.repeat(64) }] },
    artifacts: [{ id: 'report-one', run_id: 'run-current', agent_id: 'agent-one',
      title: 'Actual final report', kind: 'report', bytes: 20, sha256: '3'.repeat(64) }],
    scope_hash: '4'.repeat(64), ledger_hash: '5'.repeat(64), snapshot_hash: '6'.repeat(64),
  }
}
export function acceptanceCurrent(): TaskAcceptance {
  return { schema_version: 1, unit: 'task_acceptance', task_id: 'task-acceptance',
    status: 'unreviewed', revision: 0, latest: null, snapshot: acceptanceSnapshot(),
    can_accept: true, can_request_changes: true, blockers: [] }
}
export function acceptanceCandidate(): AcceptanceCandidate {
  return { schema_version: 1, unit: 'task_acceptance_candidate', task_id: 'task-acceptance',
    decision: 'accepted', notes: 'Reviewed actual requirements and evidence.',
    expected_revision: 0, snapshot: acceptanceSnapshot(), candidate_hash: '7'.repeat(64) }
}
export function acceptanceDecision(): AcceptanceDecision {
  return { schema_version: 1, unit: 'task_acceptance_decision', id: 'decision-one',
    request_id: 'original-request', task_id: 'task-acceptance', revision: 1,
    decision: 'accepted', notes: acceptanceCandidate().notes,
    candidate_hash: '7'.repeat(64), snapshot_hash: '6'.repeat(64),
    created_at: '2026-12-01T00:02:00Z', snapshot: acceptanceSnapshot() }
}
export function acceptanceOperation(): AcceptanceOperation {
  return { schema_version: 1, unit: 'task_acceptance_operation', request_id: 'original-request',
    task_id: 'task-acceptance', candidate_hash: '7'.repeat(64), state: 'applied',
    decision: acceptanceDecision(), error: null, created_at: '2026-12-01T00:02:00Z' }
}
export function acceptanceHistory(): AcceptanceHistory {
  const { schema_version: _schema, unit: _unit, snapshot: _snapshot, ...ref } = acceptanceDecision()
  return { schema_version: 1, unit: 'task_acceptance_history', task_id: 'task-acceptance',
    items: [ref], total: 1, requested_page: 1, page: 1, page_size: 20, total_pages: 1, has_more: false }
}
