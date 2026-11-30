import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyQuestionRun,
  assertQuestionSource,
  dismissWorkerQuestion,
  fetchQuestionDismissal,
  fetchQuestionJob,
  fetchQuestionState,
  fetchWorkerQuestion,
  parseAnswerConfig,
  parseQuestionCandidate,
  parseQuestionConfig,
  parseQuestionDismissal,
  parseQuestionJob,
  parseQuestionRun,
  parseWorkerQuestion,
  prepareQuestionRun,
  previewQuestionAnswer,
  previewQuestionRun,
  sameQuestionValue,
} from '../src/workbench/worker-questions'
import {
  questionCandidate,
  questionDetail,
  questionJob,
  questionRecord,
  questionTask,
} from './question-test-data'

afterEach(() => vi.unstubAllGlobals())
function respond(value: unknown) {
  const fetch = vi
    .fn()
    .mockResolvedValue({ ok: true, status: 200, json: async () => value })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
describe('C03 strict public DTO and owner client', () => {
  it('admits exact initial and answer candidates with no body or key fields', () => {
    expect(
      parseQuestionCandidate(questionCandidate(), questionTask.id),
    ).toEqual(questionCandidate())
    const answer = questionCandidate('answer')
    expect(
      parseQuestionCandidate(answer, questionTask.id, {
        question: questionRecord(),
        answer: {
          answer: answer.snapshot.reply!.answer,
          max_output_tokens: 1800,
          call_timeout_seconds: 120,
          minutes: 5,
        },
      }),
    ).toEqual(answer)
    expect(sameQuestionValue({ a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true)
  })
  it.each([
    (x: any) => {
      x.schema_version = 2
    },
    (x: any) => {
      x.unit = 'worker_dispatch_candidate'
    },
    (x: any) => {
      x.extra = true
    },
    (x: any) => {
      x.stage = 'resume'
    },
    (x: any) => {
      delete x.snapshot.reply
    },
    (x: any) => {
      x.snapshot.reply = {}
    },
    (x: any) => {
      delete x.snapshot.task.created_at
    },
    (x: any) => {
      x.snapshot.task.project_id = 'other-project'
    },
    (x: any) => {
      x.snapshot.project.directory = '/private'
    },
    (x: any) => {
      x.snapshot.model.key_env = 'PRIVATE'
    },
    (x: any) => {
      x.snapshot.model.id = 'wrong-model'
    },
    (x: any) => {
      x.snapshot.model.kind = null
    },
    (x: any) => {
      x.snapshot.files[0].body = 'private source'
    },
    (x: any) => {
      x.snapshot.files[0].sha256 = 'not-a-hash'
    },
    (x: any) => {
      x.snapshot.files[0].path = 'other.ts'
    },
    (x: any) => {
      x.snapshot.files[0].bytes = 32769
    },
    (x: any) => {
      x.snapshot.input_hash = null
    },
    (x: any) => {
      x.snapshot.task_plan_scope = null
    },
    (x: any) => {
      x.config.max_calls = 1
    },
    (x: any) => {
      x.config.parallel = 1
    },
    (x: any) => {
      x.config.files = ['../source']
    },
    (x: any) => {
      x.config.files = ['README.md', 'README.md']
    },
    (x: any) => {
      x.config.objective = '\ud800'
    },
    (x: any) => {
      x.config.title = ' '
    },
    (x: any) => {
      x.config.minutes = 11
    },
  ])('rejects malformed candidate %#', (change) => {
    const candidate = questionCandidate()
    change(candidate)
    expect(() => parseQuestionCandidate(candidate, questionTask.id)).toThrow()
  })
  it('checks total bytes, exact answer source and stage restrictions', () => {
    const candidate = questionCandidate('answer')
    candidate.snapshot.reply!.source_call_id = 'other-call'
    expect(() =>
      parseQuestionCandidate(candidate, questionTask.id, {
        question: questionRecord(),
      }),
    ).toThrow()
    const job = questionJob('applied', 'answer')
    job.result = { type: 'question', question_id: 'second-question' }
    expect(() => parseQuestionJob(job, questionTask.id)).toThrow()
    expect(() =>
      parseAnswerConfig({
        answer: 'okay',
        minutes: 1,
        max_output_tokens: 255,
        call_timeout_seconds: 20,
      }),
    ).toThrow()
    expect(() =>
      parseQuestionConfig({ ...questionCandidate().config, title: ' padded ' }),
    ).toThrow()
  })
  it.each([
    (x: any) => {
      x.unit = 'question_run'
    },
    (x: any) => {
      x.state = 'answered'
    },
    (x: any) => {
      delete x.call_id
    },
    (x: any) => {
      x.result = {}
    },
    (x: any) => {
      x.run = {
        id: 'run-source',
        status: 'queued',
        error: null,
        outcome_unknown: false,
      }
    },
    (x: any) => {
      x.agent_id = 'agent-source'
    },
    (x: any) => {
      x.candidate.stage = 'answer'
    },
  ])('rejects malformed or prematurely applied preparation %#', (change) => {
    const job = questionJob()
    change(job)
    expect(() => parseQuestionJob(job, questionTask.id)).toThrow()
  })
  it.each([
    (x: any) => {
      x.unit = 'question_run_job'
    },
    (x: any) => {
      x.question = null
    },
    (x: any) => {
      x.source_call_id = null
    },
    (x: any) => {
      x.answer_run_id = 'run-answer'
    },
    (x: any) => {
      x.state = 'answered'
    },
    (x: any) => {
      x.dismissed_at = '2026-11-30T00:01:00Z'
    },
    (x: any) => {
      x.question = 'a'.repeat(2001)
    },
    (x: any) => {
      x.reason = '\u0000'
    },
    (x: any) => {
      delete x.answered_at
    },
    (x: any) => {
      x.answer = 'must not be public ledger field'
    },
  ])('rejects malformed question ledger %#', (change) => {
    const question = questionRecord()
    change(question)
    expect(() => parseWorkerQuestion(question, questionTask.id)).toThrow()
  })
  it('requires source request/Run/Agent/Call/input/model and result references to agree', () => {
    assertQuestionSource(questionRecord(), questionJob('applied'))
    for (const key of [
      'source_request_id',
      'source_run_id',
      'source_agent_id',
      'source_call_id',
      'model_id',
      'input_hash',
    ] as const) {
      const question = questionRecord()
      question[key] = key === 'input_hash' ? '0'.repeat(64) : 'other-source'
      expect(() =>
        assertQuestionSource(question, questionJob('applied')),
      ).toThrow()
    }
    const detail = questionDetail()
    expect(
      parseQuestionRun(
        detail.question_run,
        questionTask.id,
        detail.run.id,
        questionCandidate(),
      ),
    ).toBeDefined()
    const swapped = structuredClone(detail.question_run) as any
    swapped.question.source_run_id = 'another-run'
    expect(() =>
      parseQuestionRun(
        swapped,
        questionTask.id,
        detail.run.id,
        questionCandidate(),
      ),
    ).toThrow()
  })
  it('uses exact preview and prepare wire, with zero execution consent', async () => {
    let fetch = respond(questionCandidate())
    await previewQuestionRun(questionTask, questionCandidate().config)
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/question-runs/preview',
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(
      questionCandidate().config,
    )
    fetch = respond(questionJob())
    await prepareQuestionRun(
      questionTask,
      'source-request',
      questionCandidate(),
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      ...questionCandidate().config,
      request_id: 'source-request',
      preview_hash: 'e'.repeat(64),
    })
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/question-runs/prepare',
    )
  })
  it('uses explicit answer bodies and preserves original facts without rereading files', async () => {
    const answer = {
      answer: 'Use the stable target.',
      max_output_tokens: 1800,
      call_timeout_seconds: 120,
      minutes: 5,
    }
    let fetch = respond(questionCandidate('answer'))
    await previewQuestionAnswer(
      questionTask,
      questionRecord(),
      answer,
      questionCandidate(),
    )
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/questions/question-one/preview-answer',
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(answer)
    fetch = respond(questionJob('prepared', 'answer'))
    await prepareQuestionRun(
      questionTask,
      'answer-request',
      questionCandidate('answer'),
    )
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/questions/question-one/prepare-answer',
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      ...answer,
      request_id: 'answer-request',
      preview_hash: 'f'.repeat(64),
    })
  })
  it('binds execution to original prepared request/hash and fresh consent', async () => {
    const fetch = respond(questionJob('applied'))
    await applyQuestionRun(questionTask.id, questionJob(), 'execute')
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/question-runs/source-request/execute',
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      candidate_hash: 'e'.repeat(64),
      consent: true,
    })
    const wrong = questionJob('applied')
    wrong.request_id = 'other-request'
    respond(wrong)
    await expect(
      applyQuestionRun(questionTask.id, questionJob(), 'execute'),
    ).rejects.toThrow()
  })
  it('keeps original-ID reads GET-only, including exact question and dismissal receipts', async () => {
    let fetch = respond(questionJob())
    await fetchQuestionJob(questionTask.id, 'source-request')
    expect(fetch.mock.calls[0][1].method).toBeUndefined()
    fetch = respond(questionRecord())
    await fetchWorkerQuestion(questionTask.id, 'question-one')
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/questions/question-one',
    )
    const receipt = {
      schema_version: 1,
      unit: 'worker_question_dismissal',
      request_id: 'dismiss-request',
      task_id: questionTask.id,
      question_id: 'question-one',
      question_hash: 'd'.repeat(64),
      state: 'applied',
      created_at: '2026-11-30T00:01:00Z',
    }
    fetch = respond(receipt)
    await dismissWorkerQuestion(questionRecord(), 'dismiss-request')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      request_id: 'dismiss-request',
      question_hash: 'd'.repeat(64),
      consent: true,
    })
    fetch = respond(receipt)
    await fetchQuestionDismissal(questionTask.id, 'dismiss-request')
    expect(fetch.mock.calls[0][0]).toBe(
      '/api/tasks/task-question/question-dismissals/dismiss-request',
    )
    expect(fetch.mock.calls[0][1].method).toBeUndefined()
    expect(() =>
      parseQuestionDismissal(
        { ...receipt, question_id: 'other-question' },
        questionTask.id,
        'dismiss-request',
        questionRecord(),
      ),
    ).toThrow()
  })
  it('admits a pending question alongside its prepared answer, and unknown answered job without pending question', async () => {
    respond({
      prepared: questionJob('prepared', 'answer'),
      question: questionRecord(),
    })
    expect((await fetchQuestionState(questionTask.id)).prepared?.stage).toBe(
      'answer',
    )
    const job = questionJob('applied', 'answer')
    job.result = null
    job.run = {
      id: job.run_id!,
      status: 'interrupted',
      error: 'outcome_unknown',
      outcome_unknown: true,
    }
    respond({ prepared: job, question: null })
    expect(
      (await fetchQuestionState(questionTask.id)).prepared?.run
        ?.outcome_unknown,
    ).toBe(true)
  })
  it.each([
    { prepared: null },
    { prepared: null, question: null, error: 'server failure' },
    { prepared: questionJob('prepared', 'answer'), question: null },
    { prepared: questionJob('applied'), question: null },
    { prepared: null, question: questionRecord('answered') },
    { error: 'invalid' },
    null,
  ])('rejects success-shaped invalid state %#', async (value) => {
    respond(value)
    await expect(fetchQuestionState(questionTask.id)).rejects.toThrow()
  })
})
