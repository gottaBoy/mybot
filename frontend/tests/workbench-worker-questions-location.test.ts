import { describe, expect, it, vi } from 'vitest'
import {
  admitQuestionRequest,
  navigateQuestionResult,
} from '../src/workbench/question-request-location'
import {
  readTaskWorkspaceLocation,
  taskWorkspaceHref,
} from '../src/workbench/task-workspace-location'

describe('exclusive original question and dismissal markers', () => {
  const oldKeys = [
    'taskSend',
    'codingRequest',
    'taskPlanRequest',
    'taskSuggestionRequest',
    'taskPiToolRequest',
    'taskWorkerDispatchRequest',
  ]
  it.each(['job', 'dismiss'] as const)(
    'round trips only the exact %s request ID',
    (kind) => {
      const destination =
        kind === 'job'
          ? { questionRequestId: 'original-request' }
          : { questionDismissRequestId: 'original-request' }
      const href = taskWorkspaceHref('task-question', {
        tab: 'conversation',
        ...destination,
      })
      expect(readTaskWorkspaceLocation(`http://localhost/${href}`)).toEqual({
        tab: 'conversation',
        ...destination,
      })
      expect(href).not.toContain('answer=')
    },
  )
  it.each(['taskQuestionRequest', 'taskQuestionDismissRequest'])(
    'rejects malformed and all competing %s markers',
    (key) => {
      for (const query of [
        `${key}=short`,
        `${key}=%ZZ`,
        `${key}=original-request&${key}=other-request`,
        ...[
          ...oldKeys,
          key === 'taskQuestionRequest'
            ? 'taskQuestionDismissRequest'
            : 'taskQuestionRequest',
        ].map((other) => `${key}=original-request&${other}=other-request`),
      ])
        expect(
          readTaskWorkspaceLocation(
            `http://localhost/#task/task-question?${query}`,
          ).error,
        ).toBeDefined()
      expect(() =>
        taskWorkspaceHref('task-question', {
          questionRequestId: 'original-request',
          questionDismissRequestId: 'other-request',
        }),
      ).toThrow()
    },
  )
  it('accepts the exact existing marker without rewriting managed or unmanaged history', () => {
    const push = vi.fn()
    const canOpen = vi.fn()
    expect(
      admitQuestionRequest({
        taskId: 'task-question',
        location: { tab: 'work', questionRequestId: 'original-request' },
        requestId: 'original-request',
        kind: 'job',
        push,
        canOpen,
      }),
    ).toBe(true)
    expect(push).not.toHaveBeenCalled()
    expect(canOpen).not.toHaveBeenCalled()
  })
  it('immediately rejects different or competing markers before any navigation attempt', () => {
    for (const location of [
      { tab: 'goal', questionRequestId: 'other-request' },
      { tab: 'goal', questionDismissRequestId: 'original-request' },
      { tab: 'goal', codingRequestId: 'other-request' },
      { tab: 'goal', error: 'question_invalid' },
    ] as const) {
      const push = vi.fn()
      expect(
        admitQuestionRequest({
          taskId: 'task-question',
          location,
          requestId: 'original-request',
          kind: 'job',
          push,
          canOpen: () => true,
        }),
      ).toBe(false)
      expect(push).not.toHaveBeenCalled()
    }
  })
  it('uses shared guarded managed push when replace rejects an unmanaged entry', () => {
    const push = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    const canOpen = vi.fn(() => true)
    expect(
      admitQuestionRequest({
        taskId: 'task-question',
        location: { tab: 'work' },
        requestId: 'original-request',
        kind: 'job',
        push,
        canOpen,
      }),
    ).toBe(true)
    expect(push.mock.calls).toEqual([
      [
        '#task/task-question?taskTab=work&taskQuestionRequest=original-request',
        { replace: true },
      ],
      ['#task/task-question?taskTab=work&taskQuestionRequest=original-request'],
    ])
    expect(canOpen).toHaveBeenCalledOnce()
  })
  it('does not replace another dirty/busy form guard when managed replace is rejected', () => {
    const push = vi.fn(() => false)
    expect(
      admitQuestionRequest({
        taskId: 'task-question',
        location: { tab: 'goal' },
        requestId: 'original-request',
        kind: 'dismiss',
        push,
        canOpen: () => false,
      }),
    ).toBe(false)
    expect(push).toHaveBeenCalledTimes(1)
  })
  it('settles a known result with a guarded new push when the current entry is unmanaged', () => {
    const push = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect(
      navigateQuestionResult(
        '#task/task-question?taskTab=work&taskRun=run-answer',
        push,
        () => true,
      ),
    ).toBe(true)
    expect(push.mock.calls).toEqual([
      [
        '#task/task-question?taskTab=work&taskRun=run-answer',
        { replace: true },
      ],
      ['#task/task-question?taskTab=work&taskRun=run-answer'],
    ])
  })
  it('retains the original result marker when another form blocks settlement navigation', () => {
    const push = vi.fn(() => false)
    expect(
      navigateQuestionResult('#task/task-question', push, () => false),
    ).toBe(false)
    expect(push).toHaveBeenCalledTimes(1)
  })
})
