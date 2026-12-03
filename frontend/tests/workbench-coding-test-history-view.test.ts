import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CodingTestHistory } from '../src/workbench/CodingTestHistory'
import { codingTestHistory } from '../src/workbench/coding-test-history'
import { testHistoryDetail } from './coding-test-history-fixture'

const state = vi.hoisted(() => ({ buttons: [] as any[] }))
vi.mock('../src/components/ui', () => ({
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppButton: (props: any) => {
    state.buttons.push(props)
    return createElement('button', { 'aria-label': props.label }, props.label)
  },
}))
vi.mock('../src/components/ui/DataTable', () => ({
  AppDataTable: (props: any) =>
    createElement(
      'table',
      { 'aria-label': props.label },
      createElement(
        'tbody',
        null,
        props.rows.map((row: any) =>
          createElement(
            'tr',
            { key: row.id },
            props.columns.map((column: any) =>
              createElement('td', { key: column.key }, column.render(row)),
            ),
          ),
        ),
      ),
    ),
}))
const t = (_zh: string, en: string) => en
beforeEach(() => {
  state.buttons = []
})
describe('actual test history surface', () => {
  it('renders individual receipts and exact evidence actions without a summed test metric', () => {
    const history = codingTestHistory(testHistoryDetail())!
    const onArtifact = vi.fn()
    const html = renderToStaticMarkup(
      createElement(CodingTestHistory, {
        history,
        invalid: false,
        onArtifact,
        t,
      }),
    )
    expect(html).toContain('Actual test history')
    expect(html).toContain('Original baseline')
    expect(html).toContain('Validation · 1')
    expect(html).toContain('122 ms')
    expect(html).toContain('Passed')
    expect(state.buttons).toHaveLength(3)
    state.buttons[1].onClick()
    expect(onArtifact).toHaveBeenCalledWith('test-artifact-1')
    expect(html).not.toContain('6 tests')
  })
  it('keeps active counts unknown and withholds an evidence action until a result exists', () => {
    const detail = testHistoryDetail()
    detail.run.status = 'running'
    detail.agents = [detail.agents[0]]
    detail.agents[0].status = 'running'
    detail.artifacts = []
    const html = renderToStaticMarkup(
      createElement(CodingTestHistory, {
        history: codingTestHistory(detail),
        invalid: false,
        onArtifact: vi.fn(),
        t,
      }),
    )
    expect(html).toContain('Testing')
    expect(html.match(/Unknown/g)?.length).toBe(6)
    expect(state.buttons).toHaveLength(0)
  })
  it('shows unavailable count diagnostics for a missing receipt instead of default zero', () => {
    const detail = testHistoryDetail()
    detail.agents = [detail.agents[0]]
    detail.artifacts = [detail.artifacts[0]]
    const result = JSON.parse(detail.artifacts[0].content)
    detail.artifacts[0].content = JSON.stringify({
      ...result,
      receipt: null,
      tests_run: 0,
    })
    const html = renderToStaticMarkup(
      createElement(CodingTestHistory, {
        history: codingTestHistory(detail),
        invalid: false,
        onArtifact: vi.fn(),
        t,
      }),
    )
    expect(html).toContain('Unverified tests')
    expect(html.match(/Unknown/g)?.length).toBe(4)
    expect(html).toContain('120 ms')
    expect(state.buttons).toHaveLength(1)
  })
  it('never renders malformed history as an empty or successful result', () => {
    const html = renderToStaticMarkup(
      createElement(CodingTestHistory, {
        invalid: true,
        onArtifact: vi.fn(),
        t,
      }),
    )
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('No test attempts recorded')
    expect(html).not.toContain('Passed')
  })
  it('renders a genuine pre-execution empty state without a table or fake test count', () => {
    const html = renderToStaticMarkup(
      createElement(CodingTestHistory, {
        history: { runId: 'run-a', baseline: 'original', rows: [] },
        invalid: false,
        onArtifact: vi.fn(),
        t,
      }),
    )
    expect(html).toContain('No test attempts recorded')
    expect(html).not.toContain('<table')
    expect(state.buttons).toHaveLength(0)
  })
})
