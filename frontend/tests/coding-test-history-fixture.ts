import type { RunDetail } from '../src/workbench/api'
import type { CodingCandidate, CodingTest } from '../src/workbench/coding'
import { executionDetail } from './execution-fixture'

export function testHistoryDetail(): RunDetail {
  const detail = executionDetail('coding')
  detail.run.status = 'succeeded'
  const candidate = detail.run.context.coding as CodingCandidate
  delete candidate.config.continuation
  delete candidate.snapshot.continuation
  delete candidate.snapshot.reconciliation
  delete candidate.snapshot.origin_files
  detail.agents = [0, 1, 2].map((round) => ({
    id: `validator-${round}`,
    run_id: detail.run.id,
    role: 'validator',
    step_key: `test-${round}`,
    title: `Actual tests ${round}`,
    objective: 'Run selected immutable tests',
    model_id: 'system:python-unittest',
    status: round === 2 ? 'succeeded' : 'failed',
  }))
  detail.artifacts = [0, 1, 2].map((round) => {
    const result: CodingTest = {
      profile: 'python-unittest',
      command: [
        '/runtime/python',
        '-I',
        '-B',
        '/runtime/test_sandbox.py',
        '/private/copy',
        JSON.stringify(['test_code.py']),
      ],
      round,
      tests_run: 2,
      exit_code: round === 2 ? 0 : 1,
      duration_ms: 120 + round,
      passed: round === 2,
      timed_out: false,
      truncated: false,
      output: `Actual attempt ${round}`,
      test_files: ['test_code.py'],
      receipt: {
        tests_run: 2,
        failures: round === 2 ? 0 : 2 - round,
        errors: 0,
        skipped: 0,
        success: round === 2,
      },
    }
    return {
      id: `test-artifact-${round}`,
      run_id: detail.run.id,
      agent_id: `validator-${round}`,
      title: `Actual tests ${round}`,
      kind: 'test_result',
      content: JSON.stringify(result),
      decision: 'pending',
      created_at: '2026-12-02T00:00:00Z',
    }
  })
  return detail
}
