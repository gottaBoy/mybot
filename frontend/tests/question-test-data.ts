import type { Model, Project, RunDetail, Task } from '../src/workbench/api'
import type {
  QuestionCandidate,
  QuestionJob,
  QuestionRun,
  WorkerQuestion,
} from '../src/workbench/worker-questions'

export const questionTask: Task = {
  id: 'task-question',
  project_id: 'project-question',
  title: 'Research decision',
  goal: 'Review an implementation choice',
  acceptance: 'A human reviews the final report',
  files: ['README.md'],
  created_at: '2026-11-30T00:00:00Z',
}
export const questionProject: Project = {
  id: 'project-question',
  name: 'Research',
  goal: 'Verified decisions',
  notes: 'Explicit context',
  directory: '/fixture/source',
}
export const questionModel: Model = {
  id: 'model-question',
  name: 'Fixture model',
  kind: 'chat_completions',
  endpoint: 'http://fixture.local/model',
  model: 'fixture-text',
  key_env: 'QUESTION_FIXTURE_KEY',
  key_available: true,
}
export function questionRecord(
  state: WorkerQuestion['state'] = 'pending',
): WorkerQuestion {
  return {
    schema_version: 1,
    unit: 'worker_question',
    id: 'question-one',
    task_id: questionTask.id,
    question_hash: 'd'.repeat(64),
    source_request_id: 'source-request',
    source_run_id: 'run-source',
    source_agent_id: 'agent-source',
    source_call_id: 'call-source',
    input_hash: 'b'.repeat(64),
    model_id: questionModel.id,
    question: 'Which compatibility target is required?',
    reason: 'The selected file lists two targets.',
    state,
    answer_request_id: state === 'answered' ? 'answer-request' : null,
    answer_run_id: state === 'answered' ? 'run-answer' : null,
    created_at: '2026-11-30T00:00:02Z',
    answered_at: state === 'answered' ? '2026-11-30T00:01:00Z' : null,
    dismissed_at: state === 'dismissed' ? '2026-11-30T00:01:00Z' : null,
  }
}
export function questionCandidate(
  stage: 'initial' | 'answer' = 'initial',
): QuestionCandidate {
  const question = questionRecord()
  return {
    schema_version: 1,
    unit: 'question_run_candidate',
    task_id: questionTask.id,
    stage,
    config: {
      title: 'Compatibility researcher',
      objective: 'Inspect the selected compatibility requirements',
      model_id: questionModel.id,
      files: ['README.md'],
      max_output_tokens: 1800,
      call_timeout_seconds: 120,
      minutes: 5,
    },
    snapshot: {
      task: { ...questionTask, created_at: questionTask.created_at! },
      project: {
        id: questionProject.id,
        name: questionProject.name,
        goal: questionProject.goal,
        notes: questionProject.notes,
      },
      model: {
        id: questionModel.id,
        name: questionModel.name,
        kind: 'chat_completions',
        endpoint: questionModel.endpoint,
        model: questionModel.model,
      },
      files: [{ path: 'README.md', bytes: 8, sha256: 'a'.repeat(64) }],
      input_hash: stage === 'initial' ? 'b'.repeat(64) : 'c'.repeat(64),
      reply:
        stage === 'initial'
          ? null
          : {
              question_id: question.id,
              question_hash: question.question_hash,
              source_request_id: question.source_request_id,
              source_run_id: question.source_run_id,
              source_agent_id: question.source_agent_id,
              source_call_id: question.source_call_id,
              question: question.question,
              reason: question.reason,
              answer: 'Use the stable target.',
            },
    },
    candidate_hash: stage === 'initial' ? 'e'.repeat(64) : 'f'.repeat(64),
  }
}
export function questionJob(
  state: QuestionJob['state'] = 'prepared',
  stage: 'initial' | 'answer' = 'initial',
): QuestionJob {
  const suffix = stage === 'initial' ? 'source' : 'answer'
  return {
    schema_version: 1,
    unit: 'question_run_job',
    request_id: `${suffix}-request`,
    task_id: questionTask.id,
    stage,
    candidate_hash: questionCandidate(stage).candidate_hash,
    state,
    run_id: state === 'applied' ? `run-${suffix}` : null,
    candidate: questionCandidate(stage),
    created_at: '2026-11-30T00:00:00Z',
    agent_id: state === 'applied' ? `agent-${suffix}` : null,
    call_id: state === 'applied' ? `call-${suffix}` : null,
    result:
      state !== 'applied'
        ? null
        : stage === 'initial'
          ? { type: 'question', question_id: 'question-one' }
          : { type: 'report', artifact_id: 'artifact-answer' },
    run:
      state !== 'applied'
        ? null
        : {
            id: `run-${suffix}`,
            status: 'succeeded',
            error: null,
            outcome_unknown: false,
          },
  }
}
export function questionDetail(
  stage: 'initial' | 'answer' = 'initial',
): RunDetail {
  const candidate = questionCandidate(stage)
  const job = questionJob('applied', stage)
  const projection: QuestionRun = {
    schema_version: 1,
    unit: 'question_run',
    request_id: job.request_id,
    task_id: questionTask.id,
    run_id: job.run_id!,
    stage,
    candidate_hash: candidate.candidate_hash,
    input_hash: candidate.snapshot.input_hash,
    outcome_unknown: false,
    agent_id: job.agent_id,
    call_id: job.call_id,
    result: job.result,
    question: questionRecord(stage === 'answer' ? 'answered' : 'pending'),
  }
  return {
    run: {
      id: job.run_id!,
      task_id: questionTask.id,
      status: 'succeeded',
      created_at: '2026-11-30T00:00:00Z',
      source_run_id:
        stage === 'initial' ? null : candidate.snapshot.reply!.source_run_id,
      config: {
        max_calls: 1,
        parallel: 1,
        coordinator_model: questionModel.id,
        researcher_model: questionModel.id,
        reviewer_model: questionModel.id,
      },
      context: {
        mode: 'question-worker-v1',
        question_run: {
          stage,
          config: candidate.config,
          snapshot: candidate.snapshot,
          candidate_hash: candidate.candidate_hash,
        },
        models: {
          [questionModel.id]: {
            id: questionModel.id,
            name: questionModel.name,
            kind: questionModel.kind,
            endpoint: questionModel.endpoint,
            model: questionModel.model,
            key_env: questionModel.key_env,
          },
        },
        evidence: [],
      },
    },
    task: structuredClone(questionTask),
    project: structuredClone(questionProject),
    agents: [
      {
        id: job.agent_id!,
        run_id: job.run_id!,
        role: 'researcher',
        title: candidate.config.title,
        objective: candidate.config.objective,
        status: 'succeeded',
        model_id: questionModel.id,
      },
    ],
    calls: [
      {
        id: job.call_id!,
        run_id: job.run_id!,
        agent_id: job.agent_id!,
        model_id: questionModel.id,
        requested_model: questionModel.model,
        status: 'succeeded',
        attempt: 1,
        duration_ms: 12,
        input_tokens: null,
        output_tokens: 20,
        error_detail: {},
      },
    ],
    artifacts:
      stage === 'initial'
        ? []
        : [
            {
              id: 'artifact-answer',
              run_id: job.run_id!,
              agent_id: job.agent_id!,
              kind: 'report',
              title: candidate.config.title,
              content: 'A verified report.',
              decision: 'pending',
              created_at: '2026-11-30T00:01:02Z',
            },
          ],
    events: [],
    retry_runs: [],
    execution: {
      schema_version: 3,
      harness: { id: 'question-worker-v1', version: 1 },
      actions: {
        pause: 'unsupported',
        cancel: 'local_request',
        resume: 'unsupported',
        close: 'unsupported',
      },
      tool_scope: 'none',
      models: [
        {
          model_id: questionModel.id,
          provider: questionModel.kind,
          invocation: 'text',
        },
      ],
    },
    question_run: projection,
    harness: { stages: [], parallel_limit: 1 },
  }
}
