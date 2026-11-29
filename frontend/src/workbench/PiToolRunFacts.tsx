import type { RunDetail } from './api'
import type { Copy } from './state'
import {
  parsePiToolAudit,
  recordedPiToolCandidate,
  type PiToolAudit,
  type PiToolCandidate,
} from './pi-tools'
import { PiToolCandidateFacts } from './PiToolCandidateFacts'
import { parseTaskPlanScope, sameTaskPlanScope } from './task-plan-scope'

export function piToolRunFacts(detail: RunDetail):
  | {
      candidate: PiToolCandidate
      audit: Array<{
        id: string
        seq: number
        kind: string
        value: PiToolAudit
      }>
    }
  | undefined {
  const candidate = recordedPiToolCandidate(detail.run.context, detail.task.id)
  if (!candidate) return undefined
  const config = detail.run.config as Record<string, unknown>
  if (
    detail.run.context.hash !== candidate.candidate_hash ||
    detail.run.task_id !== detail.task.id ||
    Object.keys(candidate.config).some(
      (key) =>
        JSON.stringify(config[key]) !==
        JSON.stringify(candidate.config[key as keyof typeof candidate.config]),
    ) ||
    !Array.isArray(detail.run.context.evidence) ||
    detail.run.context.evidence.length !== candidate.snapshot.files.length ||
    detail.run.context.evidence.some(
      (file, index) =>
        !file ||
        Object.keys(file).length !== 2 ||
        file.path !== candidate.snapshot.files[index].path ||
        file.bytes !== candidate.snapshot.files[index].bytes,
    ) ||
    !sameTaskPlanScope(
      candidate.snapshot.task_plan_scope,
      Object.hasOwn(detail.run.context, 'task_plan_scope')
        ? parseTaskPlanScope(detail.run.context.task_plan_scope, detail.task.id)
        : undefined,
    )
  )
    throw new Error('pi_tool_run_identity_invalid')
  const calls = detail.calls.map((call) => call.id)
  const audit = detail.events
    .filter((event) => event.kind.startsWith('pi_tool.'))
    .map((event) => ({
      id: event.id,
      seq: event.seq,
      kind: event.kind,
      value: parsePiToolAudit(
        event.payload,
        event.kind,
        candidate.candidate_hash,
        calls,
      ),
    }))
  const started = new Map<number, PiToolAudit>()
  const completed = new Set<number>()
  let ordinal = 0
  let lastEvent = -1
  let resultBytes = 0
  let snapshotHash: string | undefined
  for (const event of audit) {
    const value = event.value
    if (
      event.seq <= lastEvent ||
      (snapshotHash && value.snapshot_hash !== snapshotHash)
    )
      throw new Error('pi_tool_audit_sequence_invalid')
    lastEvent = event.seq
    snapshotHash = value.snapshot_hash
    if (event.kind === 'pi_tool.started') {
      if (value.sequence !== ordinal + 1)
        throw new Error('pi_tool_audit_sequence_invalid')
      ordinal = value.sequence
      started.set(value.sequence, value)
    } else {
      const source = started.get(value.sequence)
      if (
        !source ||
        completed.has(value.sequence) ||
        ['call_id', 'tool_call_id', 'tool_name', 'arguments_sha256'].some(
          (key) =>
            source[key as keyof PiToolAudit] !==
            value[key as keyof PiToolAudit],
        )
      )
        throw new Error('pi_tool_audit_sequence_invalid')
      completed.add(value.sequence)
      resultBytes += value.output_bytes
    }
  }
  if (
    ordinal > candidate.config.max_tool_calls + 1 ||
    resultBytes > candidate.config.max_tool_result_bytes
  )
    throw new Error('pi_tool_audit_budget_invalid')
  return { candidate, audit }
}

export function PiToolRunFacts({ detail, t }: { detail: RunDetail; t: Copy }) {
  const facts = piToolRunFacts(detail)
  if (!facts) return null
  return (
    <section className="wb-pi-tool-audit" data-testid="pi-tool-run-facts">
      <h3>{t('Pi只读工具研究凭据', 'Pi tool research facts')}</h3>
      <PiToolCandidateFacts candidate={facts.candidate} t={t} />
      <h3>{t('工具安全审计', 'Safe tool audit')}</h3>
      {facts.audit.length ? (
        <ol>
          {facts.audit.map(({ id, seq, value }) => (
            <li key={id}>
              <code>
                #{seq} · {value.sequence} · {value.tool_name}
              </code>
              <p>
                {value.status} · {value.output_bytes} B
              </p>
              {value.error_code && <code>{value.error_code}</code>}
              <p className="wb-muted">
                {t('调用', 'Call')}: <code>{value.call_id}</code>
              </p>
              <p className="wb-muted">
                SHA-256 <code>{value.arguments_sha256}</code>
              </p>
              <p className="wb-muted">
                {t('文件清单哈希', 'File manifest hash')}:{' '}
                <code>{value.snapshot_hash}</code>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="wb-muted">
          {t('尚无工具事件', 'No tool events recorded')}
        </p>
      )}
    </section>
  )
}
