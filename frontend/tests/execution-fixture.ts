import type { RunDetail } from '../src/workbench/api'
import type { ExecutionProjection } from '../src/workbench/run-execution'
import { reconciledCandidate } from './coding-reconciliation-fixture'
import { piRunDetail } from './pi-tools-fixture'

export type FixtureMode = 'research' | 'coding' | 'suggestion' | 'pi'

export function executionDetail(mode: FixtureMode = 'research'): RunDetail {
  const model = {
    id: 'model-a',
    kind: 'chat_completions',
    name: 'Recorded model',
    endpoint: 'http://127.0.0.1:9999/v1',
    model: 'fixture',
    key_env: 'EXECUTION_FIXTURE_KEY',
  }
  const detail: RunDetail = {
    run: {
      id: 'run-a',
      task_id: 'task-a',
      status: 'running',
      created_at: '2026-11-29T00:00:00Z',
      config: {
        coordinator_model: model.id,
        researcher_model: model.id,
        reviewer_model: model.id,
        max_calls: 4,
      },
      context: { evidence: [], models: { [model.id]: model } },
    },
    task: {
      id: 'task-a',
      project_id: 'project-a',
      title: 'Exact task',
      goal: 'Inspect selected source',
      acceptance: 'Cite evidence',
      files: [],
    },
    project: {
      id: 'project-a',
      name: 'Exact project',
      goal: 'Research',
      directory: '.',
      notes: '',
    },
    agents: [],
    calls: [],
    artifacts: [],
    events: [],
    retry_runs: [],
    harness: { stages: [], parallel_limit: 1 },
  }
  if (mode === 'coding') {
    const candidate = reconciledCandidate()
    detail.run.context = {
      mode: 'coding-v1',
      evidence: [],
      models: {
        [model.id]: { ...candidate.snapshot.model, key_env: model.key_env },
      },
      coding: {
        ...candidate,
        model: { ...candidate.snapshot.model, key_env: model.key_env },
      },
    }
  } else if (mode === 'suggestion') {
    detail.run.context.mode = 'plan-suggestion-v1'
    detail.run.context.plan_suggestion = {
      config: { model_id: model.id },
      model: { ...model },
    }
    detail.run.run_kind = 'plan_suggestion'
  } else if (mode === 'pi') {
    const pi = piRunDetail()
    pi.run.status = 'running'
    pi.run.config = {
      ...pi.run.config,
      coordinator_model: 'model-pi',
      researcher_model: 'model-pi',
      reviewer_model: 'model-pi',
    }
    pi.run.context.models = {
      'model-pi': {
        ...(pi.run.context.pi_tools as any).snapshot.model,
        key_env: model.key_env,
      },
    }
    pi.execution = projection(mode)
    return pi
  }
  detail.execution = projection(mode)
  return detail
}

export function projection(
  mode: FixtureMode = 'research',
): ExecutionProjection {
  return {
    schema_version: 1,
    harness: {
      id:
        mode === 'research'
          ? 'local-superagent'
          : mode === 'coding'
            ? 'isolated-coding'
            : mode === 'suggestion'
              ? 'plan-suggestion-v1'
              : 'pi-tools-v1',
      version: 1,
    },
    actions: {
      pause: mode === 'research' ? 'boundary' : 'unsupported',
      cancel: 'local_request',
      resume: mode === 'research' ? 'explicit_replay' : 'unsupported',
      close: 'unsupported',
    },
    tool_scope:
      mode === 'coding'
        ? 'isolated_tests'
        : mode === 'pi'
          ? 'frozen_read_search'
          : 'none',
    models: [
      {
        model_id: mode === 'pi' ? 'model-pi' : 'model-a',
        provider: mode === 'pi' ? 'pi_sdk' : 'chat_completions',
        invocation: mode === 'pi' ? 'native_tools' : 'text',
      },
    ],
  }
}
