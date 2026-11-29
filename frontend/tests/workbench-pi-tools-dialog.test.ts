import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PiToolRunDialog } from '../src/workbench/PiToolRunDialog'
import { ApiError } from '../src/workbench/api'
import { piCandidate, piJob } from './pi-tools-fixture'

const m = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  effects: [] as any[],
  pending: [] as any[],
  state: 0,
  ref: 0,
  effect: 0,
  buttons: [] as any[],
  checks: [] as any[],
  selects: [] as any[],
  numbers: [] as any[],
  dialogs: [] as any[],
  draft: {} as any,
  guard: {} as any,
  preview: vi.fn(),
  prepare: vi.fn(),
  apply: vi.fn(),
  read: vi.fn(),
  confirmNavigation: vi.fn(),
  cancelNavigation: vi.fn(),
}))
vi.mock('react', async () => ({
  ...(await vi.importActual<typeof import('react')>('react')),
  useState: (initial: any) => {
    const i = m.state++
    if (!(i in m.states))
      m.states[i] = typeof initial === 'function' ? initial() : initial
    return [
      m.states[i],
      (value: any) => {
        m.states[i] = typeof value === 'function' ? value(m.states[i]) : value
      },
    ]
  },
  useRef: (initial: any) => (m.refs[m.ref++] ??= { current: initial }),
  useEffect: (fn: any, deps: any[]) => {
    const i = m.effect++,
      previous = m.effects[i]
    if (
      previous &&
      deps.every((value, k) => Object.is(value, previous.deps[k]))
    )
      return
    m.pending.push(() => {
      previous?.cleanup?.()
      m.effects[i] = { deps, fn, cleanup: fn() }
    })
  },
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.label)
  },
  AppCheckbox: (props: any) => {
    m.checks.push(props)
    return createElement('label', null, props.label)
  },
  AppSelect: (props: any) => {
    m.selects.push(props)
    return null
  },
  AppNumber: (props: any) => {
    m.numbers.push(props)
    return null
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppDialog: (props: any) => {
    m.dialogs.push(props)
    return createElement('section', null, props.children)
  },
}))
vi.mock('../src/components/ui/DraftGuard', () => ({
  AppDraftGuard: (props: any) => {
    m.draft = props
    return null
  },
}))
vi.mock('../src/workbench/navigation-guard', () => ({
  registerWorkbenchNavigationBlocker: (guard: any) => {
    m.guard = guard
    return vi.fn()
  },
  cancelWorkbenchNavigation: () => m.cancelNavigation(),
  confirmWorkbenchNavigation: () => m.confirmNavigation(),
}))
vi.mock('../src/workbench/pi-tools', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/pi-tools')>(
    '../src/workbench/pi-tools',
  )),
  previewPiToolRun: (...args: any[]) => m.preview(...args),
  preparePiToolRun: (...args: any[]) => m.prepare(...args),
  applyPiToolRun: (...args: any[]) => m.apply(...args),
  fetchPiToolRun: (...args: any[]) => m.read(...args),
}))
let props: Parameters<typeof PiToolRunDialog>[0]
let html = ''
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  m.checks = []
  m.selects = []
  m.numbers = []
  m.dialogs = []
  html = renderToStaticMarkup(createElement(PiToolRunDialog, props))
  for (const effect of m.pending.splice(0)) effect()
  return html
}
async function settle() {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve()
    render()
  }
}
const button = (label: string) => m.buttons.find((item) => item.label === label)
const consent = () => m.checks.find((item) => item.label.startsWith('I '))
async function preview() {
  render()
  m.selects[0].onChange('model-pi')
  render()
  m.checks.find((item) => item.label === 'src/research.ts').onChange(true)
  render()
  button('Review Pi tool context').onClick()
  await settle()
}
async function prepare() {
  await preview()
  consent().onChange(true)
  render()
  button('Prepare Pi tool candidate').onClick()
  await settle()
}
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.draft = {}
  m.preview.mockReset().mockResolvedValue(piCandidate())
  m.prepare
    .mockReset()
    .mockImplementation(async (_task, id) => ({ ...piJob(), request_id: id }))
  m.apply.mockReset().mockImplementation(async (_taskId, job, action) => ({
    ...piJob(action === 'execute' ? 'applied' : 'discarded'),
    request_id: job.request_id,
  }))
  m.read.mockReset().mockResolvedValue(piJob())
  m.confirmNavigation.mockReset().mockReturnValue(true)
  m.cancelNavigation.mockReset()
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  props = {
    task: piCandidate().snapshot.task,
    models: [
      {
        ...piCandidate().snapshot.model,
        key_env: 'FIXTURE_KEY',
        key_available: true,
      },
    ],
    enabled: true,
    t: (_zh, en) => en,
    onClose: vi.fn(),
    onRequestId: vi.fn(() => true),
    onStarted: vi.fn(),
  }
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.unstubAllGlobals()
})
describe('Pi tool explicit preparation and execution', () => {
  it('has no preselected model or files and exposes all finite budgets', () => {
    render()
    expect(m.selects[0].value).toBe('')
    expect(m.checks.every((item) => item.value === false)).toBe(true)
    expect(m.numbers.map((item) => [item.min, item.max, item.value])).toEqual([
      [2, 8, 4],
      [1, 16, 8],
      [256, 65536, 65536],
      [256, 8192, 1800],
      [10, 180, 120],
      [1, 10, 5],
    ])
    expect(button('Review Pi tool context').disabled).toBe(true)
    expect(m.preview).not.toHaveBeenCalled()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('requires metadata/hash confirmation to prepare then fresh consent to execute', async () => {
    await preview()
    expect(html).toContain('Project metadata')
    expect(html).toContain('a'.repeat(64))
    expect(html).toContain('f'.repeat(64))
    expect(button('Prepare Pi tool candidate').disabled).toBe(true)
    button('Prepare Pi tool candidate').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    consent().onChange(true)
    render()
    button('Prepare Pi tool candidate').onClick()
    await settle()
    expect(m.prepare).toHaveBeenCalledOnce()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Run Pi tool research').disabled).toBe(true)
    expect(consent().value).toBe(false)
    consent().onChange(true)
    render()
    button('Run Pi tool research').onClick()
    button('Run Pi tool research').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(props.onStarted).toHaveBeenCalledWith(
      expect.objectContaining({
        task_id: 'task-pi',
        state: 'applied',
        run: expect.objectContaining({ status: 'queued' }),
      }),
    )
    expect(html).not.toContain('Research succeeded')
  })
  it('will not send prepare before its exclusive URL marker is admitted', async () => {
    props.onRequestId = vi.fn(() => false)
    await preview()
    consent().onChange(true)
    render()
    button('Prepare Pi tool candidate').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(html).toContain('Preparation was not sent')
  })
  it('reopens prepared from original-ID GET with fresh unchecked consent', async () => {
    props.initial = 'original-pi-request'
    render()
    await settle()
    expect(props.onRequestId).toHaveBeenCalledWith('original-pi-request')
    expect(m.read).toHaveBeenCalledWith(
      'task-pi',
      'original-pi-request',
      expect.any(AbortSignal),
    )
    expect(m.prepare).not.toHaveBeenCalled()
    expect(consent().value).toBe(false)
    expect(button('Run Pi tool research').disabled).toBe(true)
  })
  it('restarts only GET reconciliation after StrictMode effect cleanup aborts the first read', async () => {
    props.initial = 'original-pi-request'
    m.read.mockImplementationOnce(() => new Promise(() => {}))
    render()
    const firstSignal = m.read.mock.calls[0][2]
    const effects = [...m.effects]
    for (const effect of effects) effect?.cleanup?.()
    for (const effect of effects) effect.cleanup = effect.fn()
    await settle()
    expect(firstSignal.aborted).toBe(true)
    expect(m.read).toHaveBeenCalledTimes(2)
    expect(button('Run Pi tool research').disabled).toBe(true)
    expect(consent().value).toBe(false)
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('discards only a known prepared candidate after explicit confirmation', async () => {
    await prepare()
    button('Discard preparation').onClick()
    render()
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.dialogs.length).toBe(2)
    m.dialogs[1].onClose()
    render()
    expect(button('Confirm discard')).toBeUndefined()
    button('Discard preparation').onClick()
    render()
    button('Confirm discard').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledWith(
      'task-pi',
      expect.objectContaining({
        state: 'prepared',
        candidate_hash: 'a'.repeat(64),
      }),
      'discard',
      expect.any(AbortSignal),
    )
    expect(props.onClose).toHaveBeenCalledWith(true)
  })
  it.each(['model', 'task', 'scope', 'capability'])(
    'blocks stale %s execution but retains explicit discard and request',
    async (change) => {
      await prepare()
      consent().onChange(true)
      render()
      const stale = button('Run Pi tool research')
      if (change === 'capability') props.enabled = false
      if (change === 'task') props.task = { ...props.task, goal: 'changed' }
      if (change === 'model')
        props.models = [
          { ...props.models[0], endpoint: 'http://127.0.0.1:9998' },
        ]
      if (change === 'scope')
        props.currentScope = {
          schema_version: 1,
          task_id: 'task-pi',
          scope_hash: 'c'.repeat(64),
        }
      render()
      stale.onClick()
      await settle()
      expect(m.apply).not.toHaveBeenCalled()
      expect(button('Run Pi tool research').disabled).toBe(true)
      expect(button('Discard preparation')).toBeDefined()
      expect(props.onRequestId).toHaveBeenCalledTimes(1)
    },
  )
  it.each(['task', 'model'])(
    'discards late preview when %s changes',
    async (change) => {
      let resolve: (value: any) => void = () => {}
      m.preview.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done
          }),
      )
      render()
      m.selects[0].onChange('model-pi')
      render()
      button('Review Pi tool context').onClick()
      await settle()
      if (change === 'task') props.task = { ...props.task, goal: 'changed' }
      else
        props.models = [
          { ...props.models[0], endpoint: 'http://127.0.0.1:9998' },
        ]
      render()
      resolve(piCandidate())
      await settle()
      expect(button('Prepare Pi tool candidate')).toBeUndefined()
      expect(m.selects[0].value).toBe('model-pi')
    },
  )
})
describe('Pi tool unknown locks and navigation', () => {
  it.each(['prepare', 'execute', 'discard'])(
    'retains the original ID after lost %s; 404 permits GET only',
    async (action) => {
      if (action === 'prepare')
        m.prepare.mockRejectedValueOnce(new Error('lost'))
      else m.apply.mockRejectedValueOnce(new Error('lost'))
      await prepare()
      if (action === 'execute') {
        consent().onChange(true)
        render()
        button('Run Pi tool research').onClick()
      }
      if (action === 'discard') {
        button('Discard preparation').onClick()
        render()
        button('Confirm discard').onClick()
      }
      await settle()
      const id = vi.mocked(props.onRequestId).mock.calls[0][0]
      m.read.mockRejectedValue(new ApiError(404, 'not yet found'))
      button('Check original Pi tool request').onClick()
      await settle()
      button('Check original Pi tool request').onClick()
      await settle()
      expect(m.read.mock.calls.every((args) => args[1] === id)).toBe(true)
      expect(m.prepare).toHaveBeenCalledTimes(1)
      expect(m.apply).toHaveBeenCalledTimes(action === 'prepare' ? 0 : 1)
      expect(props.onRequestId).toHaveBeenCalledTimes(1)
      expect(m.guard.getState()).toEqual({ dirty: false, busy: true })
      expect(button('Discard preparation')).toBeUndefined()
      m.dialogs[0].onClose()
      expect(props.onClose).not.toHaveBeenCalled()
      expect(html).toContain('404 does not prove')
    },
  )
  it('keeps applied unknown cost locked and does not navigate or discard it', async () => {
    const unknown = piJob('applied')
    unknown.run = {
      id: 'run-pi',
      status: 'interrupted',
      error: 'outcome_unknown',
      outcome_unknown: true,
    }
    props.initial = unknown.request_id
    m.read.mockResolvedValue(unknown)
    render()
    await settle()
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(button('Check original Pi tool request')).toBeDefined()
    expect(button('Discard preparation')).toBeUndefined()
    expect(html).toContain('original request stays locked')
  })
  it('rejects a stale reconciliation candidate or run without unlocking', async () => {
    props.initial = 'original-pi-request'
    render()
    await settle()
    m.apply.mockRejectedValueOnce(new Error('lost'))
    consent().onChange(true)
    render()
    button('Run Pi tool research').onClick()
    await settle()
    const stale = piJob('applied')
    stale.candidate_hash = stale.candidate.candidate_hash = 'c'.repeat(64)
    m.read.mockResolvedValue(stale)
    button('Check original Pi tool request').onClick()
    await settle()
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('blocks competing forms/navigation while dirty and preserves a canceled leave', async () => {
    await preview()
    expect(m.guard.getState()).toEqual({ dirty: true, busy: false })
    m.guard.onBlocked({ kind: 'push', href: '#models' })
    render()
    expect(m.draft.keepLabel).toBe('Keep editing')
    m.draft.onKeep()
    render()
    expect(button('Prepare Pi tool candidate')).toBeDefined()
    expect(m.confirmNavigation).not.toHaveBeenCalled()
    m.guard.onBlocked({ kind: 'push', href: '#models' })
    render()
    m.draft.onDiscard()
    expect(m.confirmNavigation).toHaveBeenCalledOnce()
  })
  it('keeps drafts across presentation rerenders and never stores them durably', async () => {
    render()
    m.selects[0].onChange('model-pi')
    render()
    m.numbers[0].onChange(7)
    props = { ...props, t: (_zh, en) => en }
    render()
    expect(m.selects[0].value).toBe('model-pi')
    expect(m.numbers[0].value).toBe(7)
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('aborts before accepting a response after unmount', async () => {
    let resolve: (value: any) => void = () => {}
    m.prepare.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    await prepare()
    for (const effect of m.effects) effect?.cleanup?.()
    resolve(piJob())
    for (let i = 0; i < 8; i++) await Promise.resolve()
    expect(m.apply).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onStarted).not.toHaveBeenCalled()
  })
})
