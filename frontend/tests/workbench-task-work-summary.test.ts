import { describe, expect, it } from 'vitest'
import { parseTaskWorkSummary, summaryMatchesTask, type TaskWorkSummary } from '../src/workbench/task-work-summary'
import { summaryFixture } from './task-work-summary-fixture'

const parse = (value: unknown) => parseTaskWorkSummary(value, 'task-summary')
function pending() {
  const value = summaryFixture()
  const target = { id: 'original-observation', kind: 'coding' as const, state: 'prepared' as const,
    request_id: 'original-request', run_id: null, question_id: null }
  value.pending = { items: [target], total: 1, has_more: false }
  value.progress = 'awaiting_confirmation'
  value.recommended_action = { kind: 'request', run_id: null, target }
  return value
}
describe('source-bound Task next step DTO', () => {
  it('admits a genuine empty Task without fabricated metrics or execution', () => {
    const value = summaryFixture()
    expect(parse(value)).toEqual(value)
    expect(summaryMatchesTask(value, value.task)).toBe(true)
  })
  it('matches saved requirements, file selection and original identity exactly', () => {
    const value = summaryFixture()
    for (const key of ['id', 'project_id', 'title', 'goal', 'acceptance', 'created_at'] as const)
      expect(summaryMatchesTask(value, { ...value.task, [key]: 'changed' })).toBe(false)
    expect(summaryMatchesTask(value, { ...value.task, files: ['other'] })).toBe(false)
  })
  it('preserves the original prepared request and accepts structural JSON key reordering', () => {
    const value = pending()
    value.recommended_action.target = Object.fromEntries(Object.entries(value.pending.items[0]).reverse()) as any
    expect(parse(value).recommended_action.target?.request_id).toBe('original-request')
  })
  it.each([
    (v: any) => { v.extra = true },
    (v: any) => { v.schema_version = true },
    (v: any) => { v.task.id = 'other-task' },
    (v: any) => { v.task.project_id = null },
    (v: any) => { v.task.files = null },
    (v: any) => { v.progress = 'finished' },
    (v: any) => { v.summary_hash = 'bad' },
    (v: any) => { v.blockers = ['future-blocker'] },
    (v: any) => { v.blockers.push(v.blockers[0]) },
    (v: any) => { v.acceptance.can_accept = 'yes' },
    (v: any) => { v.pending.total = 2 },
    (v: any) => { v.pending.has_more = true },
    (v: any) => { v.work.total = -1 },
    (v: any) => { v.active.items = [{}] },
    (v: any) => { v.children = Array(9).fill({}) },
    (v: any) => { v.events = Array(11).fill({}) },
    (v: any) => { v.recommended_action = { kind: 'eval', run_id: null, target: null } },
    (v: any) => { v.recommended_action.run_id = 'other-run' },
    (v: any) => { v.recommended_action.kind = 'work' },
    (v: any) => { v.recommended_action.kind = 'review' },
    (v: any) => { v.progress = 'accepted' },
    (v: any) => { v.progress = 'coding_passed' },
  ])('rejects malformed or contradictory empty facts %#', (change) => {
    const value = summaryFixture()
    change(value)
    expect(() => parse(value)).toThrow()
  })
  it.each([
    (v: TaskWorkSummary) => { v.recommended_action.target = null },
    (v: TaskWorkSummary) => { v.recommended_action.target = { ...v.pending.items[0], request_id: 'new-request' } },
    (v: TaskWorkSummary) => { v.recommended_action.kind = 'arrange' },
    (v: TaskWorkSummary) => { v.recommended_action.kind = 'question' },
    (v: TaskWorkSummary) => { v.progress = 'not_started' },
    (v: TaskWorkSummary) => { v.pending.items[0].question_id = 'unrelated' },
  ])('withholds altered original-request targets %#', (change) => {
    const value = pending()
    change(value)
    expect(() => parse(value)).toThrow()
  })
  it('admits an explicit pending-page truncation without permitting arrange', () => {
    const value = pending()
    value.pending = { items: Array.from({ length: 20 }, (_, i) =>
      ({ ...value.pending.items[0], id: `pending-${i}`, request_id: `request-${i}` })),
    total: 25, has_more: true }
    value.recommended_action.target = value.pending.items[0]
    expect(parse(value).pending.total).toBe(25)
    value.recommended_action = { kind: 'arrange', run_id: null, target: null }
    expect(() => parse(value)).toThrow()
  })
  it('rejects duplicate observations rather than suggesting another operation', () => {
    const value = pending()
    value.pending.items.push(value.pending.items[0]); value.pending.total = 2
    expect(() => parse(value)).toThrow()
  })
})
