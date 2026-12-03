import type { RunDetail } from './api'
import {
  codingObject,
  parseCodingTest,
  recordedCodingCandidate,
  type CodingTest,
} from './coding'
import type { Copy } from './state'

export type CodingTestState =
  | 'pending'
  | 'running'
  | 'awaiting_evidence'
  | 'unavailable'
  | 'canceled'
  | 'interrupted'
  | 'passed'
  | 'failed'
  | 'timed_out'
  | 'output_limit'
  | 'unverified'

export type CodingTestAttempt = {
  id: string
  round: number
  state: CodingTestState
  artifactId?: string
  result?: CodingTest
}

export type CodingTestHistory = {
  runId: string
  baseline: 'original' | 'checkpoint' | 'reconciled'
  rows: CodingTestAttempt[]
}

export function codingTestStateLabel(state: CodingTestState, t: Copy) {
  const labels: Record<CodingTestState, [string, string]> = {
    pending: ['等待测试', 'Pending tests'],
    running: ['测试中', 'Testing'],
    awaiting_evidence: ['等待测试证据', 'Awaiting test evidence'],
    unavailable: ['测试证据缺失', 'Test evidence unavailable'],
    canceled: ['测试已取消', 'Tests canceled'],
    interrupted: ['测试已中断', 'Tests interrupted'],
    passed: ['通过', 'Passed'],
    failed: ['未通过', 'Did not pass'],
    timed_out: ['测试超时', 'Test timeout'],
    output_limit: ['输出达到上限', 'Output limit reached'],
    unverified: ['测试尚未验证', 'Unverified tests'],
  }
  return t(...labels[state])
}

export function codingTestAttemptLabel(
  round: number,
  baseline: CodingTestHistory['baseline'],
  t: Copy,
) {
  if (round > 0) return t(`修复后测试 · ${round}`, `Validation · ${round}`)
  return baseline === 'reconciled'
    ? t('人工核对后的起点基线', 'Reviewed starting point baseline')
    : baseline === 'checkpoint'
      ? t('继承代码基线', 'Inherited code baseline')
      : t('原始基线', 'Original baseline')
}

function invalid(): never {
  throw new Error('coding_test_history_invalid')
}

function resultState(result: CodingTest): CodingTestState {
  if (result.timed_out) return 'timed_out'
  if (result.truncated) return 'output_limit'
  if (
    !result.receipt ||
    result.tests_run === 0 ||
    result.receipt.skipped === result.tests_run
  )
    return 'unverified'
  return result.passed ? 'passed' : 'failed'
}

export function codingTestHistory(
  detail: RunDetail,
): CodingTestHistory | undefined {
  const candidate = recordedCodingCandidate(detail.run.context, detail.task.id)
  if (!candidate) return undefined
  if (detail.run.task_id !== detail.task.id) invalid()
  const validators = detail.agents.filter((agent) => agent.role === 'validator')
  const records = detail.artifacts.filter(
    (artifact) => artifact.kind === 'test_result',
  )
  if (validators.length > 4 || records.length > 4) invalid()
  const rounds = new Map<number, CodingTestAttempt>()
  const agents = new Map<string, number>()
  const terminal = ['succeeded', 'failed', 'canceled', 'interrupted'].includes(
    detail.run.status,
  )
  for (const agent of validators) {
    if (
      agent.run_id !== detail.run.id ||
      !agent.step_key ||
      !/^test-[0-3]$/.test(agent.step_key) ||
      agent.model_id !== `system:${candidate.snapshot.profile}` ||
      agent.source_agent_id ||
      ![
        'pending',
        'running',
        'succeeded',
        'failed',
        'canceled',
        'interrupted',
      ].includes(agent.status) ||
      agents.has(agent.id)
    )
      invalid()
    const round = Number(agent.step_key.at(-1))
    if (round > candidate.config.max_rounds || rounds.has(round)) invalid()
    agents.set(agent.id, round)
    const state: CodingTestState =
      agent.status === 'pending'
        ? terminal
          ? 'unavailable'
          : 'pending'
        : agent.status === 'running'
          ? terminal
            ? 'unavailable'
            : 'running'
          : agent.status === 'canceled'
            ? 'canceled'
            : agent.status === 'interrupted'
              ? 'interrupted'
              : terminal
                ? 'unavailable'
                : 'awaiting_evidence'
    rounds.set(round, { id: agent.id, round, state })
  }
  const ids = new Set<string>()
  for (const artifact of records) {
    if (artifact.run_id !== detail.run.id || ids.has(artifact.id)) invalid()
    ids.add(artifact.id)
    const result = parseCodingTest(artifact.content)
    const round = agents.get(artifact.agent_id)
    const row = round === undefined ? undefined : rounds.get(round)
    const agent = validators.find((item) => item.id === artifact.agent_id)
    if (
      !row ||
      !agent ||
      row.artifactId ||
      result.round !== round ||
      result.profile !== candidate.snapshot.profile ||
      JSON.stringify(result.test_files) !==
        JSON.stringify(candidate.config.tests) ||
      result.command.length !== (result.profile === 'node-test' ? 8 : 6) ||
      result.command[1] !== '-I' ||
      result.command[2] !== '-B' ||
      agent.status !== (result.passed ? 'succeeded' : 'failed')
    )
      invalid()
    let selection: unknown
    try {
      selection = JSON.parse(result.command.at(-1)!)
    } catch {
      invalid()
    }
    if (result.profile === 'python-unittest') {
      if (JSON.stringify(selection) !== JSON.stringify(candidate.config.tests))
        invalid()
    } else if (
      !codingObject(selection, ['profile', 'test_files']) ||
      selection.profile !== result.profile ||
      JSON.stringify(selection.test_files) !==
        JSON.stringify(candidate.config.tests)
    )
      invalid()
    row.result = result
    row.artifactId = artifact.id
    row.state = resultState(result)
  }
  const rows = [...rounds.values()].sort((a, b) => a.round - b.round)
  if (rows.some((row, index) => row.round !== index)) invalid()
  return {
    runId: detail.run.id,
    baseline: candidate.snapshot.reconciliation
      ? 'reconciled'
      : candidate.snapshot.continuation
        ? 'checkpoint'
        : 'original',
    rows,
  }
}
