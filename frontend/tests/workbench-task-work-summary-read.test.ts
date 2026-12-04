import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTaskWorkSummary } from '../src/workbench/task-work-summary'
import { summaryFixture } from './task-work-summary-fixture'

const m = vi.hoisted(() => ({
  states: [] as any[], refs: [] as any[], effects: [] as any[], pending: [] as any[],
  state: 0, ref: 0, effect: 0, api: vi.fn(), listeners: new Map<string, Set<() => void>>(),
}))
vi.mock('react', async () => ({
  ...(await vi.importActual('react')),
  useState: (initial: any) => {
    const index = m.state++
    if (!(index in m.states)) m.states[index] = typeof initial === 'function' ? initial() : initial
    return [m.states[index], (value: any) => {
      m.states[index] = typeof value === 'function' ? value(m.states[index]) : value
    }]
  },
  useRef: (initial: any) => (m.refs[m.ref++] ??= { current: initial }),
  useEffect: (fn: any, deps: any[]) => {
    const index = m.effect++, previous = m.effects[index]
    if (previous && deps.every((value, key) => Object.is(value, previous.deps[key]))) return
    m.pending.push(() => { previous?.cleanup?.(); m.effects[index] = { deps, cleanup: fn() } })
  },
}))
vi.mock('../src/workbench/api', async () => ({
  ...(await vi.importActual('../src/workbench/api')), api: (...args: any[]) => m.api(...args),
}))
let taskId: string, enabled: boolean, revision: string, value: any
function Harness() { value = useTaskWorkSummary(taskId, enabled, revision); return null }
function render() {
  m.state = m.ref = m.effect = 0
  renderToStaticMarkup(createElement(Harness))
  for (const effect of m.pending.splice(0)) effect()
}
async function settle() { for (let i = 0; i < 12; i++) { await Promise.resolve(); render() } }
beforeEach(() => {
  m.states = []; m.refs = []; m.effects = []; m.pending = []; m.listeners.clear()
  taskId = 'task-summary'; enabled = true; revision = 'original'
  m.api.mockReset().mockResolvedValue(summaryFixture())
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: () => void) => {
      if (!m.listeners.has(type)) m.listeners.set(type, new Set())
      m.listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: () => void) => m.listeners.get(type)?.delete(fn),
  })
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers(); vi.unstubAllGlobals()
})
describe('capability-gated current-work reads', () => {
  it('performs no request without advertised capability and only GET when enabled', async () => {
    enabled = false; render(); await settle()
    expect(m.api).not.toHaveBeenCalled()
    enabled = true; render(); await settle()
    expect(m.api).toHaveBeenCalledOnce()
    expect(m.api.mock.calls[0][0]).toBe('/tasks/task-summary/work-summary')
    expect(m.api.mock.calls[0][1].method).toBeUndefined()
    expect(value.value?.task.id).toBe(taskId)
  })
  it('discards a late response from another Task', async () => {
    let resolve: (value: unknown) => void = () => {}
    m.api.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render()
    const firstSignal = m.api.mock.calls[0][1].signal
    taskId = 'other-task'
    const next = summaryFixture(); next.task.id = taskId
    m.api.mockResolvedValue(next)
    render(); await settle()
    expect(firstSignal.aborted).toBe(true)
    resolve(summaryFixture()); await settle()
    expect(value.value.task.id).toBe('other-task')
  })
  it('does not replace an advertised failure with the previous ready summary', async () => {
    render(); await settle()
    m.api.mockRejectedValue(Error('read failed'))
    value.retry(); render(); await settle()
    expect(value.error).toBe(true)
    expect(value.value).toBeUndefined()
  })
  it('validates actual response identities before admission', async () => {
    const response = summaryFixture(); response.task.id = 'wrong-task'
    m.api.mockResolvedValue(response)
    render(); await settle()
    expect(value.error).toBe(true)
    expect(value.value).toBeUndefined()
  })
  it('clears facts and aborts current requests on unauthorized notification', async () => {
    render(); await settle()
    for (const fn of m.listeners.get('mybot:unauthorized') ?? []) fn()
    render()
    expect(value.value).toBeUndefined()
    expect(value.error).toBe(true)
    expect(m.api.mock.calls[0][1].signal.aborted).toBe(true)
  })
  it('clears admitted summary on capability withdrawal and stops polling', async () => {
    vi.useFakeTimers()
    render(); await settle()
    enabled = false; render(); await settle()
    const calls = m.api.mock.calls.length
    vi.advanceTimersByTime(20_000); await settle()
    expect(m.api).toHaveBeenCalledTimes(calls)
    expect(value.value).toBeUndefined()
  })
})
