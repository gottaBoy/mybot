import { createHash } from 'node:crypto'
import type { RunDetail } from '../src/workbench/api'
import type {
  DispatchAttempt,
  DispatchQuestion,
  DispatchReport,
  QuestionDispatchCandidate,
  QuestionDispatchGroup,
  QuestionDispatchJob,
} from '../src/workbench/question-dispatch'
import {
  questionModel,
  questionProject,
  questionTask,
} from './question-test-data'

export { questionModel, questionProject, questionTask }
export const stamp = '2026-11-30T00:00:00Z'
export const workerKeys = ['researcher', 'reviewer']
export const reportBody = (index: number) =>
  `Verified worker ${index + 1} report.`
export function dispatchQuestion(
  index = 0,
  state: DispatchQuestion['state'] = 'pending',
): DispatchQuestion {
  return {
    schema_version: 1,
    unit: 'dispatch_question',
    id: `question-${index}`,
    task_id: questionTask.id,
    group_request_id: 'dispatch-initial',
    question_hash: String(index + 1).repeat(64),
    worker_key: workerKeys[index],
    source_run_id: 'run-initial',
    source_attempt_id: `attempt-initial-${index}`,
    source_agent_id: `agent-initial-${index}`,
    source_call_id: `call-initial-${index}`,
    input_hash: String(index + 3).repeat(64),
    model_id: questionModel.id,
    question: `Question from worker ${index + 1}?`,
    reason: `Reason from worker ${index + 1}.`,
    state,
    answer_request_id: state === 'answered' ? `dispatch-answer-${index}` : null,
    answer_run_id: state === 'answered' ? `run-answer-${index}` : null,
    created_at: stamp,
    answered_at: state === 'answered' ? stamp : null,
    dismissed_at: state === 'dismissed' ? stamp : null,
  }
}
export function dispatchCandidate(
  stage: 'initial' | 'answer' = 'initial',
  selected = 0,
): QuestionDispatchCandidate {
  const workers = workerKeys.map((key, index) => ({
    key,
    title: `Worker ${index + 1}`,
    objective: `Independent objective ${index + 1}`,
    model_id: questionModel.id,
    files: ['README.md'],
  }))
  const snapshot = workers.map(({ model_id: _id, ...worker }, index) => ({
    ...worker,
    files: [{ path: 'README.md', bytes: 8, sha256: 'a'.repeat(64) }],
    model: {
      id: questionModel.id,
      name: questionModel.name,
      kind: questionModel.kind,
      endpoint: questionModel.endpoint,
      model: questionModel.model,
    },
    input_hash: String(stage === 'initial' ? index + 3 : selected + 5).repeat(
      64,
    ),
  }))
  const question = dispatchQuestion(selected)
  return {
    schema_version: 1,
    unit: 'question_dispatch_candidate',
    task_id: questionTask.id,
    stage,
    config: {
      workers: stage === 'initial' ? workers : [workers[selected]],
      parallel: stage === 'initial' ? 2 : 1,
      max_output_tokens: 1800,
      call_timeout_seconds: 120,
      minutes: 5,
    },
    snapshot: {
      task: { ...questionTask, created_at: stamp },
      project: {
        id: questionProject.id,
        name: questionProject.name,
        goal: questionProject.goal,
        notes: questionProject.notes,
      },
      workers: stage === 'initial' ? snapshot : [snapshot[selected]],
      reply:
        stage === 'initial'
          ? null
          : {
              question_id: question.id,
              question_hash: question.question_hash,
              group_request_id: question.group_request_id,
              source_run_id: question.source_run_id,
              source_attempt_id: question.source_attempt_id,
              source_agent_id: question.source_agent_id,
              source_call_id: question.source_call_id,
              worker_key: question.worker_key,
              question: question.question,
              reason: question.reason,
              answer: `Explicit answer ${selected + 1}.`,
            },
    },
    candidate_hash:
      stage === 'initial' ? 'b'.repeat(64) : String(selected + 7).repeat(64),
  }
}
export function dispatchAttempt(
  stage: 'initial' | 'answer' = 'initial',
  index = 0,
): DispatchAttempt {
  const candidate = dispatchCandidate(stage, index),
    worker = candidate.snapshot.workers[stage === 'initial' ? index : 0]
  const suffix = stage === 'initial' ? 'initial' : `answer-${index}`
  return {
    id:
      stage === 'initial'
        ? `attempt-initial-${index}`
        : `attempt-answer-${index}`,
    request_id: `dispatch-${suffix}`,
    group_request_id: 'dispatch-initial',
    task_id: questionTask.id,
    run_id: `run-${suffix}`,
    worker_key: worker.key,
    attempt: 1,
    input_hash: worker.input_hash,
    model_id: worker.model.id,
    status: 'succeeded',
    owner_instance_id: 'fixture-instance',
    agent_id: `agent-${suffix}${stage === 'initial' ? `-${index}` : ''}`,
    call_id: `call-${suffix}${stage === 'initial' ? `-${index}` : ''}`,
    result:
      stage === 'initial'
        ? { type: 'question', question_id: `question-${index}` }
        : { type: 'report', artifact_id: `artifact-answer-${index}` },
    error: null,
    outcome_unknown: false,
    created_at: stamp,
    claimed_at: stamp,
    started_at: stamp,
    ended_at: stamp,
  }
}
export function dispatchJob(
  state: QuestionDispatchJob['state'] = 'prepared',
  stage: 'initial' | 'answer' = 'initial',
  selected = 0,
): QuestionDispatchJob {
  const candidate = dispatchCandidate(stage, selected)
  const suffix = stage === 'initial' ? 'initial' : `answer-${selected}`
  return {
    schema_version: 1,
    unit: 'question_dispatch_job',
    request_id: `dispatch-${suffix}`,
    group_request_id: 'dispatch-initial',
    task_id: questionTask.id,
    stage,
    candidate_hash: candidate.candidate_hash,
    state,
    run_id: state === 'applied' ? `run-${suffix}` : null,
    candidate,
    created_at: stamp,
    run:
      state === 'applied'
        ? {
            id: `run-${suffix}`,
            status: 'succeeded',
            error: null,
            outcome_unknown: false,
          }
        : null,
    workers:
      state !== 'applied'
        ? []
        : stage === 'initial'
          ? [dispatchAttempt(stage, 0), dispatchAttempt(stage, 1)]
          : [dispatchAttempt(stage, selected)],
  }
}
export function dispatchDetail(
  stage: 'initial' | 'answer' = 'initial',
  selected = 0,
): RunDetail {
  const job = dispatchJob('applied', stage, selected),
    candidate = job.candidate
  return {
    run: {
      id: job.run_id!,
      task_id: job.task_id,
      status: 'succeeded',
      error: null,
      created_at: stamp,
      source_run_id: stage === 'initial' ? null : 'run-initial',
      config: {
        max_calls: job.workers.length,
        parallel: candidate.config.parallel,
        coordinator_model: questionModel.id,
        researcher_model: questionModel.id,
        reviewer_model: questionModel.id,
        max_output_tokens: 1800,
        call_timeout_seconds: 120,
        minutes: 5,
      },
      context: {
        mode: 'question-workers-v1',
        hash: candidate.candidate_hash,
        question_dispatch: {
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
    agents: job.workers.map((attempt, index) => ({
      id: attempt.agent_id!,
      run_id: job.run_id!,
      role: 'researcher',
      title: candidate.config.workers[index].title,
      objective: candidate.config.workers[index].objective,
      status: 'succeeded',
      model_id: questionModel.id,
      output: null,
      source_agent_id: null,
    })),
    calls: job.workers.map((attempt) => ({
      id: attempt.call_id!,
      run_id: job.run_id!,
      agent_id: attempt.agent_id!,
      model_id: questionModel.id,
      requested_model: questionModel.model,
      status: 'succeeded',
      attempt: 1,
      duration_ms: null,
      input_tokens: null,
      output_tokens: null,
      error: null,
      error_detail: {},
    })),
    artifacts:
      stage === 'initial'
        ? []
        : [
            {
              id: `artifact-answer-${selected}`,
              run_id: job.run_id!,
              agent_id: job.workers[0].agent_id!,
              kind: 'report',
              title: candidate.config.workers[0].title,
              content: reportBody(selected),
              decision: 'pending',
              created_at: stamp,
            },
          ],
    events: [],
    retry_runs: [],
    harness: { stages: [], parallel_limit: 2 },
    execution: {
      schema_version: 4,
      harness: { id: 'question-workers-v1', version: 1 },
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
    question_dispatch: {
      schema_version: 1,
      unit: 'question_dispatch_run',
      request_id: job.request_id,
      group_request_id: job.group_request_id,
      task_id: job.task_id,
      run_id: job.run_id!,
      stage,
      candidate_hash: candidate.candidate_hash,
      outcome_unknown: false,
      workers: job.workers,
    },
  }
}
export function dispatchReport(
  index: number,
  decision: DispatchReport['decision'] = 'pending',
): DispatchReport {
  const attempt = dispatchAttempt('answer', index)
  return {
    artifact_id: `artifact-answer-${index}`,
    run_id: attempt.run_id,
    agent_id: attempt.agent_id!,
    call_id: attempt.call_id!,
    model_id: attempt.model_id,
    input_hash: attempt.input_hash,
    decision,
    bytes: Buffer.byteLength(reportBody(index)),
    sha256: createHash('sha256').update(reportBody(index)).digest('hex'),
  }
}
export function dispatchGroup(
  answered = 0,
  accepted = 0,
): QuestionDispatchGroup {
  return {
    schema_version: 1,
    unit: 'question_dispatch_group',
    request_id: 'dispatch-initial',
    task_id: questionTask.id,
    initial_run_id: 'run-initial',
    candidate_hash: dispatchCandidate().candidate_hash,
    outcome_unknown: false,
    workers: workerKeys.map((key, index) => ({
      key,
      title: `Worker ${index + 1}`,
      initial_attempt_id: `attempt-initial-${index}`,
      initial_status: 'succeeded',
      question: dispatchQuestion(
        index,
        index < answered ? 'answered' : 'pending',
      ),
      report:
        index < answered
          ? dispatchReport(index, index < accepted ? 'accepted' : 'pending')
          : null,
    })),
    pending_questions: 2 - answered,
    active_run_ids: [],
    report_set_hash: 'c'.repeat(64),
    all_reports_present: answered === 2,
    all_reports_accepted: accepted === 2,
  }
}
