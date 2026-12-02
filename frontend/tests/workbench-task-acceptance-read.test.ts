import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAcceptanceIndex, useTaskAcceptance } from '../src/workbench/useTaskAcceptance'
import { acceptanceCurrent } from './acceptance-test-data'

const m = vi.hoisted(() => ({
  states: [] as any[], refs: [] as any[], effects: [] as any[], pending: [] as any[],
  state: 0, ref: 0, effect: 0, api: vi.fn(), listeners: new Map<string, Set<() => void>>(),
}))
vi.mock('react', async () => ({
  ...(await vi.importActual<typeof import('react')>('react')),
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
let enabled: boolean, revision: string, taskId: string, ids: string[], indexMode: boolean, result: any
function Harness() {
  result = indexMode
    ? useAcceptanceIndex(ids, enabled, revision)
    : useTaskAcceptance(taskId, enabled, revision)
  return null
}
function render() {
  m.state = m.ref = m.effect = 0
  renderToStaticMarkup(createElement(Harness))
  for (const effect of m.pending.splice(0)) effect()
}
async function settle() {
  for (let index = 0; index < 12; index++) { await Promise.resolve(); render() }
}
function index(ids: string[]) {
  return { schema_version: 1, unit: 'task_acceptance_index', task_ids: ids,
    items: ids.map((task_id) => ({ task_id, status: 'unreviewed', revision: 0,
      snapshot_hash: 'a'.repeat(64), last_decision_id: null, last_decision_at: null })) }
}
beforeEach(() => {
  m.states = []; m.refs = []; m.effects = []; m.pending = []; m.listeners.clear()
  m.api.mockReset().mockResolvedValue(acceptanceCurrent())
  enabled = true; revision = 'current'; taskId = 'task-acceptance'; ids = ['task-z', 'task-a']; indexMode = false
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: () => void) => {
      if (!m.listeners.has(type)) m.listeners.set(type, new Set())
      m.listeners.get(type)!.add(listener)
    },
    removeEventListener: (type: string, listener: () => void) => m.listeners.get(type)?.delete(listener),
  })
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('capability-gated acceptance reads and bounded current-page index', () => {
  it('performs no current or index reads without explicit capability and none for an empty presented page', async () => {
    enabled = false; render(); await settle()
    expect(m.api).not.toHaveBeenCalled()
    indexMode = true; render(); await settle()
    expect(m.api).not.toHaveBeenCalled()
    enabled = true; ids = []; render(); await settle()
    expect(m.api).not.toHaveBeenCalled()
    expect(result.value).toBeUndefined()
  })
  it('requests exactly the presented IDs in request order, leaving their order and selection data untouched', async () => {
    indexMode = true
    m.api.mockResolvedValue(index(ids))
    const original = [...ids]
    render(); await settle()
    expect(JSON.parse(new URLSearchParams(m.api.mock.calls[0][0].split('?')[1]).get('task_ids')!)).toEqual(original)
    expect(result.value.items.map((item: any) => item.task_id)).toEqual(original)
    expect(ids).toEqual(original)
    expect(m.api).toHaveBeenCalledOnce()
  })
  it.each(['reordered', 'missing', 'extra', 'error-envelope'])('rejects %s index responses rather than dropping IDs or supplying defaults', async (kind) => {
    indexMode = true
    const response: any = index(ids)
    if (kind === 'reordered') response.items.reverse()
    if (kind === 'missing') response.items.pop()
    if (kind === 'extra') response.items.push(response.items[0])
    m.api.mockResolvedValue(kind === 'error-envelope' ? { detail: 'invalid' } : response)
    render(); await settle()
    expect(result.error).toBe(true)
    expect(result.value).toBeUndefined()
    expect(m.api).toHaveBeenCalledOnce()
  })
  it('drops the previous page projection immediately and ignores late obsolete page responses', async () => {
    indexMode = true
    let resolve: any
    m.api.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
      .mockResolvedValueOnce(index(['task-next']))
    render(); await settle()
    const oldSignal = m.api.mock.calls[0][1].signal
    ids = ['task-next']; render(); await settle()
    expect(oldSignal.aborted).toBe(true)
    resolve(index(['task-z', 'task-a'])); await settle()
    expect(result.value.task_ids).toEqual(['task-next'])
  })
  it('keeps failed current reads unknown and retries only after an explicit refresh', async () => {
    m.api.mockRejectedValue(new Error('corrupt current evidence'))
    render(); await settle()
    expect(result.error).toBe(true)
    expect(result.value).toBeUndefined()
    render(); await settle()
    expect(m.api).toHaveBeenCalledOnce()
    m.api.mockResolvedValue(acceptanceCurrent())
    result.retry(); await settle()
    expect(result.value.status).toBe('unreviewed')
    expect(m.api).toHaveBeenCalledTimes(2)
  })
  it('clears capabilities and discards a late current read after capability withdrawal', async () => {
    let resolve: any
    m.api.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(); await settle()
    enabled = false; render(); await settle()
    expect(m.api.mock.calls[0][1].signal.aborted).toBe(true)
    resolve(acceptanceCurrent()); await settle()
    expect(result.value).toBeUndefined()
  })
  it('clears current private facts and ignores late responses after unauthorized', async () => {
    render(); await settle()
    expect(result.value).toBeDefined()
    let resolve: any
    m.api.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    result.retry(); await settle()
    for (const listener of m.listeners.get('mybot:unauthorized')!) listener()
    resolve(acceptanceCurrent()); await settle()
    expect(result.value).toBeUndefined()
    expect(result.error).toBe(true)
  })
  it('invalidates a hard-forbidden resource without allowing its outstanding read to restore content', async () => {
    let resolve: any
    m.api.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    render(); await settle()
    result.invalidate()
    resolve(acceptanceCurrent()); await settle()
    expect(result.error).toBe(true)
    expect(result.value).toBeUndefined()
  })
  it('times out reads as errors and never turns them into zero or unreviewed-shaped data', async () => {
    vi.useFakeTimers()
    m.api.mockImplementationOnce(() => new Promise(() => {}))
    render(); await settle()
    vi.advanceTimersByTime(15_000); await settle()
    expect(result.error).toBe(true)
    expect(result.value).toBeUndefined()
  })
  it('polls only current read facts and refreshes after actual report-evidence events', async () => {
    vi.useFakeTimers()
    render(); await settle()
    vi.advanceTimersByTime(5000); await settle()
    expect(m.api).toHaveBeenCalledTimes(2)
    for (const listener of m.listeners.get('mybot:task-evidence-changed')!) listener()
    await settle()
    expect(m.api).toHaveBeenCalledTimes(3)
    expect(m.api.mock.calls.every(([, options]) => options.method === undefined)).toBe(true)
  })
})
