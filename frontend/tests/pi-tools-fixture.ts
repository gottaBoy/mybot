import type { RunDetail } from '../src/workbench/api'
import {
  newPiToolConfig,
  type PiToolCandidate,
  type PiToolJob,
} from '../src/workbench/pi-tools'

export function piCandidate(): PiToolCandidate {
  return {
    schema_version: 1,
    unit: 'pi_tool_candidate',
    task_id: 'task-pi',
    candidate_hash: 'a'.repeat(64),
    config: {
      ...newPiToolConfig(),
      model_id: 'model-pi',
      files: ['src/research.ts'],
    },
    snapshot: {
      task: {
        id: 'task-pi',
        project_id: 'project-pi',
        title: 'Inspect the selected code',
        goal: 'Research source behavior',
        acceptance: 'Cite source evidence',
        files: ['src/research.ts', 'README.md'],
        created_at: '2026-11-29T00:00:00Z',
      },
      project: {
        id: 'project-pi',
        name: 'Research',
        goal: 'Explain behavior',
        notes: 'Owned fixture',
      },
      model: {
        id: 'model-pi',
        kind: 'pi_sdk',
        name: 'Pi model',
        endpoint: 'http://127.0.0.1:9999/v1',
        model: 'fixture',
      },
      files: [{ path: 'src/research.ts', bytes: 40, sha256: 'f'.repeat(64) }],
      toolset: {
        id: 'pi-tool-v1',
        version: 1,
        tools: ['read_selected_file', 'search_selected_text'],
      },
    },
  }
}
export function piJob(state: PiToolJob['state'] = 'prepared'): PiToolJob {
  const candidate = piCandidate()
  return {
    schema_version: 1,
    unit: 'pi_tool_job',
    request_id: 'original-pi-request',
    task_id: candidate.task_id,
    candidate_hash: candidate.candidate_hash,
    state,
    run_id: state === 'applied' ? 'run-pi' : null,
    candidate,
    created_at: '2026-11-29T00:01:00Z',
    run:
      state === 'applied'
        ? {
            id: 'run-pi',
            status: 'queued',
            error: null,
            outcome_unknown: false,
          }
        : null,
  }
}
export function piRunDetail(): RunDetail {
  const candidate = piCandidate()
  return {
    run: {
      id: 'run-pi',
      task_id: 'task-pi',
      status: 'queued',
      run_kind: 'execution',
      created_at: '2026-11-29T00:01:00Z',
      config: { ...candidate.config },
      context: {
        mode: 'pi-tools-v1',
        hash: candidate.candidate_hash,
        pi_tools: {
          candidate_hash: candidate.candidate_hash,
          config: candidate.config,
          snapshot: candidate.snapshot,
        },
        evidence: [{ path: 'src/research.ts', bytes: 40 }],
      },
    },
    task: candidate.snapshot.task,
    project: { ...candidate.snapshot.project, directory: '.' },
    agents: [],
    calls: [],
    artifacts: [],
    events: [],
    retry_runs: [],
    harness: { stages: [], parallel_limit: 1 },
  }
}
export function piAudit(kind = 'pi_tool.started', sequence = 1) {
  return {
    call_id: 'call-pi',
    toolset_id: 'pi-tool-v1',
    sequence,
    tool_call_id: `tool-call-${sequence}`,
    tool_name: 'read_selected_file',
    candidate_hash: 'a'.repeat(64),
    snapshot_hash: 'f'.repeat(64),
    arguments_sha256: 'e'.repeat(64),
    status: kind === 'pi_tool.started' ? 'started' : 'succeeded',
    output_bytes: kind === 'pi_tool.started' ? 0 : 40,
    error_code: null,
  }
}
