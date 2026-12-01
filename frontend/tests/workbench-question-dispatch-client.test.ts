import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyQuestionDispatch,
  fetchDispatchDismissal,
  fetchQuestionDispatch,
  fetchQuestionDispatchGroup,
  fetchQuestionDispatchState,
  parseDispatchAttempt,
  parseDispatchDismissal,
  parseDispatchQuestion,
  parseQuestionDispatchCandidate,
  parseQuestionDispatchConfig,
  parseQuestionDispatchGroup,
  parseQuestionDispatchJob,
  prepareQuestionDispatch,
  previewDispatchAnswer,
  previewQuestionDispatch,
  dismissDispatchQuestion,
} from '../src/workbench/question-dispatch'
import {
  dispatchCandidate,
  dispatchDetail,
  dispatchGroup,
  dispatchJob,
  dispatchQuestion,
  questionTask,
  stamp,
} from './question-dispatch-test-data'
import {
  fetchDispatchGroupFacts,
  fetchDispatchQuestionFacts,
  questionDispatchRunFacts,
} from '../src/workbench/QuestionDispatchFacts'
import {
  recordedRunExecution,
  runControlAllowed,
} from '../src/workbench/run-execution'
import { admitQuestionRequest } from '../src/workbench/question-request-location'
import {
  readTaskWorkspaceLocation,
  taskWorkspaceHref,
} from '../src/workbench/task-workspace-location'

afterEach(() => vi.unstubAllGlobals())
const respond = (value: unknown) => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(value), { status: 200 }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
describe('schema4 exact dispatch wire', () => {
  it('accepts exact nullable SQL fields, empty selections/files and a shared full text model', () => {
    expect(
      parseQuestionDispatchCandidate(dispatchCandidate(), questionTask.id),
    ).toEqual(dispatchCandidate())
    expect(
      parseQuestionDispatchJob(dispatchJob('applied'), questionTask.id),
    ).toEqual(dispatchJob('applied'))
    expect(recordedRunExecution(dispatchDetail(), true)?.schema_version).toBe(4)
    const candidate = dispatchCandidate()
    candidate.snapshot.workers.forEach((worker) => {
      worker.files[0].bytes = 0
    })
    expect(parseQuestionDispatchCandidate(candidate, questionTask.id)).toEqual(
      candidate,
    )
    candidate.config.workers.forEach((worker) => {
      worker.files = []
    })
    candidate.snapshot.workers.forEach((worker) => {
      worker.files = []
    })
    expect(parseQuestionDispatchCandidate(candidate, questionTask.id)).toEqual(
      candidate,
    )
  })
  it('sends initial config only and exact prepare/execute/discard hashes with no group or source bodies', async () => {
    const candidate = dispatchCandidate()
    let fetch = respond(candidate)
    await previewQuestionDispatch(questionTask, candidate.config)
    expect(fetch.mock.calls[0][0]).toBe(
      `/api/tasks/${questionTask.id}/question-dispatches/preview`,
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(candidate.config)
    fetch = respond(dispatchJob())
    await prepareQuestionDispatch(questionTask, 'dispatch-initial', candidate)
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      ...candidate.config,
      request_id: 'dispatch-initial',
      preview_hash: candidate.candidate_hash,
    })
    for (const action of ['execute', 'discard'] as const) {
      fetch = respond(
        dispatchJob(action === 'execute' ? 'applied' : 'discarded'),
      )
      await applyQuestionDispatch(questionTask.id, dispatchJob(), action)
      expect(fetch.mock.calls[0][0]).toBe(
        `/api/tasks/${questionTask.id}/question-dispatches/dispatch-initial/${action}`,
      )
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
        candidate_hash: candidate.candidate_hash,
        consent: true,
      })
    }
  })
  it.each([0, 1])(
    'previews and prepares only selected worker %s with an explicit answer and new budgets',
    async (index) => {
      const candidate = dispatchCandidate('answer', index),
        question = dispatchQuestion(index)
      const config = {
        answer: candidate.snapshot.reply!.answer,
        max_output_tokens: 1800,
        call_timeout_seconds: 120,
        minutes: 5,
      }
      let fetch = respond(candidate)
      expect(
        await previewDispatchAnswer(
          questionTask,
          question,
          config,
          dispatchCandidate(),
        ),
      ).toEqual(candidate)
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(config)
      expect(fetch.mock.calls[0][0]).toContain(
        `/dispatch-questions/question-${index}/preview-answer`,
      )
      fetch = respond(dispatchJob('prepared', 'answer', index))
      await prepareQuestionDispatch(
        questionTask,
        `dispatch-answer-${index}`,
        candidate,
      )
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
        ...config,
        request_id: `dispatch-answer-${index}`,
        preview_hash: candidate.candidate_hash,
      })
      expect(candidate.config.workers).toHaveLength(1)
    },
  )
  it('gets original jobs/group and Task-level dismissal receipts after the question disappeared', async () => {
    let fetch = respond(dispatchJob())
    await fetchQuestionDispatch(questionTask.id, 'dispatch-initial')
    expect(fetch.mock.calls[0][0]).toBe(
      `/api/tasks/${questionTask.id}/question-dispatches/dispatch-initial`,
    )
    fetch = respond(dispatchGroup())
    await fetchQuestionDispatchGroup(questionTask.id, 'dispatch-initial')
    expect(fetch.mock.calls[0][0]).toContain(
      '/question-dispatch-groups/dispatch-initial',
    )
    const receipt = {
      schema_version: 1,
      unit: 'dispatch_question_dismissal',
      request_id: 'dismiss-request',
      task_id: questionTask.id,
      group_request_id: 'dispatch-initial',
      question_id: 'question-0',
      question_hash: dispatchQuestion().question_hash,
      state: 'applied',
      created_at: stamp,
    }
    fetch = respond(receipt)
    await dismissDispatchQuestion(dispatchQuestion(), 'dismiss-request')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      request_id: 'dismiss-request',
      question_hash: receipt.question_hash,
      consent: true,
    })
    fetch = respond(receipt)
    await fetchDispatchDismissal(questionTask.id, 'dismiss-request')
    expect(fetch.mock.calls[0][0]).toContain(
      '/dispatch-question-dismissals/dismiss-request',
    )
    expect(fetch.mock.calls[0][1].method).toBeUndefined()
    expect(() =>
      parseDispatchDismissal(
        { ...receipt, group_request_id: 'another-group' },
        questionTask.id,
        'dismiss-request',
        dispatchQuestion(),
      ),
    ).toThrow()
  })
  it('rejects malformed advertised list envelopes without silently returning an empty group', async () => {
    for (const value of [
      {},
      { prepared: null },
      { prepared: null, group: null, error: 'error' },
      { prepared: dispatchJob('discarded'), group: null },
    ]) {
      respond(value)
      await expect(
        fetchQuestionDispatchState(questionTask.id),
      ).rejects.toThrow()
    }
  })
})
describe('strict candidates, source identities and schema4', () => {
  it.each([
    (c: any) => {
      c.unit = 'worker_dispatch_candidate'
    },
    (c: any) => {
      c.stage = null
    },
    (c: any) => {
      c.schema_version = 4
    },
    (c: any) => {
      c.task_id = 'other-task'
    },
    (c: any) => {
      c.config.workers.reverse()
    },
    (c: any) => {
      c.config.workers[1].key = c.config.workers[0].key
    },
    (c: any) => {
      c.config.workers[0].extra = true
    },
    (c: any) => {
      c.snapshot.workers[0].model_id = 'model-question'
    },
    (c: any) => {
      c.snapshot.workers[1].model.name = 'changed same-model name'
    },
    (c: any) => {
      c.snapshot.workers[1].files[0].sha256 = 'f'.repeat(64)
    },
    (c: any) => {
      c.snapshot.workers[1].input_hash = null
    },
    (c: any) => {
      delete c.snapshot.task.created_at
    },
    (c: any) => {
      c.snapshot.task.created_at = null
    },
    (c: any) => {
      c.snapshot.project.directory = '/unexposed'
    },
    (c: any) => {
      c.snapshot.reply = {}
    },
    (c: any) => {
      c.snapshot.task_plan_scope = null
    },
  ])('rejects candidate drift %s', (mutate) => {
    const candidate = dispatchCandidate()
    mutate(candidate)
    expect(() =>
      parseQuestionDispatchCandidate(candidate, questionTask.id),
    ).toThrow()
  })
  it.each([
    (q: any) => {
      q.unit = 'worker_question'
    },
    (q: any) => {
      q.source_attempt_id = null
    },
    (q: any) => {
      q.source_call_id = null
    },
    (q: any) => {
      q.state = 'answered'
    },
    (q: any) => {
      q.answer_request_id = 'dispatch-answer-0'
    },
    (q: any) => {
      q.dismissed_at = stamp
    },
    (q: any) => {
      q.group_request_id = ''
    },
  ])('rejects malformed question %s', (mutate) => {
    const question = dispatchQuestion()
    mutate(question)
    expect(() => parseDispatchQuestion(question, questionTask.id)).toThrow()
  })
  it('rejects a sibling answer, changed frozen model or added source file', async () => {
    for (const mutate of [
      (c: any) => {
        c.snapshot.reply.source_attempt_id = 'attempt-other'
      },
      (c: any) => {
        c.snapshot.reply.worker_key = 'reviewer'
      },
      (c: any) => {
        c.snapshot.workers[0].model.endpoint = 'http://changed.local'
      },
      (c: any) => {
        c.snapshot.workers[0].files[0].bytes = 9
      },
    ]) {
      const candidate = dispatchCandidate('answer')
      mutate(candidate)
      respond(candidate)
      await expect(
        previewDispatchAnswer(
          questionTask,
          dispatchQuestion(),
          {
            answer: 'Explicit answer 1.',
            max_output_tokens: 1800,
            call_timeout_seconds: 120,
            minutes: 5,
          },
          dispatchCandidate(),
        ),
      ).rejects.toThrow()
    }
  })
  it.each([
    (d: any) => {
      d.execution.schema_version = 3
    },
    (d: any) => {
      d.execution.harness.id = 'bounded-workers-v1'
    },
    (d: any) => {
      d.execution.actions.resume = 'explicit_replay'
    },
    (d: any) => {
      d.execution.models[0].invocation = 'native_tools'
    },
    (d: any) => {
      d.run.config.max_calls = 1
    },
    (d: any) => {
      d.run.config.coordinator_model = 'other-model'
    },
    (d: any) => {
      d.run.context.models['model-other'] =
        d.run.context.models['model-question']
    },
    (d: any) => {
      delete d.run.source_run_id
    },
    (d: any) => {
      d.run.source_run_id = 'run-other'
    },
    (d: any) => {
      d.question_dispatch.group_request_id = 'other-request'
    },
    (d: any) => {
      d.question_dispatch.workers[0].input_hash = 'e'.repeat(64)
    },
    (d: any) => {
      d.question_dispatch.workers[0].agent_id = 'other-agent'
    },
    (d: any) => {
      d.calls[0].run_id = 'run-other'
    },
    (d: any) => {
      d.calls[0].agent_id = d.calls[1].agent_id
    },
    (d: any) => {
      d.calls[0].model_id = 'model-other'
    },
    (d: any) => {
      d.agents[0].objective = 'Sibling goal'
    },
  ])('fails schema4 execution closed before controls %s', (mutate) => {
    const detail = dispatchDetail()
    mutate(detail)
    expect(() => recordedRunExecution(detail, true)).toThrow()
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
    expect(runControlAllowed(detail, 'retry', true)).toBe(false)
  })
  it('requires answer source exactly and rejects second question/report mismatch', () => {
    const detail = dispatchDetail('answer')
    expect(recordedRunExecution(detail, true)?.schema_version).toBe(4)
    detail.run.source_run_id = null
    expect(() => questionDispatchRunFacts(detail)).toThrow()
    const attempt = dispatchJob('applied', 'answer').workers[0]
    attempt.result = { type: 'question', question_id: 'question-new' }
    expect(() =>
      parseDispatchAttempt(attempt, questionTask.id, 'answer'),
    ).toThrow()
    const malformed = dispatchDetail('answer')
    malformed.artifacts[0].agent_id = 'agent-sibling'
    expect(() => questionDispatchRunFacts(malformed)).toThrow()
  })
  it('bounds initial and answer counts independently and enforces unique union bytes', () => {
    expect(() =>
      parseQuestionDispatchConfig(dispatchCandidate('answer').config),
    ).toThrow()
    expect(() =>
      parseQuestionDispatchConfig(dispatchCandidate().config, 'answer'),
    ).toThrow()
    const candidate = dispatchCandidate()
    for (let index = 0; index < 2; index++) {
      const path = `large-${index}.txt`
      candidate.snapshot.task.files.push(path)
      candidate.config.workers[index].files.push(path)
      candidate.snapshot.workers[index].files.push({
        path,
        bytes: 32768,
        sha256: 'e'.repeat(64),
      })
    }
    expect(() =>
      parseQuestionDispatchCandidate(candidate, questionTask.id),
    ).toThrow()
  })
})
describe('exact group sources and two current report reviews', () => {
  it.each([0, 1, 2])(
    'accepts group with %s actual answered reports without promoting a single report',
    (answered) => {
      const group = dispatchGroup(answered, answered)
      expect(
        parseQuestionDispatchGroup(group, questionTask.id, 'dispatch-initial'),
      ).toEqual(group)
      expect(group.all_reports_accepted).toBe(answered === 2)
    },
  )
  it.each([
    (g: any) => {
      g.all_reports_present = true
    },
    (g: any) => {
      g.all_reports_accepted = true
    },
    (g: any) => {
      g.pending_questions = 0
    },
    (g: any) => {
      g.workers[1].key = g.workers[0].key
    },
    (g: any) => {
      g.workers[0].question.source_run_id = 'run-other'
    },
    (g: any) => {
      g.workers[0].question.source_attempt_id = 'attempt-other'
    },
    (g: any) => {
      g.workers[0].report.run_id = 'run-initial'
    },
    (g: any) => {
      g.workers[0].report.extra = true
    },
  ])('rejects inconsistent group claims %s', (mutate) => {
    const group = dispatchGroup(1, 1)
    mutate(group)
    expect(() => parseQuestionDispatchGroup(group, questionTask.id)).toThrow()
  })
  function realReads(answered = 2, accepted = 2) {
    const group = dispatchGroup(answered, accepted)
    const fetch = vi.fn(async (path: string) => {
      let value: unknown
      if (path.includes('/question-dispatch-groups/')) value = group
      else if (path.endsWith('/question-dispatches/dispatch-initial'))
        value = dispatchJob('applied')
      else if (path.endsWith('/runs/run-initial')) value = dispatchDetail()
      else if (path.includes('/question-dispatches/dispatch-answer-'))
        value = dispatchJob('applied', 'answer', Number(path.at(-1)))
      else if (path.includes('/runs/run-answer-')) {
        const detail = dispatchDetail('answer', Number(path.at(-1)))
        detail.artifacts[0].decision =
          Number(path.at(-1)) < accepted ? 'accepted' : 'pending'
        value = detail
      } else if (path.includes('/dispatch-questions/'))
        value = dispatchQuestion(
          Number(path.at(-1)),
          Number(path.at(-1)) < answered ? 'answered' : 'pending',
        )
      else throw new Error(`Unexpected ${path}`)
      return new Response(JSON.stringify(value))
    })
    vi.stubGlobal('fetch', fetch)
    return { fetch, group }
  }
  it('independently GETs exact initial and answer Runs plus both report hashes and rechecks current group', async () => {
    const { fetch } = realReads()
    const facts = await fetchDispatchGroupFacts(
      questionTask.id,
      'dispatch-initial',
    )
    expect(facts.reports.map((item) => item.reference.run_id)).toEqual([
      'run-answer-0',
      'run-answer-1',
    ])
    expect(facts.group.all_reports_accepted).toBe(true)
    expect(
      fetch.mock.calls.filter(([path]) =>
        path.includes('/question-dispatch-groups/'),
      ),
    ).toHaveLength(2)
    expect(
      fetch.mock.calls.every(
        (call) => call.length === 1 || !(call as any)[1]?.method,
      ),
    ).toBe(true)
  })
  it('validates a selected question independently and never derives its identity from a latest Run', async () => {
    const { fetch } = realReads(0, 0)
    const facts = await fetchDispatchQuestionFacts(
      questionTask.id,
      'question-1',
    )
    expect(facts.question.worker_key).toBe('reviewer')
    expect(fetch.mock.calls.map(([path]) => path)).toContain(
      '/api/runs/run-initial',
    )
  })
  it('rejects changed exact report reviews and body checksums before group controls', async () => {
    const { group } = realReads()
    group.workers[1].report!.sha256 = '0'.repeat(64)
    await expect(
      fetchDispatchGroupFacts(questionTask.id, 'dispatch-initial'),
    ).rejects.toThrow()
  })
})
describe('original operation marker exclusivity', () => {
  const old = [
    'taskSend',
    'codingRequest',
    'taskPlanRequest',
    'taskSuggestionRequest',
    'taskPiToolRequest',
    'taskWorkerDispatchRequest',
    'taskQuestionRequest',
    'taskQuestionDismissRequest',
  ]
  const markers = {
    taskQuestionDispatchRequest: 'questionDispatchRequestId',
    taskQuestionDispatchActionRequest: 'questionDispatchActionRequestId',
    taskQuestionDispatchDismissRequest: 'questionDispatchDismissRequestId',
  } as const
  it.each(Object.keys(markers) as Array<keyof typeof markers>)(
    'round trips %s without body data',
    (marker) => {
      const field = markers[marker]
      const href = taskWorkspaceHref(questionTask.id, {
        tab: 'work',
        [field]: 'original-request',
      })
      expect(readTaskWorkspaceLocation(href)[field]).toBe('original-request')
      for (const other of [
        ...old,
        ...Object.keys(markers).filter((key) => key !== marker),
      ]) {
        expect(
          readTaskWorkspaceLocation(`${href}&${other}=another-request`).error,
        ).toBeTruthy()
      }
      expect(
        readTaskWorkspaceLocation(`${href}&${marker}=original-request`).error,
      ).toBeTruthy()
      expect(
        readTaskWorkspaceLocation(`#task/${questionTask.id}?${marker}=%ZZ`)
          .error,
      ).toBeTruthy()
    },
  )
  it('never overwrites a conflicting original request ID and admits an existing exact marker', () => {
    const push = vi.fn(() => true),
      canOpen = vi.fn(() => true)
    const args = {
      taskId: questionTask.id,
      requestId: 'original-request',
      kind: 'dispatch' as const,
      push,
      canOpen,
    }
    expect(
      admitQuestionRequest({
        ...args,
        location: {
          tab: 'work',
          questionDispatchRequestId: 'original-request',
        },
      }),
    ).toBe(true)
    expect(push).not.toHaveBeenCalled()
    expect(
      admitQuestionRequest({
        ...args,
        location: { tab: 'work', questionDispatchRequestId: 'another-request' },
      }),
    ).toBe(false)
    expect(
      admitQuestionRequest({
        ...args,
        location: { tab: 'work', questionRequestId: 'older-request' },
      }),
    ).toBe(false)
  })
  it('promotes only the same prepared original ID through the shared guard and never downgrades an action marker', () => {
    const push = vi.fn(() => true),
      canOpen = vi.fn(() => true)
    const args = {
      taskId: questionTask.id,
      requestId: 'original-request',
      kind: 'dispatchAction' as const,
      push,
      canOpen,
    }
    expect(
      admitQuestionRequest({
        ...args,
        location: {
          tab: 'work',
          runId: 'run-initial',
          questionDispatchRequestId: 'original-request',
        },
      }),
    ).toBe(true)
    expect(push).toHaveBeenCalledWith(
      '#task/task-question?taskTab=work&taskRun=run-initial&taskQuestionDispatchActionRequest=original-request',
      { replace: true },
    )
    push.mockClear()
    expect(
      admitQuestionRequest({
        ...args,
        location: {
          tab: 'work',
          questionDispatchActionRequestId: 'original-request',
        },
      }),
    ).toBe(true)
    expect(push).not.toHaveBeenCalled()
    for (const location of [
      { tab: 'work' as const },
      { tab: 'work' as const, questionDispatchRequestId: 'another-request' },
      {
        tab: 'work' as const,
        questionDispatchActionRequestId: 'another-request',
      },
      {
        tab: 'work' as const,
        questionDispatchRequestId: 'original-request',
        questionRequestId: 'legacy-request',
      },
    ])
      expect(admitQuestionRequest({ ...args, location })).toBe(false)
    expect(
      admitQuestionRequest({
        ...args,
        kind: 'dispatch',
        location: {
          tab: 'work',
          questionDispatchActionRequestId: 'original-request',
        },
      }),
    ).toBe(false)
    expect(push).not.toHaveBeenCalled()
  })
})
