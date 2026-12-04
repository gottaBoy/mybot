import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RunObservability } from '../src/workbench/RunObservability'
import { observationDetail } from './run-observability-fixture'

const runtime = vi.hoisted(() => ({
  cells: [] as any[], cursor: 0, buttons: [] as any[], segments: [] as any[],
}))
vi.mock('react', async () => ({
  ...(await vi.importActual('react')),
  useState: (value: unknown) => {
    const i = runtime.cursor++
    runtime.cells[i] ??= { value }
    return [runtime.cells[i].value, (next: unknown) => { runtime.cells[i].value = next }]
  },
  useRef: (value: unknown) => {
    const i = runtime.cursor++
    runtime.cells[i] ??= { current: value }
    return runtime.cells[i]
  },
}))
vi.mock('../src/components/ui', () => ({
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppButton: (props: any) => {
    runtime.buttons.push(props)
    return createElement('button', { 'aria-label': props.label }, props.children ?? props.label)
  },
  AppSegments: (props: any) => {
    runtime.segments.push(props)
    return createElement('div', { 'aria-label': props.label }, props.value)
  },
}))
vi.mock('../src/components/ui/DataTable', () => ({
  AppDataTable: (props: any) => createElement('table', { 'aria-label': props.label },
    props.rows.length ? createElement('tbody', null, props.rows.map((row: any) =>
      createElement('tr', { key: row.id }, props.columns.map((col: any) =>
        createElement('td', { key: col.key }, col.render(row)),
      )),
    )) : createElement('caption', null, props.empty)),
}))
const t = (_zh: string, en: string) => en
beforeEach(() => { runtime.cells = []; runtime.cursor = 0 })
function render(detail = observationDetail(), onCall = vi.fn()) {
  runtime.cursor = 0; runtime.buttons = []; runtime.segments = []
  return renderToStaticMarkup(createElement(RunObservability, { detail, onCall, t }))
}
const button = (label: string) => runtime.buttons.find((item) => item.label === label)!

describe('Run usage and drilldown surface', () => {
  it('shows known totals, coverage, cache subsets and unknown cost without prices or fake wall time', () => {
    const html = render()
    expect(html).toContain('125')
    expect(html).toContain('Reported 2/3')
    expect(html).toContain('Cache read / write (included in input)')
    expect(html).toContain('Recorded Call time sum')
    expect(html).toContain('No pricing snapshot')
    expect(html).not.toContain('PRIVATE')
    expect(html).not.toContain('wall time')
    expect(button('Inspect call call-0')).toBeDefined()
  })
  it('filters the exact Agent, changes dimension and clears selection', () => {
    render()
    button('Inspect calls: Research 1').onClick()
    let html = render()
    expect(html).toContain('Research 1 · 2')
    expect(button('Inspect call call-2')).toBeUndefined()
    runtime.segments[0].onChange('models')
    html = render()
    expect(html).toContain('frozen-model')
    expect(html).toContain('Research 1 · 2')
    button('Clear call filter').onClick()
    expect(render()).toContain('All calls · 3')
  })
  it('shows zero local Calls for a reused Agent without fabricating consumed tokens', () => {
    render()
    button('Inspect calls: Research 3').onClick()
    const html = render()
    expect(html).toContain('Research 3 · 0')
    expect(html).toContain('No model calls')
    expect(button('Inspect call call-0')).toBeUndefined()
  })
  it('keeps a disappeared group unavailable until explicit clearing', () => {
    render()
    button('Inspect calls: Research 3').onClick()
    const detail = observationDetail()
    detail.agents.pop()
    expect(render(detail)).toContain('The selected source is no longer available.')
    expect(button('Inspect call call-0')).toBeUndefined()
    button('Clear call filter').onClick()
    expect(render(detail)).toContain('All calls · 3')
  })
  it('blocks old group and Call callbacks after switching Run or receiving corrupt facts', () => {
    const onCall = vi.fn()
    render(observationDetail(), onCall)
    const oldCall = button('Inspect call call-0'), oldGroup = button('Inspect calls: Research 1')
    const next = observationDetail()
    next.run.id = 'other-run'
    next.calls.forEach((call) => { call.run_id = 'other-run' })
    next.agents.forEach((agent) => { agent.run_id = 'other-run' })
    render(next, onCall)
    oldCall.onClick(); oldGroup.onClick()
    expect(onCall).not.toHaveBeenCalled()
    expect(render(next)).toContain('All calls · 3')
    const broken = observationDetail()
    broken.calls[0].input_tokens = -1
    const html = render(broken)
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('All calls')
    oldCall.onClick(); oldGroup.onClick()
    expect(onCall).not.toHaveBeenCalled()
  })
  it('opens the exact current Call and blocks a removed Call callback', () => {
    const onCall = vi.fn(), detail = observationDetail()
    render(detail, onCall)
    const open = button('Inspect call call-0')
    open.onClick()
    expect(onCall).toHaveBeenCalledWith('call-0')
    onCall.mockClear()
    detail.calls.shift()
    render(detail, onCall)
    open.onClick()
    expect(onCall).not.toHaveBeenCalled()
  })
  it('renders a real empty pre-execution state with unknown metrics', () => {
    const detail = observationDetail()
    detail.calls = []; detail.agents = []
    const html = render(detail)
    expect(html).toContain('No model calls')
    expect(html).toContain('All calls · 0')
    expect(html).toContain('Unknown')
    expect(html).toContain('Reported 0/0')
  })
})
