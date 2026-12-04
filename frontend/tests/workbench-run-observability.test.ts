import { describe, expect, it } from 'vitest'
import type { RunDetail } from '../src/workbench/api'
import {
  observedCallIsCurrent,
  runObservation,
  selectedObservedCalls,
} from '../src/workbench/run-observability'
import { observationDetail } from './run-observability-fixture'
import { testHistoryDetail } from './coding-test-history-fixture'

describe('source-bound Run observability', () => {
  it('preserves known zeros, partial usage and unknown durations with distinct denominators', () => {
    const facts = runObservation(observationDetail())
    expect(facts.totals).toEqual({
      calls: 3,
      input: { value: 100, reported: 2, total: 3 },
      output: { value: 25, reported: 3, total: 3 },
      tokens: { value: 125, reported: 2, total: 3 },
      duration: { value: 2000, reported: 2, total: 3 },
      cacheRead: { value: 70, reported: 1, total: 3 },
      cacheWrite: { value: 10, reported: 1, total: 3 },
      incomplete: 1, uncertain: 0,
    })
    expect(facts.groups.agents[2]).toMatchObject({
      calls: 0, callIds: [], tokens: { value: null, reported: 0, total: 0 },
    })
    expect(facts.groups.models[0].callIds).toEqual(['call-0', 'call-1', 'call-2'])
  })
  it('never imports source Run usage, live model configuration or arbitrary diagnostic fields', () => {
    const detail = observationDetail()
    ;(detail as any).source_run = { calls: [{ input_tokens: 999999 }] }
    const before = structuredClone(detail)
    const serialized = JSON.stringify(runObservation(detail))
    for (const privateText of [
      'PRIVATE OBJECTIVE', 'PRIVATE DIAGNOSTIC', 'endpoint', 'key_env',
      'EXECUTION_FIXTURE_KEY', 'http://127.0.0.1:9999', '999999',
    ]) expect(serialized).not.toContain(privateText)
    expect(detail).toEqual(before)
  })
  it('separates the same requested model name under different recorded IDs and absent legacy IDs', () => {
    const detail = observationDetail()
    detail.agents[1].model_id = 'model-b'
    detail.calls[2].model_id = 'model-b'
    delete detail.calls[1].model_id
    const facts = runObservation(detail)
    expect(facts.groups.models.map((group) => group.reference)).toEqual(['model-a', null, 'model-b'])
    expect(facts.calls[1].modelId).toBeNull()
    expect(facts.groups.models[1].callIds).toEqual(['call-1'])
  })
  it('admits absent legacy Call IDs without synthesizing fields from current model resources', () => {
    const detail = observationDetail()
    for (const call of detail.calls) { delete call.run_id; delete call.model_id }
    for (const agent of detail.agents) delete agent.run_id
    expect(runObservation(detail).groups.models).toHaveLength(1)
    expect(runObservation(detail).groups.models[0].reference).toBeNull()
  })
  it.each([
    [undefined, 'local-superagent'], ['coding-v1', 'isolated-coding'],
    ['plan-suggestion-v1', 'plan-suggestion-v1'], ['pi-tools-v1', 'pi-tools-v1'],
    ['bounded-workers-v1', 'bounded-workers-v1'], ['question-worker-v1', 'question-worker-v1'],
    ['question-workers-v1', 'question-workers-v1'],
  ])('groups recorded mode %s without fabricating phases or wall time', (mode, harness) => {
    const detail = observationDetail()
    if (mode !== undefined) detail.run.context.mode = mode
    const facts = runObservation(detail)
    expect(facts.groups.harness[0].id).toBe(harness)
    expect(facts.groups.harness[0].calls).toBe(3)
    expect(JSON.stringify(facts)).not.toMatch(/wall|queue|wait|tool_time/)
  })
  it('includes real system validators with zero model Calls in coding Runs', () => {
    const facts = runObservation(testHistoryDetail())
    expect(facts.groups.agents).toHaveLength(3)
    expect(facts.groups.agents.every((group) => group.calls === 0)).toBe(true)
    expect(facts.totals.tokens.value).toBeNull()
  })
  it.each([
    ['input_tokens', -1], ['output_tokens', true], ['duration_ms', 1.5],
    ['input_tokens', '20'], ['input_tokens', Number.MAX_SAFE_INTEGER + 1],
    ['duration_ms', Infinity], ['duration_ms', NaN], ['attempt', 0],
    ['attempt', null], ['status', 'unknown'], ['requested_model', null],
    ['model_id', null], ['run_id', null], ['error_detail', []],
    ['error_detail', null], ['agent_id', 'missing'],
  ])('refuses malformed %s=%s instead of showing a success-shaped total', (key, value) => {
    const detail = observationDetail()
    ;(detail.calls[0] as any)[key] = value
    expect(() => runObservation(detail)).toThrow()
  })
  it.each([
    (d: RunDetail) => { d.run.task_id = 'other' },
    (d: RunDetail) => { d.task.project_id = 'other' },
    (d: RunDetail) => { (d.task as any).id = d.run.task_id = undefined },
    (d: RunDetail) => { (d.project as any).id = d.task.project_id = undefined },
    (d: RunDetail) => { d.calls.push(d.calls[0]) },
    (d: RunDetail) => { d.agents.push(d.agents[0]) },
    (d: RunDetail) => { d.calls[0].run_id = 'other' },
    (d: RunDetail) => { d.agents[0].run_id = 'other' },
    (d: RunDetail) => { d.calls[0].model_id = 'other' },
    (d: RunDetail) => { d.run.context.mode = 'future' },
    (d: RunDetail) => { d.run.context.mode = undefined },
    (d: RunDetail) => { (d as any).calls = null },
    (d: RunDetail) => { (d as any).agents = null },
  ])('rejects cross-object and duplicate source identities %#', (mutate) => {
    const detail = observationDetail()
    mutate(detail)
    expect(() => runObservation(detail)).toThrow()
  })
  it.each([
    { cache_tokens_are_input_subset: false, cache_read_tokens: 10 },
    { cache_read_tokens: 10 },
    { cache_tokens_are_input_subset: true, cache_read_tokens: 101 },
    { cache_tokens_are_input_subset: true, cache_read_tokens: -1 },
    { cache_tokens_are_input_subset: true, cache_write_tokens: true },
    { cache_tokens_are_input_subset: true, cache_read_tokens: 90, cache_write_tokens: 11 },
    { cache_tokens_are_input_subset: true, native_input_tokens: 100, cache_read_tokens: 1, cache_write_tokens: 0 },
    { cache_tokens_are_input_subset: true, native_input_tokens: 20, cache_read_tokens: 80 },
  ])('rejects invalid cache subsets %#', (diagnostics) => {
    const detail = observationDetail()
    detail.calls[0].error_detail = diagnostics
    expect(() => runObservation(detail)).toThrow()
  })
  it('never adds partial cache observations to public input tokens', () => {
    const detail = observationDetail()
    detail.calls[0].error_detail = { cache_tokens_are_input_subset: true, cache_read_tokens: 10 }
    const facts = runObservation(detail)
    expect(facts.totals.tokens.value).toBe(125)
    expect(facts.totals.cacheRead.value).toBe(10)
    expect(facts.totals.cacheWrite.value).toBeNull()
    detail.calls[0].input_tokens = null
    expect(() => runObservation(detail)).toThrow()
  })
  it('refuses metric sum overflow even when each individual value is a valid integer', () => {
    const detail = observationDetail()
    detail.calls[0].input_tokens = Number.MAX_SAFE_INTEGER
    detail.calls[0].error_detail = {}
    expect(() => runObservation(detail)).toThrow()
  })
  it.each(['server_interrupted', 'provider_may_still_have_processed_request', 'call_timeout_outcome_unknown'])(
    'keeps processing uncertainty %s separate from known usage', (error) => {
      const detail = observationDetail()
      detail.calls[0].error = error
      expect(runObservation(detail).totals).toMatchObject({ uncertain: 1, incomplete: 1 })
    },
  )
  it('keeps all-unknown usage unknown and genuine reported zero known', () => {
    const detail = observationDetail()
    detail.calls = [detail.calls[1]]
    expect(runObservation(detail).totals.tokens).toMatchObject({ value: 0, reported: 1 })
    detail.calls[0].input_tokens = detail.calls[0].output_tokens = null
    expect(runObservation(detail).totals.tokens).toMatchObject({ value: null, reported: 0 })
  })
  it('filters exact current group membership, retaining missing groups as unavailable', () => {
    const facts = runObservation(observationDetail())
    expect(selectedObservedCalls(facts, null)).toHaveLength(3)
    const selection = { runId: facts.runId, dimension: 'agents' as const, groupId: 'agent-a' }
    expect(selectedObservedCalls(facts, selection)?.map((call) => call.id)).toEqual(['call-0', 'call-1'])
    expect(selectedObservedCalls(facts, { ...selection, groupId: 'agent-reused' })).toEqual([])
    expect(selectedObservedCalls(facts, { ...selection, groupId: 'missing' })).toBeNull()
    expect(selectedObservedCalls(facts, { ...selection, runId: 'other' })).toBeNull()
  })
  it('discards stale exact Call actions after deletion, identity change or Run switch', () => {
    const source = runObservation(observationDetail()), call = source.calls[0]
    expect(observedCallIsCurrent(source, source, call)).toBe(true)
    expect(observedCallIsCurrent(null, source, call)).toBe(false)
    const detail = observationDetail()
    detail.calls.shift()
    expect(observedCallIsCurrent(runObservation(detail), source, call)).toBe(false)
    expect(observedCallIsCurrent({ ...source, runId: 'other' }, source, call)).toBe(false)
    expect(observedCallIsCurrent({ ...source, calls: [{ ...call, model: 'changed' }] }, source, call)).toBe(false)
  })
})
