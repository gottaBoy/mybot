import type { TaskWorkSummary } from '../src/workbench/task-work-summary'

export function summaryFixture(): TaskWorkSummary {
  return {
    schema_version: 1, unit: 'task_work_summary',
    task: { id: 'task-summary', project_id: 'project-summary', title: 'Fix input boundary',
      goal: 'Reject invalid input without changing valid values.', acceptance: 'Existing selected tests pass.',
      files: ['src/validator.py', 'test_validator.py'], created_at: '2026-12-04T00:00:00Z' },
    run: null, progress: 'not_started', review: 'no_run',
    acceptance: { status: 'unreviewed', revision: 0, can_accept: false, can_request_changes: false },
    blockers: ['task_acceptance_no_source'], scope_hash: 'a'.repeat(64),
    pending: { items: [], total: 0, has_more: false }, active: { items: [], total: 0, has_more: false },
    children: [], work: { items: [], total: 0, has_more: false }, events: { items: [], total: 0, has_more: false },
    evidence: { items: [], total: 0, has_more: false },
    recommended_action: { kind: 'arrange', run_id: null, target: null }, summary_hash: 'b'.repeat(64),
  }
}
