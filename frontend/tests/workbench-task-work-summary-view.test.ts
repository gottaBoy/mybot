import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskWorkSummary, TaskWorkOptions } from '../src/workbench/TaskWorkSummary'
import { summaryFixture } from './task-work-summary-fixture'
import { workProgress } from '../src/workbench/task-work-summary'

const m = vi.hoisted(() => ({ buttons: [] as any[] }))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => { m.buttons.push(props); return createElement('button',
    { 'aria-label': props.label, disabled: props.disabled }, props.label) },
  AppBadge: (props: any) => createElement('span', null, props.children),
}))
const t = (_zh: string, en: string) => en
beforeEach(() => { m.buttons = [] })
describe('Task current-work surface', () => {
  it.each(workProgress)('renders explicit progress %s with one next step', (progress) => {
    const value = { ...summaryFixture(), progress }
    const html = renderToStaticMarkup(createElement(TaskWorkSummary, {
      value, busy: false, error: false, disabled: false, onAction: vi.fn(), onRetry: vi.fn(), t,
    }))
    expect(html).toContain('Current progress')
    expect(m.buttons.filter((b) => b.tone === 'primary')).toHaveLength(1)
  })
  it('opens the exact supplied action only when current facts are available', () => {
    const value = summaryFixture(), action = vi.fn()
    renderToStaticMarkup(createElement(TaskWorkSummary, {
      value, busy: false, error: false, disabled: false, onAction: action, onRetry: vi.fn(), t,
    }))
    m.buttons[0].onClick()
    expect(action).toHaveBeenCalledWith(value, value.recommended_action)
  })
  it.each([{ busy: true, error: false, disabled: false }, { busy: false, error: true, disabled: false },
    { busy: false, error: false, disabled: true }])('withholds actions during stale/error/blocked reads %j', (state) => {
    const action = vi.fn()
    const html = renderToStaticMarkup(createElement(TaskWorkSummary, {
      value: summaryFixture(), ...state, onAction: action, onRetry: vi.fn(), t,
    }))
    expect(m.buttons[0].disabled).toBe(true)
    m.buttons[0].onClick()
    expect(action).not.toHaveBeenCalled()
    if (state.error) expect(html).toContain('role="alert"')
  })
  it('keeps work options in one collapsed native disclosure, with legacy rendering retained', () => {
    const children = createElement('button', null, 'Existing action')
    const html = renderToStaticMarkup(createElement(TaskWorkOptions, { enabled: true, children, t }))
    expect(html).toContain('<details')
    expect(html).not.toContain('<details open')
    expect(html).toContain('More work options')
    expect(renderToStaticMarkup(createElement(TaskWorkOptions, { enabled: false, children, t }))).toBe('<button>Existing action</button>')
  })
})
