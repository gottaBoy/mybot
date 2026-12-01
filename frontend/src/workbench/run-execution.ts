import type { RunDetail } from './api'
import { isTaskReadIdentifier } from './task-query'
import { questionRunFacts } from './QuestionRunFacts'
import { questionDispatchRunFacts } from './QuestionDispatchFacts'

export type ExecutionProjection = {
  schema_version: 1 | 2 | 3 | 4
  harness: {
    id:
      | 'local-superagent'
      | 'isolated-coding'
      | 'plan-suggestion-v1'
      | 'pi-tools-v1'
      | 'bounded-workers-v1'
      | 'question-worker-v1'
      | 'question-workers-v1'
    version: 1
  }
  actions: {
    pause: 'boundary' | 'unsupported'
    cancel: 'local_request'
    resume: 'explicit_replay' | 'unsupported'
    close: 'unsupported'
  }
  tool_scope: 'none' | 'isolated_tests' | 'frozen_read_search'
  models: Array<{
    model_id: string
    provider: 'chat_completions' | 'codex_cli' | 'pi_sdk'
    invocation: 'text' | 'native_tools'
  }>
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('run_execution_invalid')
  return value as Record<string, unknown>
}
function exact(value: unknown, keys: string[]) {
  const result = object(value)
  if (
    Object.keys(result).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(result, key))
  )
    throw new Error('run_execution_invalid')
  return result
}
function identifier(value: unknown): string {
  if (!isTaskReadIdentifier(value))
    throw new Error('run_execution_model_invalid')
  return value
}

export function recordedExecutionMode(context: unknown) {
  const value = object(context)
  if (!Object.hasOwn(value, 'mode')) return 'local-superagent'
  if (
    value.mode === 'coding-v1' ||
    value.mode === 'plan-suggestion-v1' ||
    value.mode === 'pi-tools-v1' ||
    value.mode === 'bounded-workers-v1' ||
    value.mode === 'question-worker-v1' ||
    value.mode === 'question-workers-v1'
  )
    return value.mode
  throw new Error('run_execution_mode_invalid')
}

// Match the server's Unicode code point order, including non-BMP identifiers.
function compareIds(a: string, b: string) {
  const left = Array.from(a, (value) => value.codePointAt(0)!)
  const right = Array.from(b, (value) => value.codePointAt(0)!)
  for (let i = 0; i < Math.min(left.length, right.length); i++)
    if (left[i] !== right[i]) return left[i] - right[i]
  return left.length - right.length
}

export function recordedRunExecution(
  detail: RunDetail,
  required = false,
): ExecutionProjection | undefined {
  if (
    !detail?.run ||
    !detail.task ||
    !detail.project ||
    detail.run.task_id !== detail.task.id ||
    detail.task.project_id !== detail.project.id
  )
    throw new Error('run_execution_identity_invalid')
  const mode = recordedExecutionMode(detail.run.context)
  questionRunFacts(detail)
  const dispatchFacts = questionDispatchRunFacts(detail)
  if (!Object.hasOwn(detail, 'execution')) {
    if (required || mode === 'question-worker-v1' || mode === 'question-workers-v1')
      throw new Error('run_execution_required')
    return undefined
  }
  const value = exact(detail.execution, [
    'schema_version',
    'harness',
    'actions',
    'tool_scope',
    'models',
  ])
  const harness = exact(value.harness, ['id', 'version'])
  const actions = exact(value.actions, ['pause', 'cancel', 'resume', 'close'])
  const research = mode === 'local-superagent'
  const expectedHarness =
    mode === 'coding-v1'
      ? 'isolated-coding'
      : mode === 'bounded-workers-v1'
        ? 'bounded-workers-v1'
        : mode
  const schemaVersion =
    mode === 'question-workers-v1' ? 4 : mode === 'question-worker-v1' ? 3 : mode === 'bounded-workers-v1' ? 2 : 1
  const expectedScope =
    mode === 'coding-v1'
      ? 'isolated_tests'
      : mode === 'pi-tools-v1'
        ? 'frozen_read_search'
        : 'none'
  if (
    value.schema_version !== schemaVersion ||
    harness.id !== expectedHarness ||
    harness.version !== 1 ||
    actions.pause !== (research ? 'boundary' : 'unsupported') ||
    actions.cancel !== 'local_request' ||
    actions.resume !== (research ? 'explicit_replay' : 'unsupported') ||
    actions.close !== 'unsupported' ||
    value.tool_scope !== expectedScope ||
    !Array.isArray(value.models)
  )
    throw new Error('run_execution_invalid')
  const config = object(detail.run.config)
  const context = object(detail.run.context)
  const bindings = object(context.models)
  const roles = ['coordinator_model', 'researcher_model', 'reviewer_model']
  if (dispatchFacts &&
      (config.max_calls !== dispatchFacts.candidate.config.workers.length ||
       config.parallel !== dispatchFacts.candidate.config.parallel ||
       ['max_output_tokens', 'call_timeout_seconds', 'minutes'].some((key) =>
         config[key] !== dispatchFacts.candidate.config[key as keyof typeof dispatchFacts.candidate.config])))
    throw new Error('run_execution_invalid')
  if (
    mode === 'question-worker-v1' &&
    (config.max_calls !== 1 || config.parallel !== 1)
  )
    throw new Error('run_execution_invalid')
  const candidate = research
    ? undefined
    : object(
        context[
          mode === 'coding-v1'
            ? 'coding'
            : mode === 'pi-tools-v1'
              ? 'pi_tools'
              : mode === 'bounded-workers-v1'
                ? 'worker_dispatch'
                : mode === 'question-worker-v1'
                  ? 'question_run'
                  : mode === 'question-workers-v1'
                    ? 'question_dispatch'
                  : 'plan_suggestion'
        ],
      )
  const ids = research
    ? roles.map((role) => identifier(config[role]))
    : mode === 'bounded-workers-v1' || mode === 'question-workers-v1'
      ? (() => {
          const workerConfig = object(candidate!.config)
          if (
            !Array.isArray(workerConfig.workers) ||
            workerConfig.workers.length !== (dispatchFacts?.candidate.config.workers.length ?? 2)
          )
            throw new Error('run_execution_model_invalid')
          return workerConfig.workers.map((worker) =>
            identifier(object(worker).model_id),
          )
        })()
      : [identifier(object(candidate!.config).model_id)]
  if (
    !research &&
    mode !== 'bounded-workers-v1' &&
    (roles.some((role) => config[role] !== ids[0]) ||
      (Object.hasOwn(config, 'model_id') && config.model_id !== ids[0]))
  )
    throw new Error('run_execution_model_invalid')
  if (mode === 'question-workers-v1' &&
      (roles.some((role) => config[role] !== ids[0]) ||
       Object.keys(bindings).length !== new Set(ids).size))
    throw new Error('run_execution_model_invalid')
  const expectedIds = [...new Set(ids)].sort(compareIds)
  if (value.models.length !== expectedIds.length)
    throw new Error('run_execution_model_invalid')
  const models = value.models.map((item, index) => {
    const model = exact(item, ['model_id', 'provider', 'invocation'])
    const id = identifier(model.model_id)
    const recorded = object(bindings[id])
    if (
      ['endpoint', 'model', 'key_env'].some(
        (key) => typeof recorded[key] !== 'string',
      ) ||
      (Object.hasOwn(recorded, 'workspace') &&
        recorded.workspace !== null &&
        typeof recorded.workspace !== 'string')
    )
      throw new Error('run_execution_model_invalid')
    const provider = Object.hasOwn(recorded, 'kind')
      ? recorded.kind
      : 'chat_completions'
    const frozenModels: Record<string, unknown>[] = []
    if (candidate) {
      if (mode === 'bounded-workers-v1' || mode === 'question-workers-v1') {
        const snapshot = object(candidate.snapshot)
        if (!Array.isArray(snapshot.workers) || snapshot.workers.length !== (dispatchFacts?.candidate.config.workers.length ?? 2))
          throw new Error('run_execution_model_invalid')
        for (const worker of snapshot.workers) {
          const requiredModel = object(object(worker).model)
          if (requiredModel.id === id) frozenModels.push(requiredModel)
        }
        if (mode === 'question-workers-v1' ? frozenModels.length < 1 : frozenModels.length !== 1)
          throw new Error('run_execution_model_invalid')
      } else {
        const requiredModel =
          mode === 'pi-tools-v1' || mode === 'question-worker-v1'
            ? object(object(candidate.snapshot).model)
            : object(candidate.model)
        identifier(requiredModel.id)
        frozenModels.push(requiredModel)
      }
      for (const requiredModel of frozenModels)
        if (
          [
            'endpoint',
            'model',
            ...(mode === 'pi-tools-v1' ||
            mode === 'bounded-workers-v1' ||
            mode === 'question-worker-v1'
            || mode === 'question-workers-v1'
              ? []
              : ['key_env']),
          ].some((key) => typeof requiredModel[key] !== 'string') ||
          (Object.hasOwn(requiredModel, 'kind')
            ? requiredModel.kind
            : 'chat_completions') !== provider
        )
          throw new Error('run_execution_model_invalid')
      if (mode === 'pi-tools-v1' && Object.hasOwn(candidate, 'model'))
        frozenModels.push(object(candidate.model))
      if (mode !== 'pi-tools-v1' && Object.hasOwn(candidate, 'snapshot')) {
        const snapshot = object(candidate.snapshot)
        if (Object.hasOwn(snapshot, 'model'))
          frozenModels.push(object(snapshot.model))
      }
    }
    for (const frozen of frozenModels)
      if (
        ['id', 'kind', 'endpoint', 'model', 'key_env', 'workspace'].some(
          (key) => Object.hasOwn(frozen, key) && frozen[key] !== recorded[key],
        )
      )
        throw new Error('run_execution_model_invalid')
    if (
      (mode === 'question-worker-v1' || mode === 'question-workers-v1') &&
      frozenModels.some((frozen) => frozen.name !== recorded.name)
    )
      throw new Error('run_execution_model_invalid')
    if (
      id !== expectedIds[index] ||
      recorded.id !== id ||
      (provider !== 'chat_completions' &&
        provider !== 'codex_cli' &&
        provider !== 'pi_sdk') ||
      model.provider !== provider ||
      model.invocation !== (mode === 'pi-tools-v1' ? 'native_tools' : 'text') ||
      (mode === 'pi-tools-v1' && provider !== 'pi_sdk')
    )
      throw new Error('run_execution_model_invalid')
    return {
      model_id: id,
      provider: provider as ExecutionProjection['models'][number]['provider'],
      invocation: model.invocation as 'text' | 'native_tools',
    }
  })
  return {
    schema_version: schemaVersion,
    harness: { id: expectedHarness, version: 1 },
    actions: {
      pause: research ? 'boundary' : 'unsupported',
      cancel: 'local_request',
      resume: research ? 'explicit_replay' : 'unsupported',
      close: 'unsupported',
    },
    tool_scope: expectedScope,
    models,
  }
}

export type RunControl = 'pause' | 'cancel' | 'retry' | 'resume' | 'history'

export function runHasUnknownOutcome(detail: RunDetail) {
  const unknownError = (value: string | null | undefined) =>
    !!value &&
    (value.includes('outcome_unknown') ||
      [
        'server_interrupted',
        'provider_may_still_have_processed_request',
      ].includes(value))
  return (
    unknownError(detail.run.error) ||
    detail.calls.some(
      (call) =>
        ['interrupted', 'canceled'].includes(call.status) ||
        unknownError(call.error) ||
        call.error_detail?.outcome_unknown === true,
    )
  )
}

export function runControlAllowed(
  detail: RunDetail,
  control: RunControl,
  required = false,
) {
  try {
    const projection = recordedRunExecution(detail, required)
    const research =
      recordedExecutionMode(detail.run.context) === 'local-superagent'
    const { status } = detail.run
    if (control === 'cancel')
      return (
        !(recordedExecutionMode(detail.run.context) === 'question-workers-v1' &&
          questionDispatchRunFacts(detail)?.projection.outcome_unknown) &&
        !(
          recordedExecutionMode(detail.run.context) === 'question-worker-v1' &&
          (questionRunFacts(detail)?.projection.outcome_unknown ||
            questionRunFacts(detail)?.projection.result !== null)
        ) &&
        (!['pi-tools-v1', 'question-worker-v1', 'question-workers-v1'].includes(
          recordedExecutionMode(detail.run.context),
        ) ||
          (status !== 'interrupted' && !runHasUnknownOutcome(detail))) &&
        (!projection || projection.actions.cancel === 'local_request') &&
        [
          'queued',
          'running',
          'paused',
          'interrupted',
          'pause_requested',
        ].includes(status)
      )
    if (!research) return false
    if (control === 'pause')
      return (
        (!projection || projection.actions.pause === 'boundary') &&
        ['queued', 'running'].includes(status)
      )
    if (projection && projection.actions.resume !== 'explicit_replay')
      return false
    if (control === 'history')
      return [
        'queued',
        'running',
        'pause_requested',
        'cancel_requested',
        'succeeded',
      ].includes(status)
    if (control === 'retry')
      return ['failed', 'paused', 'interrupted', 'canceled'].includes(status)
    return (
      status === 'paused' &&
      detail.retry_runs.length === 0 &&
      detail.calls.every((call) => call.status === 'succeeded')
    )
  } catch {
    return false
  }
}
