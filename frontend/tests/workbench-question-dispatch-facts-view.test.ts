import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  QuestionDispatchGroupPanel,
  QuestionDispatchCandidateFacts,
} from '../src/workbench/QuestionDispatchFacts'
import {
  dispatchCandidate,
  dispatchDetail,
  dispatchGroup,
  dispatchJob,
} from './question-dispatch-test-data'

const m = vi.hoisted(() => ({ buttons: [] as any[] }))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.label)
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppLoading: () => null,
}))
const t = (_zh: string, en: string) => en
function facts(answered = 0, accepted = 0) {
  return {
    group: dispatchGroup(answered, accepted),
    source: dispatchJob('applied'),
    reports: [],
    answers: [],
  } as any
}
beforeEach(() => {
  m.buttons = []
})
describe('same business group presentation and dependency facts', () => {
  it('shows both stable pending questions and allows either independently selected answer', () => {
    const onAnswer = vi.fn()
    const html = renderToStaticMarkup(
      createElement(QuestionDispatchGroupPanel, {
        facts: facts(),
        t,
        onRetry: vi.fn(),
        onAnswer,
        onDismiss: vi.fn(),
      }),
    )
    expect(html).toContain('Question from worker 1?')
    expect(html).toContain('Question from worker 2?')
    const answers = m.buttons.filter(
      (button) => button.label === 'Answer question',
    )
    expect(answers.map((button) => button.disabled)).toEqual([false, false])
    answers[1].onClick()
    answers[0].onClick()
    expect(onAnswer.mock.calls).toEqual([['question-1'], ['question-0']])
  })
  it('keeps one accepted answer and a sibling question visibly incomplete', () => {
    const html = renderToStaticMarkup(
      createElement(QuestionDispatchGroupPanel, {
        facts: facts(1, 1),
        t,
        onRetry: vi.fn(),
      }),
    )
    expect(html).toContain('Report group incomplete')
    expect(html).not.toContain('Both reports accepted')
    expect(html).toContain('artifact-answer-0')
    expect(html).toContain('run-answer-0')
    expect(html).toContain('Question from worker 2?')
  })
  it.each([0, 1, 2])(
    'presents %s exact accepted reports with current decisions across their actual Runs',
    (accepted) => {
      const html = renderToStaticMarkup(
        createElement(QuestionDispatchGroupPanel, {
          facts: facts(2, accepted),
          t,
          onRetry: vi.fn(),
        }),
      )
      expect(html).toContain(
        accepted === 2
          ? 'Both reports accepted'
          : 'Both reports require review',
      )
      expect(html).not.toContain('Task completed')
      expect(html).toContain('artifact-answer-0')
      expect(html).toContain('artifact-answer-1')
      expect(
        m.buttons
          .filter((button) => button.label === 'Open report and review')
          .map((button) => button.href),
      ).toEqual([
        '#run/run-answer-0?runArtifact=artifact-answer-0',
        '#run/run-answer-1?runArtifact=artifact-answer-1',
      ])
    },
  )
  it('shows failed answer provenance while retaining the sibling pending question', () => {
    const value = facts(1, 0)
    value.group.workers[0].report = null
    const job = dispatchJob('applied', 'answer')
    job.run!.status = 'failed'
    job.workers[0].status = 'failed'
    job.workers[0].result = null
    job.workers[0].error = 'structured_response_invalid'
    value.answers = [
      {
        workerKey: 'researcher',
        job,
        facts: { detail: dispatchDetail('answer') },
      },
    ]
    const html = renderToStaticMarkup(
      createElement(QuestionDispatchGroupPanel, {
        facts: value,
        t,
        onRetry: vi.fn(),
      }),
    )
    expect(html).toContain('Answer Run outcome')
    expect(html).toContain('failed')
    expect(html).toContain('structured_response_invalid')
    expect(html).toContain('run-answer-0')
    expect(html).toContain('agent-answer-0')
    expect(html).toContain('call-answer-0')
    expect(html).toContain('Question from worker 2?')
    expect(html).toContain('Report group incomplete')
  })
  it.each(['unknown', 'active', 'blocked', 'prerequisite'])(
    'blocks the appropriate actions for %s while retaining exact readable provenance',
    (kind) => {
      const value = facts(),
        onAnswer = vi.fn(),
        onDismiss = vi.fn()
      if (kind === 'unknown') value.group.outcome_unknown = true
      if (kind === 'active') value.group.active_run_ids = ['run-answer-0']
      const html = renderToStaticMarkup(
        createElement(QuestionDispatchGroupPanel, {
          facts: value,
          t,
          onRetry: vi.fn(),
          onAnswer,
          onDismiss,
          blocked: kind === 'blocked',
          answerBlocked: kind === 'prerequisite',
        }),
      )
      const answer = m.buttons.find(
        (button) => button.label === 'Answer question',
      )
      const dismiss = m.buttons.find(
        (button) => button.label === 'Dismiss question',
      )
      expect(answer.disabled).toBe(true)
      expect(dismiss.disabled).toBe(kind !== 'prerequisite')
      answer.onClick()
      dismiss.onClick()
      expect(onAnswer).not.toHaveBeenCalled()
      expect(onDismiss.mock.calls.length).toBe(kind === 'prerequisite' ? 1 : 0)
      expect(html).toContain('agent-initial-0')
      expect(html).toContain('call-initial-0')
    },
  )
  it('shows only selected worker facts when reviewing original sources for an answer', () => {
    const html = renderToStaticMarkup(
      createElement(QuestionDispatchCandidateFacts, {
        candidate: dispatchCandidate(),
        selectedWorkerKey: 'reviewer',
        t,
      }),
    )
    expect(html).toContain('Independent objective 2')
    expect(html).not.toContain('Independent objective 1')
    expect(html).toContain('README.md')
    expect(html).toContain('8')
    expect(html).toContain('a'.repeat(64))
    expect(html).toContain('4'.repeat(64))
  })
})
