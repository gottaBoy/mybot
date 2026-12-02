import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acceptanceBlockers, fetchAcceptanceHistory, fetchAcceptanceIndex, fetchAcceptanceOperation,
  fetchTaskAcceptance, parseAcceptanceCandidate, parseAcceptanceDecision, parseAcceptanceHistory,
  parseAcceptanceIndex, parseAcceptanceOperation, parseAcceptanceSnapshot, parseTaskAcceptance,
  previewTaskAcceptance, sameAcceptanceFacts, validAcceptanceNotes, writeTaskAcceptance,
} from '../src/workbench/task-acceptance'
import {
  acceptanceCandidate, acceptanceCurrent, acceptanceDecision, acceptanceHistory,
  acceptanceOperation, acceptanceSnapshot,
} from './acceptance-test-data'
const mockApi = vi.hoisted(() => vi.fn())
vi.mock('../src/workbench/api', async () => ({
  ...(await vi.importActual('../src/workbench/api')), api: (...args: unknown[]) => mockApi(...args),
}))
const id = 'task-acceptance'
beforeEach(() => { mockApi.mockReset() })
afterEach(() => vi.unstubAllGlobals())
describe('strict Task acceptance snapshot and identity admission', () => {
  it('admits exact current evidence separately from execution and report decisions', () => {
    const current = parseTaskAcceptance(acceptanceCurrent(), id)
    expect(current.status).toBe('unreviewed')
    expect(current.snapshot.run?.status).toBe('succeeded')
    expect(current.snapshot.review.state).toBe('accepted')
  })
  it('compares immutable snapshots independently of JSON object key order', () => {
    const current = acceptanceCurrent()
    current.status = 'accepted'
    current.revision = 1
    current.latest = acceptanceDecision()
    current.latest.snapshot.project = Object.fromEntries(
      Object.entries(current.latest.snapshot.project).reverse(),
    ) as typeof current.latest.snapshot.project
    expect(parseTaskAcceptance(current, id).status).toBe('accepted')
    expect(sameAcceptanceFacts({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
  })
  it.each([
    ['extra field', (s: any) => { s.unknown = true }],
    ['schema', (s: any) => { s.schema_version = 2 }],
    ['Task', (s: any) => { s.task.id = 'foreign-task' }],
    ['Project', (s: any) => { s.project.id = 'foreign-project' }],
    ['Run Task', (s: any) => { s.run.task_id = 'foreign-task' }],
    ['unknown mode', (s: any) => { s.run.mode = 'future-mode' }],
    ['planning Run', (s: any) => { s.run.mode = 'plan-suggestion-v1' }],
    ['null mode', (s: any) => { s.run.mode = null }],
    ['absent mode', (s: any) => { delete s.run.mode }],
    ['unknown status', (s: any) => { s.run.status = 'done' }],
    ['Run hash', (s: any) => { s.run.identity_hash = 'invalid' }],
    ['report Run', (s: any) => { s.review.reports[0].run_id = 'foreign-run' }],
    ['report body hash is not a record hash', (s: any) => { s.review.reports[0].sha256 = null }],
    ['report missing artifact', (s: any) => { s.artifacts = [] }],
    ['report kind', (s: any) => { s.artifacts[0].kind = 'test_result' }],
    ['foreign artifact', (s: any) => { s.artifacts.push({ ...s.artifacts[0], id: 'foreign-artifact', run_id: 'foreign-run' }) }],
    ['duplicate artifact', (s: any) => { s.artifacts.push(s.artifacts[0]) }],
    ['duplicate report', (s: any) => { s.review.reports.push(s.review.reports[0]) }],
    ['oversize artifact', (s: any) => { s.artifacts[0].bytes = 262145 }],
    ['unknown byte size', (s: any) => { s.artifacts[0].bytes = null }],
    ['false accepted reports', (s: any) => { s.review.reports[0].decision = 'pending' }],
    ['wrong group mode', (s: any) => { s.group = { request_id: 'group-request', initial_run_id: 'run-initial', report_set_hash: 'a'.repeat(64) } }],
    ['missing group', (s: any) => { s.run.mode = 'question-workers-v1' }],
    ['invalid UTF-8', (s: any) => { s.task.goal = '\ud800' }],
    ['NUL', (s: any) => { s.project.notes = 'hidden\0notes' }],
  ])('rejects adversarial %s', (_label, mutate) => {
    const snapshot = acceptanceSnapshot()
    mutate(snapshot)
    expect(() => parseAcceptanceSnapshot(snapshot, id)).toThrow()
  })
  it('binds both schema4 reports to their exact cross-Run artifact sources', () => {
    const snapshot = acceptanceSnapshot()
    snapshot.run!.mode = 'question-workers-v1'
    snapshot.group = { request_id: 'group-request', initial_run_id: 'run-initial', report_set_hash: 'a'.repeat(64) }
    snapshot.review.reports.push({ ...snapshot.review.reports[0], id: 'report-two', run_id: 'run-answer' })
    snapshot.artifacts.push({ ...snapshot.artifacts[0], id: 'report-two', run_id: 'run-answer' })
    expect(parseAcceptanceSnapshot(snapshot, id).review.reports).toHaveLength(2)
    snapshot.artifacts[1].run_id = 'foreign-run'
    expect(() => parseAcceptanceSnapshot(snapshot, id)).toThrow()
  })
  it('retains valid known failure evidence and permits an independent rework flag', () => {
    const current = acceptanceCurrent()
    current.snapshot.run!.status = 'failed'
    current.snapshot.review.state = 'run_failed'
    current.can_accept = false
    current.blockers = ['task_acceptance_source_failed', 'task_acceptance_reports_unaccepted', 'task_acceptance_scope_blocked']
    expect(parseTaskAcceptance(current, id).can_request_changes).toBe(true)
  })
  it('requires stale conclusions when any original requirements/source/scope change', () => {
    for (const change of [
      (s: any) => { s.task.goal = 'New saved requirements' },
      (s: any) => { s.run.identity_hash = 'a'.repeat(64) },
      (s: any) => { s.scope_hash = 'b'.repeat(64) },
      (s: any) => { s.artifacts[0].sha256 = 'c'.repeat(64) },
    ]) {
      const current = acceptanceCurrent()
      current.latest = acceptanceDecision()
      current.revision = 1
      current.status = 'stale'
      change(current.snapshot)
      current.snapshot.snapshot_hash = 'd'.repeat(64)
      expect(parseTaskAcceptance(current, id).latest?.notes).toBe(acceptanceDecision().notes)
      current.status = 'accepted'
      expect(() => parseTaskAcceptance(current, id)).toThrow()
    }
  })
  it.each([
    (s: any) => { s.blockers = ['unknown'] },
    (s: any) => { s.blockers = [acceptanceBlockers[1], acceptanceBlockers[0]] },
    (s: any) => { s.blockers = [acceptanceBlockers[0], acceptanceBlockers[0]] },
    (s: any) => { s.revision = 1 },
    (s: any) => { s.status = 'accepted' },
    (s: any) => { s.can_accept = 'true' },
    (s: any) => { s.blockers = ['task_acceptance_source_unknown']; s.can_accept = false },
  ])('rejects inconsistent current projections %#', (mutate) => {
    const current = acceptanceCurrent()
    mutate(current)
    expect(() => parseTaskAcceptance(current, id)).toThrow()
  })
  it('bounds notes by Unicode code points without trimming the frozen input', () => {
    expect(validAcceptanceNotes('😀'.repeat(4000))).toBe(true)
    for (const notes of ['', ' \n', 'x'.repeat(4001), 'a\0b', '\ud800'])
      expect(validAcceptanceNotes(notes)).toBe(false)
    const candidate = acceptanceCandidate()
    candidate.notes = ' exact notes '
    expect(parseAcceptanceCandidate(candidate, id).notes).toBe(' exact notes ')
  })
})
describe('Task acceptance original receipts and immutable history', () => {
  it('binds all candidate facts and full immutable decision identity', () => {
    const candidate = acceptanceCandidate()
    expect(parseAcceptanceCandidate(candidate, id, { decision: candidate.decision, notes: candidate.notes, current: acceptanceCurrent() })).toEqual(candidate)
    for (const field of ['task_id', 'decision', 'notes', 'expected_revision', 'snapshot', 'candidate_hash']) {
      const receipt: any = acceptanceOperation()
      if (field === 'expected_revision') receipt.decision.revision = 3
      else if (field === 'snapshot') receipt.decision.snapshot.scope_hash = 'a'.repeat(64)
      else receipt.decision[field] = 'different'
      expect(() => parseAcceptanceOperation(receipt, id, 'original-request', candidate)).toThrow()
    }
    const decision = acceptanceDecision()
    decision.snapshot_hash = 'a'.repeat(64)
    expect(() => parseAcceptanceDecision(decision, id)).toThrow()
  })
  it('settles rejected receipt distinctly and only admits finite rejection errors', () => {
    const receipt = { ...acceptanceOperation(), state: 'rejected', decision: null, error: 'task_acceptance_revision_conflict' }
    expect(parseAcceptanceOperation(receipt, id, 'original-request').state).toBe('rejected')
    for (const error of [null, '', 'raw private exception', 'task_acceptance_request_conflict'])
      expect(() => parseAcceptanceOperation({ ...receipt, error }, id, 'original-request')).toThrow()
    expect(() => parseAcceptanceOperation({ ...receipt, decision: acceptanceDecision() }, id, 'original-request')).toThrow()
  })
  it('admits separately generated operation and decision timestamps with exact identities', () => {
    const receipt = acceptanceOperation()
    receipt.created_at = '2026-12-01T00:03:00Z'
    expect(receipt.decision!.created_at).toBe('2026-12-01T00:02:00Z')
    expect(parseAcceptanceOperation(receipt, id, 'original-request',
      acceptanceCandidate()).state).toBe('applied')
  })
  it('rejects foreign receipt IDs, namespaces, malformed 2xx and partial applied receipts', () => {
    for (const value of [
      {}, { detail: 'failed' }, { ...acceptanceOperation(), request_id: 'foreign-request' },
      { ...acceptanceOperation(), task_id: 'foreign-task' },
      { ...acceptanceOperation(), decision: null },
      { ...acceptanceOperation(), error: 'task_acceptance_candidate_changed' },
      { ...acceptanceOperation(), unit: 'task_plan_operation' },
    ]) expect(() => parseAcceptanceOperation(value, id, 'original-request')).toThrow()
  })
  it('admits paged revision order, exact totals and original lookup references', () => {
    expect(parseAcceptanceHistory(acceptanceHistory(), id, 1).items[0].request_id).toBe('original-request')
    for (const change of [
      (h: any) => { h.items[0].revision = 2 },
      (h: any) => { h.items[0].snapshot = acceptanceSnapshot() },
      (h: any) => { h.items[0].task_id = 'foreign-task' },
      (h: any) => { h.items = [] },
      (h: any) => { h.total_pages = 2 },
      (h: any) => { h.page_size = 100 },
      (h: any) => { h.has_more = true },
    ]) {
      const history = acceptanceHistory()
      change(history)
      expect(() => parseAcceptanceHistory(history, id, 1)).toThrow()
    }
  })
  it('admits only the exact requested current-page ordered Task IDs', () => {
    const ids = ['task-z', 'task-a']
    const index = {
      schema_version: 1, unit: 'task_acceptance_index', task_ids: ids,
      items: ids.map((task_id) => ({ task_id, status: 'unreviewed', revision: 0, snapshot_hash: 'a'.repeat(64),
        last_decision_id: null, last_decision_at: null })),
    }
    expect(parseAcceptanceIndex(index, ids).items.map((item) => item.task_id)).toEqual(ids)
    expect(() => parseAcceptanceIndex(index, [...ids].reverse())).toThrow()
    expect(() => parseAcceptanceIndex({ ...index, items: [...index.items].reverse() }, ids)).toThrow()
    expect(() => parseAcceptanceIndex({ ...index, items: index.items.slice(1) }, ids)).toThrow()
    expect(() => parseAcceptanceIndex({ ...index, items: [...index.items, index.items[0]] }, ids)).toThrow()
    expect(() => parseAcceptanceIndex(index, ['task-z', 'task-z'])).toThrow()
    expect(() => parseAcceptanceIndex(index, [])).toThrow()
  })
  it('uses exact bounded APIs and writes only the frozen candidate fields', async () => {
    mockApi.mockResolvedValueOnce(acceptanceCurrent())
    await fetchTaskAcceptance(id)
    expect(mockApi).toHaveBeenLastCalledWith(`/tasks/${id}/acceptance`, { signal: undefined })
    mockApi.mockResolvedValueOnce(acceptanceCandidate())
    await previewTaskAcceptance(acceptanceCurrent(), 'accepted', acceptanceCandidate().notes)
    expect(mockApi.mock.lastCall![1].body).toBe(JSON.stringify({ decision: 'accepted', notes: acceptanceCandidate().notes }))
    mockApi.mockResolvedValueOnce(acceptanceOperation())
    await writeTaskAcceptance(acceptanceCandidate(), 'original-request')
    expect(JSON.parse(mockApi.mock.lastCall![1].body)).toEqual({
      request_id: 'original-request', decision: 'accepted', notes: acceptanceCandidate().notes,
      expected_revision: 0, candidate_hash: '7'.repeat(64), consent: true,
    })
    mockApi.mockResolvedValueOnce(acceptanceOperation())
    await fetchAcceptanceOperation(id, 'original-request')
    expect(mockApi.mock.lastCall![0]).toBe(`/tasks/${id}/acceptance/operations/original-request`)
    expect(mockApi.mock.lastCall![1].method).toBeUndefined()
    mockApi.mockResolvedValueOnce(acceptanceHistory())
    await fetchAcceptanceHistory(id, 1)
    expect(mockApi.mock.lastCall![0]).toBe(`/tasks/${id}/acceptance/history?page=1`)
    mockApi.mockResolvedValueOnce({ schema_version: 1, unit: 'task_acceptance_index', task_ids: [id],
      items: [{ task_id: id, status: 'unreviewed', revision: 0, snapshot_hash: 'a'.repeat(64), last_decision_id: null, last_decision_at: null }] })
    await fetchAcceptanceIndex([id])
    expect(new URLSearchParams(mockApi.mock.lastCall![0].split('?')[1]).get('task_ids')).toBe(JSON.stringify([id]))
  })
  it('does not retry writes or original receipt GETs on unknown or 404', async () => {
    mockApi.mockRejectedValue(new Error('404'))
    await expect(writeTaskAcceptance(acceptanceCandidate(), 'original-request')).rejects.toThrow()
    expect(mockApi).toHaveBeenCalledTimes(1)
    await expect(fetchAcceptanceOperation(id, 'original-request')).rejects.toThrow()
    expect(mockApi).toHaveBeenCalledTimes(2)
  })
  it('checks abort both before requests and after a late response', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(fetchTaskAcceptance(id, controller.signal)).rejects.toThrow()
    expect(mockApi).not.toHaveBeenCalled()
    const late = new AbortController()
    mockApi.mockImplementation(async () => { late.abort(); return acceptanceCurrent() })
    await expect(fetchTaskAcceptance(id, late.signal)).rejects.toThrow()
  })
})
