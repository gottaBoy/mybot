import { describe, expect, it } from 'vitest'
import {
  recordedExecutionMode,
  recordedRunExecution,
  runControlAllowed,
} from '../src/workbench/run-execution'
import {
  executionDetail,
  projection,
  type FixtureMode,
} from './execution-fixture'

describe('frozen Run execution contract admission', () => {
  const sharedWorkerModel = () => {
    const detail: any = executionDetail('coding')
    const model = detail.run.context.models['model-a']
    detail.run.context.mode = 'bounded-workers-v1'
    delete detail.run.context.coding
    detail.run.context.worker_dispatch = {
      config: { workers: [{ key: 'a', model_id: model.id }, { key: 'b', model_id: model.id }] },
      snapshot: { workers: [{ key: 'a', model: { ...model } }, { key: 'b', model: { ...model } }] },
    }
    detail.execution.schema_version = 2
    detail.execution.harness.id = 'bounded-workers-v1'
    detail.execution.tool_scope = 'none'
    return detail
  }
  it('admits two explicitly configured workers sharing the same frozen model identity', () => {
    const detail = sharedWorkerModel()
    expect(recordedRunExecution(detail, true)).toEqual(detail.execution)
  })
  it.each(['missing', 'changed', 'extra'])('rejects %s shared-model worker snapshot bindings', (change) => {
    const detail = sharedWorkerModel()
    const workers = detail.run.context.worker_dispatch.snapshot.workers
    if (change === 'missing') workers.pop()
    else if (change === 'extra') workers.push(workers[0])
    else workers[1].model.endpoint = 'http://different.invalid'
    expect(() => recordedRunExecution(detail, true)).toThrow()
  })
  it.each(['research', 'coding', 'suggestion', 'pi'] as FixtureMode[])(
    'admits exact %s identity and scope',
    (mode) => {
      expect(recordedRunExecution(executionDetail(mode), true)).toEqual(
        projection(mode),
      )
    },
  )
  it('retains legacy absence only when the capability is not advertised', () => {
    const detail = executionDetail()
    delete detail.execution
    expect(recordedRunExecution(detail)).toBeUndefined()
    expect(() => recordedRunExecution(detail, true)).toThrow(
      'run_execution_required',
    )
    expect(runControlAllowed(detail, 'pause')).toBe(true)
    expect(runControlAllowed(detail, 'pause', true)).toBe(false)
    expect(recordedExecutionMode({})).toBe('local-superagent')
  })
  it.each([
    null,
    undefined,
    '',
    'research',
    'local-superagent',
    'future-mode',
    [],
    {},
    1,
  ])(
    'rejects present unknown/malformed mode %j even on legacy servers',
    (mode) => {
      const detail = executionDetail()
      ;(detail.run.context as any).mode = mode
      expect(() => recordedRunExecution(detail)).toThrow()
      delete detail.execution
      expect(runControlAllowed(detail, 'cancel')).toBe(false)
    },
  )
  it.each([
    null,
    undefined,
    {},
    [],
    true,
    { ...projection(), schema_version: true },
    { ...projection(), schema_version: 2 },
    { ...projection(), extra: true },
    { ...projection(), harness: { id: 'local-superagent', version: 2 } },
    { ...projection(), harness: { id: 'future-harness', version: 1 } },
    { ...projection(), harness: { ...projection().harness, extra: true } },
    {
      ...projection(),
      actions: { ...projection().actions, close: 'supported' },
    },
    { ...projection(), actions: { ...projection().actions, pause: true } },
    {
      ...projection(),
      actions: { ...projection().actions, cancel: 'upstream' },
    },
    {
      ...projection(),
      actions: { ...projection().actions, resume: 'automatic' },
    },
    {
      ...projection(),
      actions: { ...projection().actions, extra: 'supported' },
    },
    { ...projection(), tool_scope: 'shell' },
    { ...projection(), models: null },
    { ...projection(), models: [] },
    { ...projection(), models: [{ ...projection().models[0], extra: true }] },
    {
      ...projection(),
      models: [{ ...projection().models[0], invocation: 'native_tools' }],
    },
    {
      ...projection(),
      models: [{ ...projection().models[0], provider: 'future' }],
    },
  ])(
    'rejects present malformed projection %# without falling back to legacy',
    (execution) => {
      const detail = { ...executionDetail(), execution }
      expect(() => recordedRunExecution(detail)).toThrow()
      for (const action of [
        'pause',
        'cancel',
        'resume',
        'retry',
        'history',
      ] as const)
        expect(runControlAllowed(detail, action)).toBe(false)
    },
  )
  it.each([null, '', 'unknown', false, undefined])(
    'rejects present unknown provider kind %j',
    (kind) => {
      const detail = executionDetail()
      ;(detail.run.context.models!['model-a'] as any).kind = kind
      expect(() => recordedRunExecution(detail)).toThrow()
    },
  )
  it.each(['chat_completions', 'codex_cli', 'pi_sdk'] as const)(
    'admits frozen %s text routing',
    (kind) => {
      const detail = executionDetail()
      ;(detail.run.context.models!['model-a'] as any).kind = kind
      ;(detail.execution as any).models[0].provider = kind
      expect(recordedRunExecution(detail)?.models[0].provider).toBe(kind)
    },
  )
  it('defaults only absent legacy provider kind to Chat', () => {
    const detail = executionDetail()
    delete (detail.run.context.models!['model-a'] as any).kind
    expect(recordedRunExecution(detail)?.models[0].provider).toBe(
      'chat_completions',
    )
  })
  it('uses exact configured references, with unique Unicode sorted model IDs, never Agent labels', () => {
    const detail = executionDetail()
    const ids = ['a', '\ue000', '\u{10000}']
    detail.run.config = {
      max_calls: 4,
      coordinator_model: ids[2],
      researcher_model: ids[0],
      reviewer_model: ids[1],
    }
    detail.run.context.models = Object.fromEntries(
      ids.map((id) => [
        id,
        {
          id,
          kind: 'pi_sdk',
          endpoint: 'http://127.0.0.1:9999',
          model: 'fixture',
          key_env: 'EXECUTION_FIXTURE_KEY',
        },
      ]),
    )
    ;(detail.execution as any).models = ids.map((id) => ({
      model_id: id,
      provider: 'pi_sdk',
      invocation: 'text',
    }))
    expect(
      recordedRunExecution(detail)?.models.map((model) => model.model_id),
    ).toEqual(ids)
    ;(detail.execution as any).models.reverse()
    expect(() => recordedRunExecution(detail)).toThrow()
  })
  it.each([
    (detail: any) => {
      detail.run.config.reviewer_model = 'missing-model'
    },
    (detail: any) => {
      detail.run.context.models['model-a'].id = 'other-model'
    },
    (detail: any) => {
      detail.run.context.models['model-a'].endpoint = null
    },
    (detail: any) => {
      delete detail.run.context.models['model-a'].key_env
    },
    (detail: any) => {
      detail.run.context.models['model-a'].model = []
    },
    (detail: any) => {
      detail.execution.models[0].model_id = '\ud800'
    },
    (detail: any) => {
      delete detail.run.context.models
    },
    (detail: any) => {
      detail.execution.models.push({ ...detail.execution.models[0] })
    },
    (detail: any) => {
      detail.execution.models[0].model_id = 'other-model'
    },
    (detail: any) => {
      detail.run.task_id = 'other-task'
    },
    (detail: any) => {
      detail.task.project_id = 'other-project'
    },
  ])('rejects frozen binding or identity substitution %#', (change) => {
    const detail = executionDetail()
    change(detail)
    expect(() => recordedRunExecution(detail)).toThrow()
  })
  it.each(['coding', 'suggestion', 'pi'] as FixtureMode[])(
    'binds %s to its exact frozen candidate config and mode',
    (mode) => {
      const detail = executionDetail(mode)
      detail.run.config.coordinator_model = 'different-model'
      expect(() => recordedRunExecution(detail)).toThrow()
      const other = executionDetail(mode)
      ;(other.execution as any).harness.id = 'local-superagent'
      expect(() => recordedRunExecution(other)).toThrow()
    },
  )
  it('does not admit text fallback or other providers for native Pi tools', () => {
    const detail = executionDetail('pi')
    ;(detail.execution as any).models[0].invocation = 'text'
    expect(() => recordedRunExecution(detail)).toThrow()
    ;(detail.execution as any).models[0].invocation = 'native_tools'
    ;(detail.execution as any).models[0].provider = 'chat_completions'
    ;(detail.run.context.models!['model-pi'] as any).kind = 'chat_completions'
    expect(() => recordedRunExecution(detail)).toThrow()
  })
  it.each(['coding', 'suggestion', 'pi'] as FixtureMode[])(
    'rejects %s candidate-model execution identity drift',
    (mode) => {
      const detail = executionDetail(mode)
      const key =
        mode === 'coding'
          ? 'coding'
          : mode === 'pi'
            ? 'pi_tools'
            : 'plan_suggestion'
      const candidate = (detail.run.context as any)[key]
      candidate.model = {
        ...(Object.values(detail.run.context.models!)[0] as any),
        model: 'different-upstream-model',
      }
      expect(() => recordedRunExecution(detail)).toThrow()
    },
  )
  it.each(['coding', 'suggestion'] as const)(
    'requires the complete %s candidate model without relying on its public snapshot',
    (mode) => {
      const key = mode === 'coding' ? 'coding' : 'plan_suggestion'
      for (const missing of [
        'model',
        'id',
        'endpoint',
        'model_name',
        'key_env',
      ]) {
        const detail = executionDetail(mode)
        const candidate = (detail.run.context as any)[key]
        if (missing === 'model') delete candidate.model
        else
          delete candidate.model[missing === 'model_name' ? 'model' : missing]
        expect(() => recordedRunExecution(detail, true)).toThrow()
        expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
      }
    },
  )
  it.each(['coding', 'suggestion'] as const)(
    'rejects %s private key reference drift even with a matching public snapshot',
    (mode) => {
      const detail = executionDetail(mode)
      const key = mode === 'coding' ? 'coding' : 'plan_suggestion'
      const candidate = (detail.run.context as any)[key]
      candidate.model.key_env = 'SUBSTITUTED_KEY'
      expect(() => recordedRunExecution(detail, true)).toThrow()
    },
  )
  it.each(['coding', 'suggestion'] as const)(
    'defaults only an absent %s candidate provider to Chat',
    (mode) => {
      const detail = executionDetail(mode)
      const key = mode === 'coding' ? 'coding' : 'plan_suggestion'
      const candidate = (detail.run.context as any)[key]
      delete candidate.model.kind
      expect(recordedRunExecution(detail, true)?.models[0].provider).toBe(
        'chat_completions',
      )
      ;(detail.run.context.models!['model-a'] as any).kind = 'codex_cli'
      ;(detail.execution as any).models[0].provider = 'codex_cli'
      expect(() => recordedRunExecution(detail, true)).toThrow()
    },
  )
  it('preserves the Pi public snapshot without synthesizing private model fields', () => {
    const detail = executionDetail('pi')
    const candidate = detail.run.context.pi_tools as any
    expect(candidate).not.toHaveProperty('model')
    expect(candidate.snapshot.model).not.toHaveProperty('key_env')
    expect(recordedRunExecution(detail, true)).toEqual(projection('pi'))
    expect(candidate).not.toHaveProperty('model')
    expect(candidate.snapshot.model).not.toHaveProperty('key_env')
    for (const missing of [
      'snapshot',
      'model',
      'id',
      'endpoint',
      'model_name',
      'kind',
    ]) {
      const changed = structuredClone(detail)
      const frozen = changed.run.context.pi_tools as any
      if (missing === 'snapshot') delete frozen.snapshot
      else if (missing === 'model') delete frozen.snapshot.model
      else
        delete frozen.snapshot.model[
          missing === 'model_name' ? 'model' : missing
        ]
      expect(() => recordedRunExecution(changed, true)).toThrow()
    }
  })
})

describe('capability and legal state intersection', () => {
  it.each(['coding', 'suggestion', 'pi'] as FixtureMode[])(
    'keeps %s cancel-only, including legacy projection omission',
    (mode) => {
      const detail = executionDetail(mode)
      for (const modern of [true, false]) {
        if (!modern) delete detail.execution
        expect(runControlAllowed(detail, 'cancel', modern)).toBe(true)
        for (const action of ['pause', 'retry', 'resume', 'history'] as const)
          expect(runControlAllowed(detail, action, modern)).toBe(false)
      }
    },
  )
  it('keeps unknown states and ambiguous in-place replay closed', () => {
    const detail = executionDetail()
    detail.run.status = 'unknown'
    for (const action of [
      'pause',
      'cancel',
      'retry',
      'resume',
      'history',
    ] as const)
      expect(runControlAllowed(detail, action, true)).toBe(false)
    detail.run.status = 'paused'
    expect(runControlAllowed(detail, 'resume', true)).toBe(true)
    detail.calls = [{ status: 'unknown' }] as any
    expect(runControlAllowed(detail, 'resume', true)).toBe(false)
    expect(runControlAllowed(detail, 'retry', true)).toBe(true)
  })
  it.each([
    { status: 'interrupted', error: undefined, calls: [] },
    { status: 'running', error: 'pi_tools_step_outcome_unknown', calls: [] },
    {
      status: 'running',
      error: undefined,
      calls: [{ status: 'interrupted', error_detail: {} }],
    },
    {
      status: 'running',
      error: undefined,
      calls: [{ status: 'failed', error_detail: { outcome_unknown: true } }],
    },
    {
      status: 'running',
      error: undefined,
      calls: [
        {
          status: 'failed',
          error: 'provider_may_still_have_processed_request',
          error_detail: {},
        },
      ],
    },
  ])(
    'keeps sticky Pi unknown outcome GET-only %#',
    ({ status, error, calls }) => {
      const detail = executionDetail('pi')
      Object.assign(detail.run, { status, error })
      detail.calls = calls as any
      expect(runControlAllowed(detail, 'cancel', true)).toBe(false)
    },
  )
})
