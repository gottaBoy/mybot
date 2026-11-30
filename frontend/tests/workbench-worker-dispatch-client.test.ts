import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  newWorkerDispatchConfig,
  parseWorkerDispatchCandidate,
  parseWorkerDispatchConfig,
  parseWorkerDispatchJob,
  parseWorkerDispatchRunProjection,
  prepareWorkerDispatch,
  previewWorkerDispatch,
  type WorkerDispatchCandidate,
} from '../src/workbench/worker-dispatch'
import {
  readTaskWorkspaceLocation,
  taskWorkspaceHref,
} from '../src/workbench/task-workspace-location'
import type { Task } from '../src/workbench/api'

afterEach(() => vi.unstubAllGlobals())

const task: Task = {
  id: 'task-workers',
  project_id: 'project-workers',
  title: 'Worker task',
  goal: 'Compare two research paths',
  acceptance: 'Both reports are reviewed',
  files: ['README.md', 'src/main.ts'],
  created_at: '2026-11-30T00:00:00Z',
}
const candidate = (): WorkerDispatchCandidate => {
  const config = newWorkerDispatchConfig()
  config.workers = [
    {
      key: 'researcher',
      title: 'Repository researcher',
      objective: 'Inspect the selected files',
      model_id: 'model-a',
      files: ['README.md'],
    },
    {
      key: 'reviewer',
      title: 'Evidence reviewer',
      objective: 'Check the acceptance evidence',
      model_id: 'model-b',
      files: ['src/main.ts'],
    },
  ]
  return {
    schema_version: 1,
    unit: 'worker_dispatch_candidate',
    task_id: task.id,
    config,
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
          key: config.workers[0].key,
          title: config.workers[0].title,
          objective: config.workers[0].objective,
          model: {
            id: 'model-a',
            name: 'Chat A',
            kind: 'chat_completions',
            endpoint: 'http://fixture.local/a',
            model: 'fixture-a',
          },
          files: [
            { path: 'README.md', bytes: 8, sha256: 'a'.repeat(64) },
          ],
          input_hash: 'b'.repeat(64),
        },
        {
          key: config.workers[1].key,
          title: config.workers[1].title,
          objective: config.workers[1].objective,
          model: {
            id: 'model-b',
            name: 'Codex B',
            kind: 'codex_cli',
            endpoint: 'http://fixture.local/b',
            model: 'fixture-b',
          },
          files: [
            { path: 'src/main.ts', bytes: 16, sha256: 'c'.repeat(64) },
          ],
          input_hash: 'd'.repeat(64),
        },
      ],
    },
    candidate_hash: 'e'.repeat(64),
  }
}

describe('bounded worker dispatch strict public contracts', () => {
  it('keeps the exact two-worker defaults and rejects incomplete workers', () => {
    expect(newWorkerDispatchConfig()).toEqual({
      workers: [
        { key: 'researcher', title: '', objective: '', model_id: '', files: [] },
        { key: 'reviewer', title: '', objective: '', model_id: '', files: [] },
      ],
      parallel: 2,
      max_output_tokens: 1800,
      call_timeout_seconds: 120,
      minutes: 5,
    })
    expect(() => parseWorkerDispatchConfig(newWorkerDispatchConfig())).toThrow()
    expect(parseWorkerDispatchCandidate(candidate(), task.id)).toEqual(candidate())
  })

  it.each([
    (value: any) => (value.snapshot.workers[0].model.key_env = 'SECRET'),
    (value: any) => (value.snapshot.workers[0].files[0].content = 'private'),
    (value: any) => (value.snapshot.workers[0].files[0].path = '../escape'),
    (value: any) => (value.snapshot.workers[0].input_hash = 'bad'),
    (value: any) => (value.snapshot.workers[0].model_id = 'model-a'),
    (value: any) => (value.snapshot.workers[0].key = 'duplicate'),
    (value: any) => (value.config.workers[1].model_id = 'missing'),
    (value: any) => (value.snapshot.project.directory = '/private'),
  ])('rejects malformed or private candidate #%#', (change) => {
    const value = candidate()
    change(value)
    expect(() => parseWorkerDispatchCandidate(value, task.id)).toThrow()
  })

  it('uses the owner dispatch endpoint and preserves a strict candidate', async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => candidate(),
    })
    vi.stubGlobal('fetch', fetch)
    await previewWorkerDispatch(task, candidate().config)
    expect(fetch).toHaveBeenCalledWith(
      '/api/tasks/task-workers/worker-dispatches/preview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(candidate().config),
      }),
    )
  })

  it('uses the ADR prepare shape without an execution consent or nested config', async () => {
    const value = candidate()
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        schema_version: 1,
        unit: 'worker_dispatch_job',
        request_id: 'worker-request',
        task_id: task.id,
        candidate_hash: value.candidate_hash,
        state: 'prepared',
        run_id: null,
        candidate: value,
        created_at: '2026-11-30T00:00:00Z',
        run: null,
        workers: [],
      }),
    })
    vi.stubGlobal('fetch', fetch)
    await prepareWorkerDispatch(task, 'worker-request', value)
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      ...value.config,
      request_id: 'worker-request',
      preview_hash: value.candidate_hash,
    })
  })

  it('keeps the worker request marker exclusive and reloadable', () => {
    const href = taskWorkspaceHref(task.id, {
      tab: 'work',
      workerDispatchRequestId: 'worker-request',
    })
    expect(readTaskWorkspaceLocation(`http://localhost/${href}`)).toEqual({
      tab: 'work',
      workerDispatchRequestId: 'worker-request',
    })
    expect(() =>
      taskWorkspaceHref(task.id, {
        workerDispatchRequestId: 'worker-request',
        piToolRequestId: 'other-request',
      }),
    ).toThrow()
  })

  it('requires prepared jobs to have no attempts before execution', () => {
    const value = {
      schema_version: 1,
      unit: 'worker_dispatch_job',
      request_id: 'worker-request',
      task_id: task.id,
      candidate_hash: candidate().candidate_hash,
      state: 'prepared',
      run_id: null,
      candidate: candidate(),
      created_at: '2026-11-30T00:00:00Z',
      run: null,
      workers: [],
    }
    expect(parseWorkerDispatchJob(value, task.id).workers).toEqual([])
    expect(() =>
      parseWorkerDispatchJob({ ...value, workers: [value] }, task.id),
    ).toThrow()
  })

  it('requires the Run projection unit and rejects cross-worker model/input identities', () => {
    const attempt = (key: string, model_id: string, input_hash: string) => ({
      id: `${key}-attempt`,
      request_id: 'worker-request',
      task_id: task.id,
      run_id: 'run-workers',
      worker_key: key,
      attempt: 1,
      input_hash,
      model_id,
      status: 'queued',
      owner_instance_id: null,
      agent_id: null,
      call_id: null,
      artifact_id: null,
      error: null,
      outcome_unknown: false,
      created_at: '2026-11-30T00:00:00Z',
      claimed_at: null,
      started_at: null,
      ended_at: null,
    })
    const projection = {
      schema_version: 1,
      unit: 'worker_dispatch_run',
      request_id: 'worker-request',
      task_id: task.id,
      run_id: 'run-workers',
      candidate_hash: candidate().candidate_hash,
      outcome_unknown: false,
      workers: [
        attempt('researcher', 'model-a', 'b'.repeat(64)),
        attempt('reviewer', 'model-b', 'd'.repeat(64)),
      ],
    }
    expect(
      parseWorkerDispatchRunProjection(
        projection,
        task.id,
        'run-workers',
        candidate(),
      ),
    ).toEqual(projection)
    expect(() =>
      parseWorkerDispatchRunProjection(
        { ...projection, unit: 'worker_dispatch_job' },
        task.id,
        'run-workers',
        candidate(),
      ),
    ).toThrow()
    expect(() =>
      parseWorkerDispatchRunProjection(
        {
          ...projection,
          workers: [
            attempt('researcher', 'model-b', 'd'.repeat(64)),
            attempt('reviewer', 'model-a', 'b'.repeat(64)),
          ],
        },
        task.id,
        'run-workers',
        candidate(),
      ),
    ).toThrow()
  })
})
