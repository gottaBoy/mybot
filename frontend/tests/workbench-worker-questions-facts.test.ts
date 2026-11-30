import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  QuestionRunFacts,
  questionRunFacts,
  recordedQuestionCandidate,
} from '../src/workbench/QuestionRunFacts'
import { fetchWorkerQuestionFacts } from '../src/workbench/worker-question-source'
import {
  recordedRunExecution,
  runControlAllowed,
} from '../src/workbench/run-execution'
import {
  questionDetail,
  questionJob,
  questionRecord,
  questionTask,
} from './question-test-data'
import { executionDetail, projection } from './execution-fixture'

afterEach(() => vi.unstubAllGlobals())

describe('question Run facts and schema3 controls', () => {
  it.each(['initial', 'answer'] as const)(
    'admits exact %s facts and frozen text model binding',
    (stage) => {
      const detail = questionDetail(stage)
      expect(detail.run).toHaveProperty(
        'source_run_id',
        stage === 'initial' ? null : 'run-source',
      )
      expect(recordedRunExecution(detail, true)?.schema_version).toBe(3)
      expect(questionRunFacts(detail)?.projection.stage).toBe(stage)
      for (const control of ['pause', 'resume', 'history', 'retry'] as const)
        expect(runControlAllowed(detail, control, true)).toBe(false)
    },
  )
  it.each([
    {
      name: 'missing',
      change: (run: any) => {
        delete run.source_run_id
      },
    },
    {
      name: 'undefined',
      change: (run: any) => {
        run.source_run_id = undefined
      },
    },
    {
      name: 'null',
      change: (run: any) => {
        run.source_run_id = null
      },
    },
    {
      name: 'another source',
      change: (run: any) => {
        run.source_run_id = 'run-other-source'
      },
    },
  ])('rejects $name answer lineage before controls', ({ change }) => {
    const detail = questionDetail('answer')
    change(detail.run)
    expect(() => questionRunFacts(detail)).toThrow()
    expect(() => recordedRunExecution(detail, true)).toThrow()
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
  })
  it.each([
    {
      name: 'missing',
      change: (run: any) => {
        delete run.source_run_id
      },
    },
    {
      name: 'undefined',
      change: (run: any) => {
        run.source_run_id = undefined
      },
    },
    {
      name: 'inherited source',
      change: (run: any) => {
        run.source_run_id = 'run-other-source'
      },
    },
  ])(
    'rejects $name initial lineage instead of inferring null',
    ({ change }) => {
      const detail = questionDetail()
      change(detail.run)
      expect(() => questionRunFacts(detail)).toThrow()
      expect(() => recordedRunExecution(detail, true)).toThrow()
      expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
    },
  )
  it.each([
    (detail: any) => {
      detail.question_run.question.source_run_id = 'run-other-source'
    },
    (detail: any) => {
      detail.run.context.question_run.snapshot.reply.source_run_id =
        'run-other-source'
    },
    (detail: any) => {
      detail.question_run.question.model_id = 'other-source-model'
    },
    (detail: any) => {
      detail.run.context.models['model-question'].model = 'other-source-model'
    },
  ])('rejects swapped answer source or frozen model %#', (change) => {
    const detail = questionDetail('answer')
    change(detail)
    expect(() => recordedRunExecution(detail, true)).toThrow()
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
  })
  it('preserves absent and nullable lineage admission for older execution modes', () => {
    for (const mode of ['research', 'coding', 'suggestion', 'pi'] as const) {
      for (const source of [undefined, null, 'run-legacy-source']) {
        const detail = executionDetail(mode)
        if (source === undefined) delete detail.run.source_run_id
        else detail.run.source_run_id = source
        expect(recordedRunExecution(detail, true)).toEqual(projection(mode))
      }
    }
  })
  it('admits an initial direct report without inventing a question or bypassing review', () => {
    const detail = questionDetail()
    const artifact = questionDetail('answer').artifacts[0]
    detail.artifacts = [
      {
        ...artifact,
        id: 'artifact-direct',
        run_id: detail.run.id,
        agent_id: detail.agents[0].id,
      },
    ]
    Object.assign(detail.question_run as object, {
      result: { type: 'report', artifact_id: 'artifact-direct' },
      question: null,
    })
    const facts = questionRunFacts(detail)!
    expect(facts.projection.question).toBeNull()
    expect(detail.artifacts[0].decision).toBe('pending')
    const html = renderToStaticMarkup(
      createElement(QuestionRunFacts, {
        detail,
        t: (_zh: string, en: string) => en,
        onCall: () => {},
        onArtifact: () => {},
      }),
    )
    expect(html).toContain('Open report')
    expect(html).not.toContain('Needs answer')
    expect(recordedRunExecution(detail, true)?.harness.id).toBe(
      'question-worker-v1',
    )
  })
  it.each([
    (x: any) => {
      x.execution.schema_version = 2
    },
    (x: any) => {
      delete x.execution
    },
    (x: any) => {
      x.execution.actions.pause = 'boundary'
    },
    (x: any) => {
      x.execution.models[0].invocation = 'native_tools'
    },
    (x: any) => {
      x.run.config.max_calls = 2
    },
    (x: any) => {
      x.run.config.parallel = 2
    },
    (x: any) => {
      x.run.config.reviewer_model = 'other-model'
    },
    (x: any) => {
      x.run.context.question_run.extra = true
    },
    (x: any) => {
      x.run.context.hash = '0'.repeat(64)
    },
    (x: any) => {
      x.run.context.task_plan_scope = {
        schema_version: 1,
        task_id: 'task-question',
        scope_hash: '0'.repeat(64),
      }
    },
    (x: any) => {
      x.run.context.question_run.snapshot.model.endpoint =
        'http://swapped.local'
    },
    (x: any) => {
      x.run.context.question_run.snapshot.model.name = 'Swapped model name'
    },
    (x: any) => {
      x.question_run.unit = 'question_run_job'
    },
    (x: any) => {
      x.question_run.run_id = 'other-run'
    },
    (x: any) => {
      x.question_run.input_hash = '0'.repeat(64)
    },
    (x: any) => {
      x.question_run.question.source_call_id = 'other-call'
    },
    (x: any) => {
      x.question_run.question.model_id = 'other-model'
    },
    (x: any) => {
      x.calls[0].agent_id = 'other-agent'
    },
    (x: any) => {
      x.calls[0].model_id = 'other-model'
    },
    (x: any) => {
      x.calls[0].requested_model = 'other-native-model'
    },
    (x: any) => {
      x.calls[0].status = 'failed'
    },
    (x: any) => {
      x.calls[0].attempt = 2
    },
    (x: any) => {
      x.agents[0].objective = 'Changed objective'
    },
    (x: any) => {
      x.artifacts = [{ id: 'fake-report', kind: 'report' }]
    },
  ])('rejects malformed/cross-ID source facts before controls %#', (change) => {
    const detail = questionDetail()
    change(detail)
    expect(() => recordedRunExecution(detail, true)).toThrow()
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
  })
  it.each([
    (x: any) => {
      x.question_run.question.answer_request_id = 'wrong-request'
    },
    (x: any) => {
      x.question_run.question.answer_run_id = 'wrong-run'
    },
    (x: any) => {
      x.run.context.question_run.snapshot.reply.reason = 'Changed reason'
    },
    (x: any) => {
      x.artifacts[0].id = 'wrong-artifact'
    },
    (x: any) => {
      x.artifacts[0].run_id = 'run-source'
    },
    (x: any) => {
      x.artifacts[0].kind = 'question'
    },
    (x: any) => {
      x.artifacts[0].content = '\ud800'
    },
    (x: any) => {
      x.artifacts[0].content = ' '
    },
  ])('rejects malformed answer report/source references %#', (change) => {
    const detail = questionDetail('answer')
    change(detail)
    expect(() => questionRunFacts(detail)).toThrow()
  })
  it('keeps evolved ledger separate from the immutable initial result and never creates a report', () => {
    const detail = questionDetail()
    ;(detail.question_run as any).question = questionRecord('answered')
    const facts = questionRunFacts(detail)!
    expect(facts.projection.result).toEqual({
      type: 'question',
      question_id: 'question-one',
    })
    expect(detail.artifacts).toHaveLength(0)
    const html = renderToStaticMarkup(
      createElement(QuestionRunFacts, {
        detail,
        t: (_zh: string, en: string) => en,
        onCall: () => {},
        onArtifact: () => {},
      }),
    )
    expect(html).toContain('Answer continuation authorized')
    expect(html).toContain('#run/run-answer')
    expect(html).not.toContain('Open report')
    expect(html).not.toContain('Planning')
  })
  it('blocks sticky unknown control and permits only legal queued cancel', () => {
    const detail = questionDetail()
    Object.assign(detail.run, { status: 'queued' })
    detail.agents = []
    detail.calls = []
    Object.assign(detail.question_run as any, {
      agent_id: null,
      call_id: null,
      result: null,
      question: null,
    })
    expect(runControlAllowed(detail, 'cancel', true)).toBe(true)
    ;(detail.question_run as any).outcome_unknown = true
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
  })
  it('can display a recorded result while Run settlement completes, without offering another control', () => {
    const detail = questionDetail()
    detail.run.status = 'running'
    expect(recordedRunExecution(detail, true)?.schema_version).toBe(3)
    expect(questionRunFacts(detail)?.projection.result?.type).toBe('question')
    expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
  })
  it('does not infer questions in older modes or alter absent legacy data', () => {
    expect(recordedQuestionCandidate({}, 'task-legacy')).toBeUndefined()
    expect(() =>
      recordedQuestionCandidate({ question_run: null }, 'task-legacy'),
    ).toThrow()
    const detail = questionDetail()
    detail.run.context.mode = 'bounded-workers-v1'
    expect(() => recordedRunExecution(detail, true)).toThrow()
  })
  it('independently reads exact question, original job and actual Run before admitting answer/dismiss controls', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => questionRecord(),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => questionJob('applied'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => questionDetail(),
      })
    vi.stubGlobal('fetch', fetch)
    const facts = await fetchWorkerQuestionFacts(
      questionTask.id,
      'question-one',
    )
    expect(facts.question.id).toBe('question-one')
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      '/api/tasks/task-question/questions/question-one',
      '/api/tasks/task-question/question-runs/source-request',
      '/api/runs/run-source',
    ])
    expect(fetch.mock.calls.every((call) => call[1].method === undefined)).toBe(
      true,
    )
  })
  it('rejects independently read source ledger changes and schema mismatch before any action', async () => {
    const changed = questionDetail()
    ;(changed.execution as any).schema_version = 2
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => questionRecord(),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => questionJob('applied'),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => changed,
      })
    vi.stubGlobal('fetch', fetch)
    await expect(
      fetchWorkerQuestionFacts(questionTask.id, 'question-one'),
    ).rejects.toThrow()
    expect(fetch.mock.calls.every((call) => call[1].method === undefined)).toBe(
      true,
    )
  })
})
