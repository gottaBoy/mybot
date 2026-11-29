import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyPiToolRun,
  fetchPiToolRun,
  fetchPreparedPiToolRun,
  newPiToolConfig,
  parsePiToolCandidate,
  parsePiToolConfig,
  parsePiToolJob,
  preparePiToolRun,
  previewPiToolRun,
  recordedPiToolCandidate,
} from '../src/workbench/pi-tools'
import {
  readTaskWorkspaceLocation,
  taskWorkspaceHref,
} from '../src/workbench/task-workspace-location'
import { readLegacyTaskWorkspace } from '../src/workbench/useTaskWorkspace'
import type { Bootstrap } from '../src/workbench/api'
import { piCandidate, piJob, piRunDetail } from './pi-tools-fixture'

afterEach(() => vi.unstubAllGlobals())
const respond = (value: unknown) => {
  const fetch = vi
    .fn()
    .mockResolvedValue({ ok: true, status: 200, json: async () => value })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
describe('Pi tool strict public contracts', () => {
  it('starts with explicit empty model and file selection and bounded defaults', () => {
    expect(newPiToolConfig()).toEqual({
      model_id: '',
      files: [],
      max_calls: 4,
      max_tool_calls: 8,
      max_tool_result_bytes: 65536,
      max_output_tokens: 1800,
      call_timeout_seconds: 120,
      minutes: 5,
    })
    expect(() => parsePiToolConfig(newPiToolConfig())).toThrow()
    expect(parsePiToolCandidate(piCandidate(), 'task-pi')).toEqual(
      piCandidate(),
    )
  })
  it.each([
    ['max_calls', 1],
    ['max_calls', 9],
    ['max_tool_calls', 0],
    ['max_tool_calls', 17],
    ['max_tool_result_bytes', 255],
    ['max_tool_result_bytes', 65537],
    ['max_output_tokens', 255],
    ['max_output_tokens', 8193],
    ['call_timeout_seconds', 9],
    ['call_timeout_seconds', 181],
    ['minutes', 0],
    ['minutes', 11],
    ['minutes', 1.2],
    ['minutes', '5'],
    ['minutes', true],
    ['files', ['../escape']],
    ['files', ['a', 'a']],
    ['files', ['a//b']],
    ['files', ['a\\b']],
    ['extra', true],
  ])('rejects config %s=%s', (key, value) => {
    expect(() =>
      parsePiToolConfig({ ...piCandidate().config, [key]: value }),
    ).toThrow()
  })
  it.each([
    (value: any) => {
      value.error = 'failure'
    },
    (value: any) => {
      value.task_id = 'other-task'
    },
    (value: any) => {
      value.candidate_hash = 'bad'
    },
    (value: any) => {
      value.snapshot.task.id = 'other-task'
    },
    (value: any) => {
      value.snapshot.project.id = 'other-project'
    },
    (value: any) => {
      value.snapshot.model.id = 'other-model'
    },
    (value: any) => {
      value.snapshot.model.kind = 'chat_completions'
    },
    (value: any) => {
      value.snapshot.model.key_env = 'SECRET'
    },
    (value: any) => {
      value.snapshot.files[0].content = 'private source'
    },
    (value: any) => {
      value.snapshot.files[0].sha256 = null
    },
    (value: any) => {
      value.snapshot.files[0].bytes = 32769
    },
    (value: any) => {
      value.snapshot.files[0].path = 'README.md'
    },
    (value: any) => {
      value.snapshot.task.files = []
    },
    (value: any) => {
      value.snapshot.toolset.tools.push('shell')
    },
    (value: any) => {
      value.snapshot.task_plan_scope = null
    },
    (value: any) => {
      value.snapshot.task_plan_scope = {
        schema_version: 1,
        task_id: 'other',
        scope_hash: 'a'.repeat(64),
      }
    },
  ])('rejects malformed, private or mismatched candidate #%#', (change) => {
    const value = piCandidate()
    change(value)
    expect(() => parsePiToolCandidate(value, 'task-pi')).toThrow()
  })
  it('binds all config fields and full receipt candidate to the reviewed candidate', () => {
    const value = piCandidate()
    expect(() =>
      parsePiToolCandidate(value, 'task-pi', { ...value.config, minutes: 6 }),
    ).toThrow()
    const stale = piJob()
    stale.candidate.snapshot.model.endpoint = 'http://127.0.0.1:9998'
    expect(() =>
      parsePiToolJob(stale, 'task-pi', { candidate: value }),
    ).toThrow()
  })
  it.each([
    (value: any) => {
      value.extra = true
    },
    (value: any) => {
      value.candidate_hash = 'b'.repeat(64)
    },
    (value: any) => {
      value.task_id = 'other-task'
    },
    (value: any) => {
      value.state = 'unknown'
    },
    (value: any) => {
      value.state = 'prepared'
    },
    (value: any) => {
      value.run.id = 'wrong-run'
    },
    (value: any) => {
      value.run.error = {}
    },
    (value: any) => {
      value.run.status = 'invented'
    },
    (value: any) => {
      value.run.outcome_unknown = 'false'
    },
    (value: any) => {
      value.run.prompt = 'private'
    },
    (value: any) => {
      value.run = null
    },
  ])('rejects malformed and mismatched job #%#', (change) => {
    const value = piJob('applied')
    change(value)
    expect(() => parsePiToolJob(value, 'task-pi')).toThrow()
  })
  it('keeps queued authorization and successful execution separate without inventing a report', () => {
    const queued = parsePiToolJob(piJob('applied'), 'task-pi')
    expect(queued.run?.status).toBe('queued')
    expect(queued).not.toHaveProperty('artifact')
    const succeeded = piJob('applied')
    succeeded.run!.status = 'succeeded'
    expect(parsePiToolJob(succeeded, 'task-pi').run?.status).toBe('succeeded')
    succeeded.run!.outcome_unknown = true
    expect(() => parsePiToolJob(succeeded, 'task-pi')).toThrow()
  })
  it('requires present valid Pi metadata only on the Pi mode', () => {
    const context = piRunDetail().run.context
    expect(recordedPiToolCandidate(context, 'task-pi')?.candidate_hash).toBe(
      'a'.repeat(64),
    )
    expect(() =>
      recordedPiToolCandidate({ mode: 'pi-tools-v1' }, 'task-pi'),
    ).toThrow()
    expect(() =>
      recordedPiToolCandidate(
        { mode: 'coding-v1', pi_tools: context.pi_tools },
        'task-pi',
      ),
    ).toThrow()
    expect(recordedPiToolCandidate({}, 'task-pi')).toBeUndefined()
  })
})
describe('Pi tool API request and receipt identity', () => {
  it('previews a finite config and prepares the exact hash with no consent or model call', async () => {
    const candidate = piCandidate()
    const fetch = respond(candidate)
    await previewPiToolRun(candidate.snapshot.task, candidate.config)
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/tasks/task-pi/pi-tools/preview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(candidate.config),
      }),
    )
    respond(piJob())
    const prepareFetch = vi.mocked(globalThis.fetch)
    await preparePiToolRun(
      candidate.snapshot.task,
      'original-pi-request',
      candidate,
    )
    expect(
      JSON.parse((prepareFetch.mock.calls[0][1] as RequestInit).body as string),
    ).toEqual({
      ...candidate.config,
      request_id: 'original-pi-request',
      preview_hash: candidate.candidate_hash,
    })
  })
  it.each(['execute', 'discard'] as const)(
    'binds %s to original candidate and original request',
    async (action) => {
      const fetch = respond(
        piJob(action === 'execute' ? 'applied' : 'discarded'),
      )
      await applyPiToolRun('task-pi', piJob(), action)
      expect(fetch).toHaveBeenCalledWith(
        `/api/tasks/task-pi/pi-tools/original-pi-request/${action}`,
        expect.objectContaining({
          body: JSON.stringify({
            candidate_hash: 'a'.repeat(64),
            consent: true,
          }),
        }),
      )
      expect(fetch).toHaveBeenCalledOnce()
    },
  )
  it('rejects stale request receipts and config changes after preview before any prepare call', async () => {
    const candidate = piCandidate()
    const fetch = respond({ ...piJob(), request_id: 'wrong-request' })
    await expect(
      fetchPiToolRun('task-pi', 'original-pi-request'),
    ).rejects.toThrow()
    expect(fetch).toHaveBeenCalledOnce()
    fetch.mockClear()
    await expect(
      preparePiToolRun(
        { ...candidate.snapshot.task, goal: 'changed' },
        'original-pi-request',
        candidate,
      ),
    ).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('reads the separately hydrated lock; rejects error envelopes and ordinary applied jobs', async () => {
    respond({ prepared: null })
    expect(await fetchPreparedPiToolRun('task-pi')).toBeNull()
    respond({ prepared: piJob() })
    expect((await fetchPreparedPiToolRun('task-pi'))?.request_id).toBe(
      'original-pi-request',
    )
    const unknown = piJob('applied')
    unknown.run!.status = 'interrupted'
    unknown.run!.outcome_unknown = true
    respond({ prepared: unknown })
    expect(
      (await fetchPreparedPiToolRun('task-pi'))?.run?.outcome_unknown,
    ).toBe(true)
    for (const value of [
      { prepared: null, error: 'failed' },
      {},
      { prepared: piJob('applied') },
    ]) {
      respond(value)
      await expect(fetchPreparedPiToolRun('task-pi')).rejects.toThrow()
    }
  })
  it('never sends a mutation for an applied or unknown job', async () => {
    const fetch = respond({})
    await expect(
      applyPiToolRun('task-pi', piJob('applied'), 'discard'),
    ).rejects.toThrow()
    await expect(
      applyPiToolRun('task-pi', piJob('applied'), 'execute'),
    ).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('checks abort after the response and keeps GET reconciliation free of writes', async () => {
    const controller = new AbortController()
    const fetch = respond(piJob())
    controller.abort()
    await expect(
      fetchPiToolRun('task-pi', 'original-pi-request', controller.signal),
    ).rejects.toThrow()
    expect(fetch.mock.calls[0][1].method).toBeUndefined()
  })
})
describe('Pi tool request URL and Task execution projection', () => {
  it('round-trips the original ID alongside the same Task work selection', () => {
    const href = taskWorkspaceHref('task-pi', {
      tab: 'work',
      runId: 'run-pi',
      piToolRequestId: 'original-pi-request',
    })
    expect(href).toContain('taskPiToolRequest=original-pi-request')
    expect(readTaskWorkspaceLocation(href)).toEqual({
      tab: 'work',
      runId: 'run-pi',
      piToolRequestId: 'original-pi-request',
    })
  })
  it.each([
    'pendingRequestId',
    'codingRequestId',
    'planRequestId',
    'suggestionRequestId',
  ])('rejects competing %s write markers', (key) => {
    expect(() =>
      taskWorkspaceHref('task-pi', {
        piToolRequestId: 'original-pi-request',
        [key]: 'competing-request',
      }),
    ).toThrow()
  })
  it.each([
    'taskPiToolRequest=short',
    'taskPiToolRequest=%ZZ',
    'taskPiToolRequest=original-pi-request&taskPiToolRequest=other-request',
    ...[
      'taskSend',
      'codingRequest',
      'taskPlanRequest',
      'taskSuggestionRequest',
    ].map(
      (key) => `taskPiToolRequest=original-pi-request&${key}=competing-request`,
    ),
  ])('fails closed on malformed or competing URL %s', (query) => {
    expect(
      readTaskWorkspaceLocation(`#task/task-pi?${query}`).error,
    ).toBeDefined()
  })
  it('includes execution Pi Runs and excludes suggestion Runs from Task-latest history', () => {
    const detail = piRunDetail()
    const data = {
      projects: [detail.project],
      tasks: [detail.task],
      runs: [
        detail.run,
        {
          ...detail.run,
          id: 'suggestion-run',
          run_kind: 'plan_suggestion',
          created_at: '2026-11-30T00:00:00Z',
        },
      ],
    } as unknown as Bootstrap
    const workspace = readLegacyTaskWorkspace(data, 'task-pi', 1)
    expect(workspace.item.run?.id).toBe('run-pi')
    expect(workspace.item.attempts).toBe(1)
    expect(workspace.history.total).toBe(1)
  })
})
