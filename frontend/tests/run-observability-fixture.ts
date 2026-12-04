import type { RunDetail } from '../src/workbench/api'
import { executionDetail } from './execution-fixture'

export function observationDetail(): RunDetail {
  const detail = executionDetail()
  detail.agents = ['agent-a', 'agent-b', 'agent-reused'].map((id, index) => ({
    id, run_id: detail.run.id, role: 'researcher', title: `Research ${index + 1}`,
    objective: 'PRIVATE OBJECTIVE', status: 'succeeded', model_id: 'model-a',
    ...(index === 2 ? { source_agent_id: 'source-agent' } : {}),
  }))
  detail.calls = [0, 1, 2].map((index) => ({
    id: `call-${index}`, run_id: detail.run.id,
    agent_id: index === 2 ? 'agent-b' : 'agent-a',
    model_id: 'model-a', requested_model: 'frozen-model', status: 'succeeded',
    attempt: index + 1, input_tokens: index === 0 ? 100 : index === 1 ? 0 : null,
    output_tokens: index === 0 ? 20 : index === 1 ? 0 : 5,
    duration_ms: index === 0 ? 2000 : index === 1 ? 0 : null,
    error_detail: index === 0 ? {
      native_input_tokens: 20, cache_read_tokens: 70, cache_write_tokens: 10,
      cache_tokens_are_input_subset: true, secret: 'PRIVATE DIAGNOSTIC',
    } : {},
  }))
  return detail
}
