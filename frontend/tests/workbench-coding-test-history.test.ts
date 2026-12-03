import { describe, expect, it } from 'vitest'
import { codingTestHistory } from '../src/workbench/coding-test-history'
import type { CodingCandidate } from '../src/workbench/coding'
import { testHistoryDetail } from './coding-test-history-fixture'
import { executionDetail } from './execution-fixture'

describe('actual coding test attempts', () => {
  it('projects real baseline and repairs without summing repeated tests or mutating the read', () => {
    const detail = testHistoryDetail(),
      before = structuredClone(detail)
    const history = codingTestHistory(detail)!
    expect(history.baseline).toBe('original')
    expect(history.rows.map((row) => row.state)).toEqual([
      'failed',
      'failed',
      'passed',
    ])
    expect(history.rows.map((row) => row.result?.receipt?.tests_run)).toEqual([
      2, 2, 2,
    ])
    expect(history.rows.map((row) => row.artifactId)).toEqual([
      'test-artifact-0',
      'test-artifact-1',
      'test-artifact-2',
    ])
    expect(detail).toEqual(before)
  })
  it('orders only the bounded actual attempts, independently of response row order', () => {
    const detail = testHistoryDetail()
    detail.agents.reverse()
    detail.artifacts.reverse()
    expect(codingTestHistory(detail)!.rows.map((row) => row.round)).toEqual([
      0, 1, 2,
    ])
  })
  it('does not manufacture future rows or a zero-test metric before execution', () => {
    const detail = testHistoryDetail()
    detail.run.status = 'queued'
    detail.agents = []
    detail.artifacts = []
    expect(codingTestHistory(detail)!.rows).toEqual([])
  })
  it.each([
    'pending',
    'running',
    'failed',
    'succeeded',
    'canceled',
    'interrupted',
  ])(
    'preserves the actual %s validator without inventing an artifact',
    (status) => {
      const detail = testHistoryDetail()
      detail.run.status = 'running'
      detail.artifacts = []
      detail.agents = [{ ...detail.agents[0], status }]
      const row = codingTestHistory(detail)!.rows[0]
      expect(row.state).toBe(
        status === 'pending'
          ? 'pending'
          : status === 'running'
            ? 'running'
            : status === 'canceled'
              ? 'canceled'
              : status === 'interrupted'
                ? 'interrupted'
                : 'awaiting_evidence',
      )
      expect(row.result).toBeUndefined()
      expect(row.artifactId).toBeUndefined()
    },
  )
  it.each(['pending', 'running', 'failed', 'succeeded'])(
    'terminal missing evidence for %s is unavailable rather than running or passing',
    (status) => {
      const detail = testHistoryDetail()
      detail.agents = [{ ...detail.agents[0], status }]
      detail.artifacts = []
      expect(codingTestHistory(detail)!.rows[0].state).toBe('unavailable')
    },
  )
  it.each([
    ['timeout', { timed_out: true }, 'timed_out'],
    ['output limit', { truncated: true }, 'output_limit'],
    ['missing receipt', { receipt: null, tests_run: 0 }, 'unverified'],
    [
      'zero tests',
      {
        tests_run: 0,
        receipt: {
          tests_run: 0,
          failures: 0,
          errors: 0,
          skipped: 0,
          success: false,
        },
      },
      'unverified',
    ],
    [
      'all skipped',
      {
        receipt: {
          tests_run: 2,
          failures: 0,
          errors: 0,
          skipped: 2,
          success: false,
        },
      },
      'unverified',
    ],
  ])('distinguishes %s from a passing receipt', (_name, patch, state) => {
    const detail = testHistoryDetail()
    detail.agents = [detail.agents[0]]
    detail.artifacts = [detail.artifacts[0]]
    const value = JSON.parse(detail.artifacts[0].content)
    detail.artifacts[0].content = JSON.stringify({ ...value, ...patch })
    expect(codingTestHistory(detail)!.rows[0].state).toBe(state)
  })
  it.each([
    [
      'foreign Run',
      (d: any) => {
        d.artifacts[0].run_id = 'other-run'
      },
    ],
    [
      'foreign Agent',
      (d: any) => {
        d.artifacts[0].agent_id = 'other-agent'
      },
    ],
    [
      'validator Run',
      (d: any) => {
        d.agents[0].run_id = 'other-run'
      },
    ],
    [
      'missing key',
      (d: any) => {
        delete d.agents[0].step_key
      },
    ],
    [
      'wrong role',
      (d: any) => {
        d.agents[0].role = 'implementer'
      },
    ],
    [
      'wrong system profile',
      (d: any) => {
        d.agents[0].model_id = 'model-a'
      },
    ],
    [
      'reused source',
      (d: any) => {
        d.agents[0].source_agent_id = 'old-agent'
      },
    ],
    [
      'duplicate validator',
      (d: any) => {
        d.agents.push(d.agents[0])
      },
    ],
    [
      'duplicate round',
      (d: any) => {
        d.artifacts.push({ ...d.artifacts[0], id: 'duplicate' })
      },
    ],
    [
      'duplicate artifact',
      (d: any) => {
        d.artifacts[1].id = d.artifacts[0].id
      },
    ],
    [
      'round gap',
      (d: any) => {
        d.agents.shift()
        d.artifacts.shift()
      },
    ],
    [
      'wrong Agent status',
      (d: any) => {
        d.agents[2].status = 'failed'
      },
    ],
    [
      'foreign Task',
      (d: any) => {
        d.run.task_id = 'other-task'
      },
    ],
  ])(
    'rejects %s instead of an empty or success-shaped history',
    (_name, change) => {
      const detail = testHistoryDetail()
      change(detail)
      expect(() => codingTestHistory(detail)).toThrow()
    },
  )
  it.each([
    { round: 3 },
    { profile: 'python-pytest' },
    { test_files: ['other.py'] },
    { passed: true },
    { duration_ms: null },
    { command: ['arbitrary', 'command'] },
    {
      command: [
        '/runtime/python',
        '-I',
        '-B',
        'runner.py',
        'copy',
        '["other.py"]',
      ],
    },
    {
      command: ['/runtime/python', '-I', '-B', 'runner.py', 'copy', 'not-json'],
    },
  ])('rejects result substitution %j', (patch) => {
    const detail = testHistoryDetail()
    detail.artifacts[0].content = JSON.stringify({
      ...JSON.parse(detail.artifacts[0].content),
      ...patch,
    })
    expect(() => codingTestHistory(detail)).toThrow()
  })
  it('keeps continuation and reconciliation baseline identities distinct', () => {
    const detail = testHistoryDetail()
    const candidate = detail.run.context.coding as CodingCandidate
    const source = executionDetail('coding').run.context
      .coding as CodingCandidate
    candidate.config.continuation = { ...source.config.continuation! }
    delete candidate.config.continuation.reconciliation
    candidate.snapshot.origin_files = source.snapshot.origin_files
    candidate.snapshot.continuation = source.snapshot.continuation
    expect(codingTestHistory(detail)!.baseline).toBe('checkpoint')
    expect(codingTestHistory(executionDetail('coding'))!.baseline).toBe(
      'reconciled',
    )
  })
  it.each(['python-pytest', 'node-test'] as const)(
    'binds %s fixed argv by fields rather than JSON key order',
    (profile) => {
      const detail = testHistoryDetail()
      const candidate = detail.run.context.coding as CodingCandidate
      candidate.config.profile = profile
      candidate.snapshot.profile = profile
      const tests =
        profile === 'node-test' ? ['test_code.mjs'] : ['test_code.py']
      candidate.config.tests = tests
      if (profile === 'node-test') candidate.snapshot.files[1].path = tests[0]
      detail.agents.forEach((agent) => {
        agent.model_id = `system:${profile}`
      })
      detail.artifacts.forEach((artifact) => {
        const value = JSON.parse(artifact.content)
        value.profile = profile
        value.test_files = tests
        value.command = [
          '/runtime/python',
          '-I',
          '-B',
          'runner',
          'copy',
          ...(profile === 'node-test' ? ['node', 'runtime'] : []),
          JSON.stringify({ test_files: tests, profile }),
        ]
        artifact.content = JSON.stringify(value)
      })
      expect(codingTestHistory(detail)!.rows).toHaveLength(3)
    },
  )
  it('leaves noncoding Runs without this projection', () => {
    expect(codingTestHistory(executionDetail('research'))).toBeUndefined()
  })
})
