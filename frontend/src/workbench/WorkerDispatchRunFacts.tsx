import type { RunDetail } from './api'
import type { Copy } from './state'
import { AppButton } from '../components/ui'
import {
  parseWorkerDispatchCandidate,
  parseWorkerDispatchRunProjection,
  type WorkerDispatchCandidate,
  type WorkerDispatchRunProjection,
} from './worker-dispatch'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('worker_dispatch_context_invalid')
  return value as Record<string, unknown>
}

export function recordedWorkerDispatchCandidate(
  context: { mode?: string; worker_dispatch?: unknown },
  taskId: string,
): WorkerDispatchCandidate | undefined {
  if (context.mode !== 'bounded-workers-v1') {
    if (Object.hasOwn(context, 'worker_dispatch'))
      throw new Error('worker_dispatch_context_invalid')
    return undefined
  }
  const value = object(context.worker_dispatch)
  if (!Object.hasOwn(value, 'candidate_hash') ||
      !Object.hasOwn(value, 'config') ||
      !Object.hasOwn(value, 'snapshot'))
    throw new Error('worker_dispatch_context_invalid')
  return parseWorkerDispatchCandidate(
    {
      schema_version: 1,
      unit: 'worker_dispatch_candidate',
      task_id: taskId,
      candidate_hash: value.candidate_hash,
      config: value.config,
      snapshot: value.snapshot,
    },
    taskId,
  )
}

export function workerDispatchRunFacts(
  detail: RunDetail,
): {
  candidate: WorkerDispatchCandidate
  dispatch: WorkerDispatchRunProjection
} {
  if (detail.run.context.mode !== 'bounded-workers-v1')
    throw new Error('worker_dispatch_mode_invalid')
  const candidate = recordedWorkerDispatchCandidate(
    detail.run.context,
    detail.task.id,
  )
  if (!candidate) throw new Error('worker_dispatch_candidate_missing')
  if (!Object.hasOwn(detail, 'worker_dispatch'))
    throw new Error('worker_dispatch_projection_missing')
  const dispatch = parseWorkerDispatchRunProjection(
    detail.worker_dispatch,
    detail.task.id,
    detail.run.id,
    candidate,
  )
  if (
    dispatch.candidate_hash !== candidate.candidate_hash ||
    detail.run.task_id !== detail.task.id
  )
    throw new Error('worker_dispatch_identity_invalid')
  const agentIds = new Set(detail.agents.map((agent) => agent.id))
  const callIds = new Set(detail.calls.map((call) => call.id))
  const artifactIds = new Set(detail.artifacts.map((artifact) => artifact.id))
  for (const worker of dispatch.workers) {
    const snapshot = candidate.snapshot.workers.find(
      (item) => item.key === worker.worker_key,
    )
    if (!snapshot || worker.model_id !== snapshot.model.id)
      throw new Error('worker_dispatch_worker_model_invalid')
    let agent:
      | (typeof detail.agents)[number]
      | undefined
    if (worker.agent_id !== null) {
      agent = detail.agents.find((item) => item.id === worker.agent_id)
      if (
        !agent ||
        agent.run_id !== detail.run.id ||
        agent.model_id !== snapshot.model.id
      )
        throw new Error('worker_dispatch_agent_identity_invalid')
    }
    if (
      worker.agent_id !== null &&
      !agentIds.has(worker.agent_id)
    )
      throw new Error('worker_dispatch_agent_invalid')
    if (worker.call_id !== null && !callIds.has(worker.call_id))
      throw new Error('worker_dispatch_call_invalid')
    if (worker.artifact_id !== null && !artifactIds.has(worker.artifact_id))
      throw new Error('worker_dispatch_artifact_invalid')
    if (
      worker.agent_id === null &&
      (worker.call_id !== null || worker.artifact_id !== null)
    )
      throw new Error('worker_dispatch_agent_missing')
    if (worker.call_id !== null) {
      const call = detail.calls.find((item) => item.id === worker.call_id)
      if (
        !call ||
        call.run_id !== detail.run.id ||
        call.agent_id !== worker.agent_id ||
        call.model_id !== snapshot.model.id ||
        call.requested_model !== snapshot.model.model ||
        call.attempt !== 1
      )
        throw new Error('worker_dispatch_call_identity_invalid')
    }
    if (worker.artifact_id !== null) {
      const artifact = detail.artifacts.find(
        (item) => item.id === worker.artifact_id,
      )
      if (
        !artifact ||
        artifact.run_id !== detail.run.id ||
        artifact.agent_id !== worker.agent_id ||
        artifact.kind !== 'report' ||
        artifact.title !== snapshot.title
      )
        throw new Error('worker_dispatch_artifact_identity_invalid')
    }
  }
  return { candidate, dispatch }
}

export function WorkerDispatchRunFacts({
  detail,
  t,
  onCall,
  onArtifact,
}: {
  detail: RunDetail
  t: Copy
  onCall?: (id: string) => void
  onArtifact?: (id: string) => void
}) {
  const { candidate, dispatch } = workerDispatchRunFacts(detail)
  return (
    <section data-testid="worker-dispatch-run-facts">
      <h3>{t('Worker 派发凭据', 'Worker dispatch facts')}</h3>
      <p>
        {t('请求', 'Request')}: <code>{dispatch.request_id}</code>
      </p>
      <p>
        {t('候选哈希', 'Candidate hash')}: <code>{dispatch.candidate_hash}</code>
      </p>
      {candidate.snapshot.workers.map((worker) => {
        const attempt = dispatch.workers.find(
          (item) => item.worker_key === worker.key,
        )
        if (!attempt) return null
        return (
          <article key={worker.key} className="wb-disclosure">
            <strong>{worker.title}</strong>
            <p>{worker.objective}</p>
            <p>
              <code>{worker.model.id}</code> · {worker.files.length}{' '}
              {t('份冻结文件', 'frozen files')}
            </p>
            <p>
              {attempt.status} · {attempt.outcome_unknown
                ? t('结果未知', 'Outcome unknown')
                : t('结果已记录', 'Outcome recorded')}
            </p>
            {attempt.call_id && (
              <p>
                {t('调用', 'Call')}: <code>{attempt.call_id}</code>{' '}
                {onCall && (
                  <AppButton
                    label={t('打开调用', 'Open call')}
                    size="sm"
                    tone="ghost"
                    onClick={() => onCall(attempt.call_id!)}
                  />
                )}
              </p>
            )}
            {attempt.artifact_id && (
              <p>
                {t('报告', 'Report')}: <code>{attempt.artifact_id}</code>{' '}
                {onArtifact && (
                  <AppButton
                    label={t('打开报告', 'Open report')}
                    size="sm"
                    tone="ghost"
                    onClick={() => onArtifact(attempt.artifact_id!)}
                  />
                )}
              </p>
            )}
            {attempt.error && <code className="wb-wrap">{attempt.error}</code>}
          </article>
        )
      })}
    </section>
  )
}
