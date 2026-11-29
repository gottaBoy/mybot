import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PiToolRunFacts, piToolRunFacts } from '../src/workbench/PiToolRunFacts'
import { piAudit, piRunDetail } from './pi-tools-fixture'

vi.mock('../src/components/ui', () => ({
  AppBadge: (props: any) => createElement('span', null, props.children),
}))
const withEvents = () => {
  const detail = piRunDetail()
  detail.calls = [
    {
      id: 'call-pi',
      agent_id: 'agent-pi',
      requested_model: 'model-pi',
      status: 'succeeded',
      attempt: 1,
      duration_ms: 1,
      input_tokens: null,
      output_tokens: null,
      error_detail: {},
    },
  ]
  detail.events = ['pi_tool.started', 'pi_tool.completed'].map(
    (kind, index) => ({
      id: `event-${index}`,
      seq: index + 1,
      kind,
      actor: 'system',
      created_at: '2026-11-29T00:00:00Z',
      payload: piAudit(kind),
    }),
  )
  return detail
}
describe('Pi Run facts public-only read evidence', () => {
  it('shows metadata, hashes, safe tool sequence/status/bytes and no success claim', () => {
    const detail = withEvents()
    const html = renderToStaticMarkup(
      createElement(PiToolRunFacts, {
        detail,
        t: (_zh, en) => en,
      }),
    )
    expect(html).toContain('a'.repeat(64))
    expect(html).toContain('f'.repeat(64))
    expect(html).toContain('read_selected_file')
    expect(html).toContain('started')
    expect(html).toContain('40 B')
    expect(html).not.toContain('Research succeeded')
    expect(detail.artifacts).toEqual([])
  })
  it.each(['arguments', 'content', 'prompt', 'error', 'source_files'])(
    'rejects private or extra audit field %s',
    (key) => {
      const detail = withEvents()
      detail.events[0].payload[key] = 'private body'
      expect(() => piToolRunFacts(detail)).toThrow()
    },
  )
  it.each([
    (detail: any) => {
      detail.run.context.hash = 'b'.repeat(64)
    },
    (detail: any) => {
      detail.run.config.max_calls = 8
    },
    (detail: any) => {
      detail.run.config.max_output_tokens = 8192
    },
    (detail: any) => {
      detail.run.context.evidence[0].bytes = 41
    },
    (detail: any) => {
      detail.run.context.evidence[0].content = 'private body'
    },
    (detail: any) => {
      detail.run.task_id = 'wrong-task'
    },
    (detail: any) => {
      detail.events[0].payload.candidate_hash = 'b'.repeat(64)
    },
    (detail: any) => {
      detail.events[0].payload.call_id = 'wrong-call'
    },
    (detail: any) => {
      detail.events[0].payload.status = 'succeeded'
    },
    (detail: any) => {
      detail.events[1].payload.output_bytes = -1
    },
    (detail: any) => {
      detail.events[1].payload.sequence = 2
    },
    (detail: any) => {
      detail.events[1].payload.tool_call_id = 'wrong-tool-call'
    },
    (detail: any) => {
      detail.events[1].payload.arguments_sha256 = 'b'.repeat(64)
    },
    (detail: any) => {
      detail.events[1].payload.snapshot_hash = 'b'.repeat(64)
    },
    (detail: any) => {
      detail.events[1].payload.error_code = 'private error message'
    },
    (detail: any) => {
      detail.events[1].kind = 'pi_tool.arbitrary'
    },
  ])('rejects malformed and cross-linked safe evidence #%#', (change) => {
    const detail = withEvents()
    change(detail)
    expect(() => piToolRunFacts(detail)).toThrow()
  })
  it('retains an interrupted started tool with no completion or final report', () => {
    const detail = withEvents()
    detail.events.pop()
    expect(piToolRunFacts(detail)?.audit).toHaveLength(1)
  })
  it('displays safe rejected tool names without interpreting them as tools', () => {
    const detail = withEvents()
    detail.events.forEach((event) => {
      event.payload.tool_name = 'shell'
    })
    detail.events[1].payload = {
      ...detail.events[1].payload,
      status: 'rejected',
      output_bytes: 0,
      error_code: 'pi_tool_not_allowed',
    }
    expect(piToolRunFacts(detail)?.audit[1].value.error_code).toBe(
      'pi_tool_not_allowed',
    )
  })
})
