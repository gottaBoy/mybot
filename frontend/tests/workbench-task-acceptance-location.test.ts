import { describe, expect, it, vi } from 'vitest'
import { readTaskWorkspaceLocation, taskWorkspaceHref } from '../src/workbench/task-workspace-location'
import { admitAcceptanceRequest } from '../src/workbench/task-acceptance-location'
import { admitQuestionRequest } from '../src/workbench/question-request-location'

describe('exclusive original Task acceptance operation marker', () => {
  const marker = '#task/task-one?taskTab=review&taskAcceptanceRequest=original-request'
  const keys = [
    ['pendingRequestId', 'taskSend'], ['codingRequestId', 'codingRequest'],
    ['planRequestId', 'taskPlanRequest'], ['suggestionRequestId', 'taskSuggestionRequest'],
    ['piToolRequestId', 'taskPiToolRequest'], ['workerDispatchRequestId', 'taskWorkerDispatchRequest'],
    ['questionRequestId', 'taskQuestionRequest'], ['questionDismissRequestId', 'taskQuestionDismissRequest'],
    ['questionDispatchRequestId', 'taskQuestionDispatchRequest'],
    ['questionDispatchActionRequestId', 'taskQuestionDispatchActionRequest'],
    ['questionDispatchDismissRequestId', 'taskQuestionDispatchDismissRequest'],
  ]
  it('writes and restores only the original ID without notes/body/consent', () => {
    expect(taskWorkspaceHref('task-one', { tab: 'review', acceptanceRequestId: 'original-request' })).toBe(marker)
    expect(readTaskWorkspaceLocation(marker)).toEqual({ tab: 'review', acceptanceRequestId: 'original-request' })
  })
  it.each(keys)('rejects mixed %s markers in readers and writers', (field, key) => {
    expect(readTaskWorkspaceLocation(`${marker}&${key}=another-request`).error).toBeDefined()
    expect(() => taskWorkspaceHref('task-one', {
      acceptanceRequestId: 'original-request', [field]: 'another-request',
    })).toThrow()
  })
  it.each(['', 'short', 'a'.repeat(101), 'invalid%2Frequest', '%E0%A4%A'])('fails closed for invalid original ID %s', (value) => {
    expect(readTaskWorkspaceLocation(`#task/task-one?taskAcceptanceRequest=${value}`).error).toBe('acceptance_invalid')
  })
  it('rejects duplicate markers including encoded keys', () => {
    expect(readTaskWorkspaceLocation(`${marker}&taskAcceptanceRequest=original-request`).error).toBe('acceptance_invalid')
    expect(readTaskWorkspaceLocation(`${marker}&%74askAcceptanceRequest=original-request`).error).toBe('acceptance_invalid')
  })
  it('admits the original marker through replace and only then guarded managed push fallback', () => {
    const push = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    const canOpen = vi.fn().mockReturnValue(true)
    expect(admitAcceptanceRequest({ taskId: 'task-one', location: { tab: 'review' },
      requestId: 'original-request', push, canOpen })).toBe(true)
    expect(push.mock.calls).toEqual([[marker, { replace: true }], [marker]])
  })
  it('never admits another ID or a competing question/operation marker', () => {
    const push = vi.fn(), canOpen = vi.fn().mockReturnValue(true)
    for (const location of [
      { tab: 'review', acceptanceRequestId: 'another-request' },
      { tab: 'review', questionRequestId: 'question-request' },
      { tab: 'review', error: 'acceptance_invalid' },
    ] as const) {
      expect(admitAcceptanceRequest({ taskId: 'task-one', location, requestId: 'original-request', push, canOpen })).toBe(false)
    }
    expect(push).not.toHaveBeenCalled()
    expect(admitQuestionRequest({ taskId: 'task-one', location: { tab: 'review', acceptanceRequestId: 'original-request' },
      requestId: 'question-request', kind: 'job', push, canOpen })).toBe(false)
  })
  it('preserves an already admitted original ID without adding history or a write', () => {
    const push = vi.fn(), canOpen = vi.fn()
    expect(admitAcceptanceRequest({ taskId: 'task-one',
      location: { tab: 'review', acceptanceRequestId: 'original-request' }, requestId: 'original-request', push, canOpen })).toBe(true)
    expect(push).not.toHaveBeenCalled()
  })
  it('fails the stamp if either shared guard or unmanaged entry admission refuses', () => {
    const push = vi.fn().mockReturnValue(false), canOpen = vi.fn().mockReturnValue(false)
    expect(admitAcceptanceRequest({ taskId: 'task-one', location: { tab: 'review' }, requestId: 'original-request', push, canOpen })).toBe(false)
    expect(push).toHaveBeenCalledTimes(1)
  })
})
