import type { RunDetail } from './api'
import { recordedExecutionMode } from './run-execution'
import { isTaskReadIdentifier } from './task-query'

export type Metric = { value: number | null; reported: number; total: number }
export type ObservedCall = {
  id: string
  agentId: string
  modelId: string | null
  model: string
  status: string
  attempt: number
  input: number | null
  output: number | null
  duration: number | null
  cacheRead: number | null
  cacheWrite: number | null
  uncertain: boolean
}
export type ObservationTotals = {
  calls: number
  input: Metric
  output: Metric
  tokens: Metric
  duration: Metric
  cacheRead: Metric
  cacheWrite: Metric
  incomplete: number
  uncertain: number
}
export type ObservationGroup = ObservationTotals & {
  id: string
  label: string
  reference: string | null
  callIds: string[]
}
export type ObservationDimension = 'agents' | 'models' | 'harness'
export type RunObservation = {
  runId: string
  calls: ObservedCall[]
  totals: ObservationTotals
  groups: Record<ObservationDimension, ObservationGroup[]>
}
export type ObservationSelection = {
  runId: string
  dimension: ObservationDimension
  groupId: string
}

function invalid(): never {
  throw new Error('run_observability_invalid')
}
function count(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    invalid()
  return value
}
function sum(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => value !== null)
  if (!known.length) return null
  const result = known.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(result)) invalid()
  return result
}
function metric(values: Array<number | null>): Metric {
  return {
    value: sum(values),
    reported: values.filter((value) => value !== null).length,
    total: values.length,
  }
}
function totals(calls: ObservedCall[]): ObservationTotals {
  return {
    calls: calls.length,
    input: metric(calls.map((call) => call.input)),
    output: metric(calls.map((call) => call.output)),
    tokens: {
      value: sum(calls.flatMap((call) => [call.input, call.output])),
      reported: calls.filter((call) => call.input !== null && call.output !== null).length,
      total: calls.length,
    },
    duration: metric(calls.map((call) => call.duration)),
    cacheRead: metric(calls.map((call) => call.cacheRead)),
    cacheWrite: metric(calls.map((call) => call.cacheWrite)),
    incomplete: calls.filter((call) => call.input === null || call.output === null).length,
    uncertain: calls.filter((call) => call.uncertain).length,
  }
}
function group(id: string, label: string, reference: string | null, calls: ObservedCall[]): ObservationGroup {
  return { id, label, reference, callIds: calls.map((call) => call.id), ...totals(calls) }
}

// Only allowlisted facts cross this projection; raw diagnostics are never copied.
export function runObservation(detail: RunDetail): RunObservation {
  if (
    !detail?.run || !detail.task || !detail.project ||
    !isTaskReadIdentifier(detail.run.id) || !isTaskReadIdentifier(detail.task.id) ||
    !isTaskReadIdentifier(detail.project.id) ||
    detail.run.task_id !== detail.task.id ||
    detail.task.project_id !== detail.project.id ||
    !Array.isArray(detail.calls) || !Array.isArray(detail.agents)
  ) invalid()
  const mode = recordedExecutionMode(detail.run.context)
  const harness = mode === 'coding-v1' ? 'isolated-coding' : mode
  const agents = new Map<string, RunDetail['agents'][number]>()
  for (const agent of detail.agents) {
    if (
      !agent || !isTaskReadIdentifier(agent.id) || agents.has(agent.id) ||
      (agent.run_id !== undefined && agent.run_id !== detail.run.id) ||
      !isTaskReadIdentifier(agent.model_id) ||
      typeof agent.title !== 'string' || !agent.title.trim()
    ) invalid()
    agents.set(agent.id, agent)
  }
  const ids = new Set<string>()
  const calls = detail.calls.map((call): ObservedCall => {
    const agent = agents.get(call?.agent_id)
    if (
      !call || !isTaskReadIdentifier(call.id) || ids.has(call.id) || !agent ||
      (call.run_id !== undefined && call.run_id !== detail.run.id) ||
      (call.model_id !== undefined &&
        (!isTaskReadIdentifier(call.model_id) || call.model_id !== agent.model_id)) ||
      typeof call.requested_model !== 'string' || !call.requested_model.trim() ||
      !['running', 'succeeded', 'failed', 'interrupted', 'canceled'].includes(call.status) ||
      !Number.isSafeInteger(call.attempt) || call.attempt < 1 ||
      (call.error != null && typeof call.error !== 'string') ||
      !call.error_detail || typeof call.error_detail !== 'object' || Array.isArray(call.error_detail)
    ) invalid()
    ids.add(call.id)
    const input = count(call.input_tokens), output = count(call.output_tokens)
    const diagnostics = call.error_detail
    const native = count(diagnostics.native_input_tokens)
    const cacheRead = count(diagnostics.cache_read_tokens)
    const cacheWrite = count(diagnostics.cache_write_tokens)
    if (
      [native, cacheRead, cacheWrite].some((value) => value !== null) &&
      (diagnostics.cache_tokens_are_input_subset !== true || input === null ||
        [native, cacheRead, cacheWrite].some((value) => value !== null && value > input) ||
        (sum([cacheRead, cacheWrite]) ?? 0) > input ||
        (native !== null && (cacheRead === null || cacheWrite === null ||
          sum([native, cacheRead, cacheWrite]) !== input)))
    ) invalid()
    if (diagnostics.outcome_unknown !== undefined && typeof diagnostics.outcome_unknown !== 'boolean')
      invalid()
    return {
      id: call.id, agentId: call.agent_id, modelId: call.model_id ?? null,
      model: call.requested_model, status: call.status, attempt: call.attempt,
      input, output, duration: count(call.duration_ms), cacheRead, cacheWrite,
      uncertain: ['interrupted', 'canceled'].includes(call.status) ||
        diagnostics.outcome_unknown === true ||
        !!call.error && (call.error.includes('outcome_unknown') ||
          ['server_interrupted', 'provider_may_still_have_processed_request'].includes(call.error)),
    }
  })
  const models = new Map<string, ObservedCall[]>()
  for (const call of calls) {
    const key = JSON.stringify([call.modelId, call.model])
    models.set(key, [...(models.get(key) ?? []), call])
  }
  return {
    runId: detail.run.id, calls, totals: totals(calls),
    groups: {
      agents: [...agents.values()].map((agent) =>
        group(agent.id, agent.title, agent.id, calls.filter((call) => call.agentId === agent.id))),
      models: [...models.entries()].map(([key, rows]) =>
        group(key, rows[0].model, rows[0].modelId, rows)),
      harness: [group(harness, harness, harness, calls)],
    },
  }
}

export function selectedObservedCalls(facts: RunObservation, selection: ObservationSelection | null) {
  if (!selection) return facts.calls
  if (selection.runId !== facts.runId) return null
  const selected = facts.groups[selection.dimension].find((group) => group.id === selection.groupId)
  return selected ? facts.calls.filter((call) => selected.callIds.includes(call.id)) : null
}

export function observedCallIsCurrent(current: RunObservation | null, source: RunObservation, call: ObservedCall) {
  return current?.runId === source.runId && current.calls.some((item) =>
    item.id === call.id && item.agentId === call.agentId &&
    item.modelId === call.modelId && item.model === call.model)
}
