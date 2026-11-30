import { describe, expect, it } from 'vitest'
import {
  workerDispatchRunFacts,
} from '../src/workbench/WorkerDispatchRunFacts'

const task = {
  id: 'task-workers',
  project_id: 'project-workers',
  title: 'Worker task',
  goal: 'Compare two research paths',
  acceptance: 'Both reports are reviewed',
  files: ['README.md', 'src/main.ts'],
  created_at: '2026-11-30T00:00:00Z',
}
const candidate = {
  schema_version: 1,
  unit: 'worker_dispatch_candidate',
  task_id: task.id,
  config: {
    workers: [
      {
        key: 'researcher',
        title: 'Researcher',
        objective: 'Inspect README',
        model_id: 'model-a',
        files: ['README.md'],
      },
      {
        key: 'reviewer',
        title: 'Reviewer',
        objective: 'Inspect source',
        model_id: 'model-b',
        files: ['src/main.ts'],
      },
    ],
    parallel: 2,
    max_output_tokens: 1800,
    call_timeout_seconds: 120,
    minutes: 5,
  },
  snapshot: {
    task,
    project: {
      id: task.project_id,
      name: 'Workers',
      goal: 'Research',
      notes: '',
    },
    workers: [
      {
        key: 'researcher',
        title: 'Researcher',
        objective: 'Inspect README',
        model: {
          id: 'model-a',
          name: 'Chat A',
          kind: 'chat_completions',
          endpoint: 'http://fixture.local/a',
          model: 'fixture-a',
        },
        files: [{ path: 'README.md', bytes: 8, sha256: 'a'.repeat(64) }],
        input_hash: 'b'.repeat(64),
      },
      {
        key: 'reviewer',
        title: 'Reviewer',
        objective: 'Inspect source',
        model: {
          id: 'model-b',
          name: 'Chat B',
          kind: 'chat_completions',
          endpoint: 'http://fixture.local/b',
          model: 'fixture-b',
        },
        files: [{ path: 'src/main.ts', bytes: 16, sha256: 'c'.repeat(64) }],
        input_hash: 'd'.repeat(64),
      },
    ],
  },
  candidate_hash: 'e'.repeat(64),
}
const attempt = (
  key: string,
  model_id: string,
  input_hash: string,
  agent_id: string,
  call_id: string,
  artifact_id: string,
) => ({
  id: `${key}-attempt`,
  request_id: 'worker-request',
  task_id: task.id,
  run_id: 'run-workers',
  worker_key: key,
  attempt: 1,
  input_hash,
  model_id,
  status: 'succeeded',
  owner_instance_id: 'local-instance',
  agent_id,
  call_id,
  artifact_id,
  error: null,
  outcome_unknown: false,
  created_at: '2026-11-30T00:00:00Z',
  claimed_at: '2026-11-30T00:00:01Z',
  started_at: '2026-11-30T00:00:01Z',
  ended_at: '2026-11-30T00:00:02Z',
})
function detail(overrides: Record<string, unknown> = {}) {
  const workerAttempts = [
    attempt(
      'researcher',
      'model-a',
      'b'.repeat(64),
      'agent-a',
      'call-a',
      'artifact-a',
    ),
    attempt(
      'reviewer',
      'model-b',
      'd'.repeat(64),
      'agent-b',
      'call-b',
      'artifact-b',
    ),
  ]
  return {
    run: {
      id: 'run-workers',
      task_id: task.id,
      status: 'succeeded',
      created_at: '2026-11-30T00:00:00Z',
      config: { max_calls: 2 },
      context: {
        mode: 'bounded-workers-v1',
        worker_dispatch: {
          candidate_hash: candidate.candidate_hash,
          config: candidate.config,
          snapshot: candidate.snapshot,
        },
        models: {
          'model-a': {
            id: 'model-a',
            kind: 'chat_completions',
            endpoint: 'http://fixture.local/a',
            model: 'fixture-a',
            key_env: 'A_KEY',
          },
          'model-b': {
            id: 'model-b',
            kind: 'chat_completions',
            endpoint: 'http://fixture.local/b',
            model: 'fixture-b',
            key_env: 'B_KEY',
          },
        },
        evidence: [],
      },
    },
    task,
    project: {
      id: task.project_id,
      name: 'Workers',
      goal: 'Research',
      directory: '/tmp/workers',
      notes: '',
    },
    agents: [
      {
        id: 'agent-a',
        run_id: 'run-workers',
        role: 'researcher',
        title: 'Researcher',
        objective: 'Inspect README',
        status: 'succeeded',
        model_id: 'model-a',
      },
      {
        id: 'agent-b',
        run_id: 'run-workers',
        role: 'reviewer',
        title: 'Reviewer',
        objective: 'Inspect source',
        status: 'succeeded',
        model_id: 'model-b',
      },
    ],
    calls: [
      {
        id: 'call-a',
        run_id: 'run-workers',
        agent_id: 'agent-a',
        model_id: 'model-a',
        requested_model: 'fixture-a',
        status: 'succeeded',
        attempt: 1,
        duration_ms: 10,
        input_tokens: 1,
        output_tokens: 1,
        error_detail: {},
      },
      {
        id: 'call-b',
        run_id: 'run-workers',
        agent_id: 'agent-b',
        model_id: 'model-b',
        requested_model: 'fixture-b',
        status: 'succeeded',
        attempt: 1,
        duration_ms: 10,
        input_tokens: 1,
        output_tokens: 1,
        error_detail: {},
      },
    ],
    artifacts: [
      {
        id: 'artifact-a',
        run_id: 'run-workers',
        agent_id: 'agent-a',
        title: 'Researcher',
        kind: 'report',
        content: 'report',
        decision: 'pending',
        created_at: '2026-11-30T00:00:02Z',
      },
      {
        id: 'artifact-b',
        run_id: 'run-workers',
        agent_id: 'agent-b',
        title: 'Reviewer',
        kind: 'report',
        content: 'report',
        decision: 'pending',
        created_at: '2026-11-30T00:00:02Z',
      },
    ],
    events: [],
    retry_runs: [],
    execution: {
      schema_version: 2,
      harness: { id: 'bounded-workers-v1', version: 1 },
      actions: {
        pause: 'unsupported',
        cancel: 'local_request',
        resume: 'unsupported',
        close: 'unsupported',
      },
      tool_scope: 'none',
      models: [],
    },
    worker_dispatch: {
      schema_version: 1,
      unit: 'worker_dispatch_run',
      request_id: 'worker-request',
      task_id: task.id,
      run_id: 'run-workers',
      candidate_hash: candidate.candidate_hash,
      outcome_unknown: false,
      workers: workerAttempts,
    },
    harness: { stages: [], parallel_limit: 2 },
    ...overrides,
  } as any
}

describe('bounded worker dispatch Run identity', () => {
  it('accepts matching Agent, Call and report identities', () => {
    expect(workerDispatchRunFacts(detail()).dispatch.workers).toHaveLength(2)
  })

  it.each([
    (value: any) => {
      value.calls[0].agent_id = 'agent-b'
    },
    (value: any) => {
      value.calls[1].model_id = 'model-a'
    },
    (value: any) => {
      value.artifacts[0].agent_id = 'agent-b'
    },
    (value: any) => {
      value.artifacts[1].kind = 'diff'
    },
  ])('rejects swapped or malformed worker evidence #%#', (change) => {
    const value = detail()
    change(value)
    expect(() => workerDispatchRunFacts(value)).toThrow()
  })
})
