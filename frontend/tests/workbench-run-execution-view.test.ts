import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/workbench/api'
import { RunWorkspace } from '../src/workbench/RunWorkspace'
import { executionDetail, type FixtureMode } from './execution-fixture'

const m = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  effects: [] as any[],
  callbacks: [] as any[],
  pending: [] as (() => void)[],
  state: 0,
  ref: 0,
  effect: 0,
  callback: 0,
  buttons: [] as any[],
  checkboxes: [] as any[],
  recovery: undefined as any,
  api: vi.fn(),
  post: vi.fn(),
}))
vi.mock('react', async () => ({
  ...(await vi.importActual<typeof import('react')>('react')),
  useState: (initial: any) => {
    const i = m.state++
    if (!(i in m.states))
      m.states[i] = typeof initial === 'function' ? initial() : initial
    return [
      m.states[i],
      (next: any) => {
        m.states[i] = typeof next === 'function' ? next(m.states[i]) : next
      },
    ]
  },
  useRef: (initial: any) => (m.refs[m.ref++] ??= { current: initial }),
  useCallback: (fn: any, deps: any[]) => {
    const i = m.callback++,
      previous = m.callbacks[i]
    if (
      !previous ||
      deps.some((value, index) => !Object.is(value, previous.deps[index]))
    )
      m.callbacks[i] = { fn, deps }
    return m.callbacks[i].fn
  },
  useEffect: (fn: any, deps: any[]) => {
    const i = m.effect++,
      previous = m.effects[i]
    if (
      previous &&
      deps.every((value, index) => Object.is(value, previous.deps[index]))
    )
      return
    m.pending.push(() => {
      previous?.cleanup?.()
      m.effects[i] = { deps, cleanup: fn() }
    })
  },
  lazy: () => (props: any) => {
    if ('mode' in props && 'source' in props) m.recovery = props
    return null
  },
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.label)
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppCheckbox: (props: any) => {
    m.checkboxes.push(props)
    return null
  },
  AppSelect: () => null,
  AppDialog: (props: any) => createElement('section', null, props.children),
}))
vi.mock('../src/components/ui/Avatars', () => ({ AppAvatarGroup: () => null }))
vi.mock('../src/components/ui/Markdown', () => ({ AppMarkdown: () => null }))
vi.mock('../src/workbench/api', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/api')>(
    '../src/workbench/api',
  )),
  api: (...args: any[]) => m.api(...args),
  post: (...args: any[]) => m.post(...args),
}))
let props: Parameters<typeof RunWorkspace>[0]
function render() {
  m.state = m.ref = m.effect = m.callback = 0
  m.buttons = []
  m.checkboxes = []
  m.recovery = undefined
  const html = renderToStaticMarkup(createElement(RunWorkspace, props))
  for (const fn of m.pending.splice(0)) fn()
  return html
}
async function settle() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve()
    render()
  }
}
const button = (name: string) => m.buttons.find((item) => item.label === name)
function load(mode: FixtureMode = 'research', status = 'running') {
  const detail = executionDetail(mode)
  detail.run.status = status
  m.api.mockResolvedValue(detail)
  props.runId = detail.run.id
  props.expectedTaskId = detail.task.id
  return detail
}
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.callbacks = []
  m.pending = []
  m.api.mockReset()
  m.post.mockReset().mockResolvedValue({})
  vi.useFakeTimers()
  vi.stubGlobal('window', { setInterval, clearInterval })
  vi.stubGlobal('document', { hidden: false })
  props = {
    runId: 'run-a',
    expectedTaskId: 'task-a',
    t: (_zh, en) => en,
    locale: 'en',
    legacyUrl: '/classic',
    executionContractRequired: true,
  }
  load()
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('RunWorkspace execution controls and compact scope', () => {
  it.each(['research', 'coding', 'suggestion', 'pi'] as FixtureMode[])(
    'renders %s through the shared execution surface',
    async (mode) => {
      load(mode)
      render()
      await settle()
      expect(render()).toContain('data-testid="run-execution"')
      expect(render()).toContain(
        mode === 'coding'
          ? 'Isolated tests'
          : mode === 'pi'
            ? 'Frozen file read &amp; search'
            : 'No tools',
      )
      expect(button('Cancel')?.disabled).toBe(false)
      expect(!!button('Pause')).toBe(mode === 'research')
      expect(!!button('Recovery request history')).toBe(mode === 'research')
      expect(m.buttons.some((item) => /Close run/.test(item.label))).toBe(false)
      expect(m.post).not.toHaveBeenCalled()
    },
  )
  it.each(['coding', 'suggestion', 'pi'] as FixtureMode[])(
    'never offers %s research retry/resume even when paused or failed',
    async (mode) => {
      const detail = load(mode, 'paused')
      render()
      await settle()
      expect(button('Resume')).toBeUndefined()
      expect(button('Retry & resources')).toBeUndefined()
      detail.run.status = 'failed'
      await button('Refresh run').onClick()
      await settle()
      expect(button('Retry & resources')).toBeUndefined()
      expect(m.recovery).toBeUndefined()
    },
  )
  it('retains legacy research only with absent advertised capability', async () => {
    const detail = load()
    delete detail.execution
    props.executionContractRequired = false
    render()
    await settle()
    expect(button('Pause').disabled).toBe(false)
    const oldPause = button('Pause').onClick
    props.executionContractRequired = true
    expect(render()).toContain('run_execution_required')
    await oldPause()
    expect(m.post).not.toHaveBeenCalled()
    await settle()
    expect(button('Pause')).toBeUndefined()
  })
  it.each([null, undefined, {}, { schema_version: 2 }])(
    'clears malformed execution and disables retained handlers %#',
    async (execution) => {
      render()
      await settle()
      const oldPause = button('Pause').onClick
      const bad = { ...executionDetail(), execution }
      m.api.mockResolvedValue(bad)
      await button('Refresh run').onClick()
      await settle()
      expect(button('Pause')).toBeUndefined()
      expect(render()).not.toContain('Exact task')
      await oldPause()
      expect(m.post).not.toHaveBeenCalled()
    },
  )
  it.each([401, 403, 404])(
    'clears private scope and controls on hard %s refresh',
    async (status) => {
      render()
      await settle()
      const oldCancel = button('Cancel').onClick
      m.api.mockRejectedValue(
        new ApiError(status, 'Access no longer available'),
      )
      await button('Refresh run').onClick()
      await settle()
      expect(render()).toContain('Access no longer available')
      expect(render()).not.toContain('run-execution')
      await oldCancel()
      render()
      expect(button('Confirm cancellation')).toBeUndefined()
      expect(m.post).not.toHaveBeenCalled()
    },
  )
  it('blocks synchronous stale handlers during refresh and after a failed refresh', async () => {
    render()
    await settle()
    const oldPause = button('Pause').onClick
    let fail: (reason: Error) => void = () => {}
    m.api.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        }),
    )
    const refresh = button('Refresh run').onClick()
    await oldPause()
    expect(m.post).not.toHaveBeenCalled()
    render()
    expect(button('Pause').disabled).toBe(true)
    fail(new Error('Read failed'))
    await refresh
    await settle()
    expect(button('Pause').disabled).toBe(true)
    await oldPause()
    expect(m.post).not.toHaveBeenCalled()
  })
  it('does not restore previous controls after Run or Task identity changes', async () => {
    render()
    await settle()
    const oldPause = button('Pause').onClick
    props.runId = 'other-run'
    props.expectedTaskId = 'other-task'
    expect(render()).not.toContain('run-execution')
    await oldPause()
    await settle()
    expect(button('Pause')).toBeUndefined()
    expect(m.post).not.toHaveBeenCalled()
  })
  it('rechecks status at handlers and withholds ambiguous in-place resume', async () => {
    const detail = load('research', 'paused')
    render()
    await settle()
    const oldResume = button('Resume').onClick
    detail.calls = [
      { status: 'interrupted', error_detail: { outcome_unknown: true } },
    ] as any
    render()
    expect(button('Resume')).toBeUndefined()
    await oldResume()
    render()
    expect(m.recovery).toBeUndefined()
    expect(button('Retry & resources').disabled).toBe(false)
    button('Retry & resources').onClick()
    render()
    expect(m.recovery.executionContractRequired).toBe(true)
    expect(m.recovery.controlsEnabled).toBe(true)
  })
  it('keeps a retained Pi cancellation handler closed after unknown outcome', async () => {
    const detail = load('pi')
    render()
    await settle()
    const oldCancel = button('Cancel').onClick
    detail.run.status = 'interrupted'
    detail.run.error = 'pi_tools_step_outcome_unknown'
    render()
    expect(button('Cancel')).toBeUndefined()
    oldCancel()
    render()
    expect(button('Confirm cancellation')).toBeUndefined()
    expect(m.post).not.toHaveBeenCalled()
    expect(button('Refresh run')).toBeDefined()
  })
  it('requires explicit cancellation consent and sends only the existing local request', async () => {
    render()
    await settle()
    button('Cancel').onClick()
    render()
    expect(render()).toContain(
      'Cancellation cannot undo provider processing or charges',
    )
    await button('Confirm cancellation').onClick()
    expect(m.post).not.toHaveBeenCalled()
    m.checkboxes[0].onChange(true)
    render()
    await button('Confirm cancellation').onClick()
    await settle()
    expect(m.post).toHaveBeenCalledExactlyOnceWith('/runs/run-a/cancel', {})
  })
})
