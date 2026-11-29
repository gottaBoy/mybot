import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RunWorkspace } from '../src/workbench/RunWorkspace'
import { piRunDetail } from './pi-tools-fixture'
const m = vi.hoisted(() => ({
  detail: undefined as any,
  state: 0,
  buttons: [] as any[],
}))
vi.mock('react', async () => ({
  ...(await vi.importActual<typeof import('react')>('react')),
  useState: (initial: any) => [
    m.state++ === 0
      ? m.detail
      : typeof initial === 'function'
        ? initial()
        : initial,
    vi.fn(),
  ],
  useEffect: () => {},
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', null, props.label)
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppSelect: () => null,
  AppCheckbox: () => null,
  AppDialog: (props: any) => createElement('section', null, props.children),
}))
vi.mock('../src/components/ui/Avatars', () => ({ AppAvatarGroup: () => null }))
vi.mock('../src/components/ui/Markdown', () => ({ AppMarkdown: () => null }))
function render(runId = 'run-pi', expectedTaskId = 'task-pi') {
  m.state = 0
  m.buttons = []
  return renderToStaticMarkup(
    createElement(RunWorkspace, {
      runId,
      expectedTaskId,
      t: (_zh, en) => en,
      locale: 'en',
      legacyUrl: '/classic',
    }),
  )
}
beforeEach(() => {
  m.detail = piRunDetail()
})
describe('Pi Run controls and report evidence', () => {
  it.each([
    'queued',
    'running',
    'interrupted',
    'failed',
    'succeeded',
    'canceled',
  ])('exposes no pause/resume/retry for %s', (status) => {
    m.detail.run.status = status
    const html = render()
    expect(
      m.buttons.some((button) =>
        /Pause|Resume|Retry & resources|Recovery request history|Classic: retry/.test(
          button.label,
        ),
      ),
    ).toBe(false)
    expect(m.buttons.some((button) => button.label === 'Cancel')).toBe(
      ['queued', 'running', 'interrupted'].includes(status),
    )
    expect(html).toContain('Pi tool research facts')
    expect(html).toContain('No artifact')
  })
  it.each(['run', 'task'])(
    'hides previous private Run content and controls on stale %s selection',
    (identity) => {
      const html = render(
        identity === 'run' ? 'other-run' : 'run-pi',
        identity === 'task' ? 'other-task' : 'task-pi',
      )
      expect(html).not.toContain('Pi tool research facts')
      expect(m.buttons.some((button) => button.label === 'Cancel')).toBe(false)
    },
  )
})
