import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkerDispatchDialog } from '../src/workbench/WorkerDispatchDialog'
import { ApiError } from '../src/workbench/api'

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
  inputs: [] as any[],
  numbers: [] as any[],
  dialogs: [] as any[],
  draft: {} as any,
  guard: {} as any,
  preview: vi.fn(),
  prepare: vi.fn(),
  apply: vi.fn(),
  read: vi.fn(),
  cancel: vi.fn(),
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
    const i = m.effect++
    const previous = m.effects[i]
    if (
      previous &&
      deps.every((value, index) => Object.is(value, previous.deps[index]))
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
  AppInput: (props: any) => {
    m.inputs.push(props)
    return null
  },
  AppTextArea: (props: any) => {
    m.inputs.push(props)
    return null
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
  cancelWorkbenchNavigation: () => m.cancel(),
  confirmWorkbenchNavigation: () => true,
}))

vi.mock('../src/workbench/worker-dispatch', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/worker-dispatch')>(
    '../src/workbench/worker-dispatch',
  )),
  parseWorkerDispatchConfig: () => undefined,
  previewWorkerDispatch: (...args: any[]) => m.preview(...args),
  prepareWorkerDispatch: (...args: any[]) => m.prepare(...args),
  applyWorkerDispatch: (...args: any[]) => m.apply(...args),
  fetchWorkerDispatch: (...args: any[]) => m.read(...args),
}))

const task = {
  id: 'task-workers',
  project_id: 'project-workers',
  title: 'Worker task',
  goal: 'Compare two research paths',
  acceptance: 'Both reports are reviewed',
  files: ['README.md', 'src/main.ts'],
  created_at: '2026-11-30T00:00:00Z',
}
const config = {
  workers: [
    {
      key: 'researcher',
      title: 'Worker title',
      objective: 'Worker objective',
      model_id: 'model-a',
      files: ['README.md'],
    },
    {
      key: 'reviewer',
      title: 'Worker title',
      objective: 'Worker objective',
      model_id: 'model-b',
      files: ['src/main.ts'],
    },
  ],
  parallel: 2,
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
  minutes: 5,
}
const candidate = () => ({
  schema_version: 1,
  unit: 'worker_dispatch_candidate',
  task_id: task.id,
  config,
  snapshot: {
    task,
    project: {
      id: task.project_id,
      name: 'Workers',
      goal: 'Research',
      notes: '',
    },
    workers: [
      {
        key: config.workers[0].key,
        title: config.workers[0].title,
        objective: config.workers[0].objective,
        model: {
          id: 'model-a',
          name: 'Chat A',
          kind: 'chat_completions',
          endpoint: 'http://fixture.local/a',
          model: 'fixture-a',
        },
        files: [{ path: 'README.md', bytes: 8, sha256: 'a'.repeat(64) }],
        input_hash: 'b'.repeat(64),
      },
      {
        key: config.workers[1].key,
        title: config.workers[1].title,
        objective: config.workers[1].objective,
        model: {
          id: 'model-b',
          name: 'Codex B',
          kind: 'codex_cli',
          endpoint: 'http://fixture.local/b',
          model: 'fixture-b',
        },
        files: [{ path: 'src/main.ts', bytes: 16, sha256: 'c'.repeat(64) }],
        input_hash: 'd'.repeat(64),
      },
    ],
  },
  candidate_hash: 'e'.repeat(64),
})
const preparedJob = (state: 'prepared' | 'applied' = 'prepared') => ({
  schema_version: 1,
  unit: 'worker_dispatch_job',
  request_id: 'worker-request',
  task_id: task.id,
  candidate_hash: candidate().candidate_hash,
  state,
  run_id: state === 'applied' ? 'run-workers' : null,
  candidate: candidate(),
  created_at: '2026-11-30T00:00:00Z',
  run:
    state === 'applied'
      ? {
          id: 'run-workers',
          status: 'queued',
          error: null,
          outcome_unknown: false,
        }
      : null,
  workers: [],
})

let props: any
let html = ''
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  m.checks = []
  m.selects = []
  m.inputs = []
  m.numbers = []
  m.dialogs = []
  html = renderToStaticMarkup(createElement(WorkerDispatchDialog, props))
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
const consent = (prefix: string) =>
  m.checks.find((item) => String(item.label).includes(prefix))

beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.preview.mockReset().mockResolvedValue(candidate())
  m.prepare.mockReset().mockImplementation(async (_task: any, id: string) => ({
    ...preparedJob(),
    request_id: id,
  }))
  m.apply.mockReset().mockResolvedValue(preparedJob('applied'))
  m.read.mockReset().mockResolvedValue(preparedJob())
  m.cancel.mockReset()
  props = {
    task,
    models: [
      {
        id: 'model-a',
        name: 'Chat A',
        kind: 'chat_completions',
        endpoint: 'http://fixture.local/a',
        model: 'fixture-a',
        key_env: 'A_KEY',
        key_available: true,
      },
      {
        id: 'model-b',
        name: 'Codex B',
        kind: 'codex_cli',
        endpoint: 'http://fixture.local/b',
        model: 'fixture-b',
        key_env: 'B_KEY',
        key_available: true,
      },
    ],
    enabled: true,
    t: (_zh: string, en: string) => en,
    onClose: vi.fn(),
    onRequestId: vi.fn(() => true),
    onStarted: vi.fn(),
  }
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
})

afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.unstubAllGlobals()
})

async function review() {
  render()
  m.selects[0].onChange('model-a')
  render()
  m.selects[1].onChange('model-b')
  render()
  m.inputs.filter((input) => input.label === 'Title')[0].onChange('Worker title')
  render()
  m.inputs.filter((input) => input.label === 'Objective')[0].onChange('Worker objective')
  render()
  m.inputs.filter((input) => input.label === 'Title')[1].onChange('Worker title')
  render()
  m.inputs.filter((input) => input.label === 'Objective')[1].onChange('Worker objective')
  render()
  m.checks.find((item) => item.label === 'README.md')?.onChange(true)
  render()
  m.checks.filter((item) => item.label === 'src/main.ts')[1]?.onChange(true)
  render()
  button('Review worker context').onClick()
  await settle()
}
async function prepare() {
  await review()
  consent('I reviewed').onChange(true)
  render()
  button('Prepare worker dispatch').onClick()
  await settle()
}

describe('bounded worker dispatch dialog', () => {
  it('hydrates the frozen candidate after prepare and exposes full preview facts', async () => {
    await prepare()
    expect(html).toContain('http://fixture.local/a')
    expect(html).toContain('fixture-b')
    expect(html).toContain('README.md')
    expect(html).toContain('a'.repeat(64))
    expect(html).toContain('1800')
    expect(html).toContain('Effective parallelism')
    expect(consent('fresh consent').value).toBe(false)
    consent('fresh consent').onChange(true)
    render()
    expect(button('Execute worker dispatch').disabled).toBe(false)
  })

  it('keeps a lost prepare response on the original ID and only reconciles with GET', async () => {
    await review()
    m.prepare.mockRejectedValueOnce(new Error('lost prepare response'))
    consent('I reviewed').onChange(true)
    render()
    button('Prepare worker dispatch').onClick()
    await settle()
    const requestId = vi.mocked(props.onRequestId).mock.calls[0][0]
    expect(m.prepare).toHaveBeenCalledOnce()
    expect(requestId).toBeTruthy()
    expect(button('Check original worker request')).toBeDefined()
    m.read.mockRejectedValue(new ApiError(404, 'not yet found'))
    button('Check original worker request').onClick()
    await settle()
    expect(m.read.mock.calls.every((args) => args[1] === requestId)).toBe(true)
    expect(props.onRequestId).toHaveBeenCalledTimes(1)
    expect(html).toContain('A 404 does not prove')
  })

  it('hydrates config from original-ID GET so reload can execute with fresh consent', async () => {
    props.initial = 'worker-request'
    m.read.mockResolvedValue(preparedJob())
    render()
    await settle()
    expect(m.read).toHaveBeenCalledWith(
      task.id,
      'worker-request',
      expect.any(AbortSignal),
    )
    expect(html).toContain('http://fixture.local/b')
    expect(consent('fresh consent').value).toBe(false)
    consent('fresh consent').onChange(true)
    render()
    expect(button('Execute worker dispatch').disabled).toBe(false)
    button('Execute worker dispatch').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledOnce()
  })

  it('restarts only GET reconciliation after StrictMode cleanup aborts the first read', async () => {
    props.initial = 'worker-request'
    m.read.mockImplementationOnce(() => new Promise(() => {}))
    render()
    const firstSignal = m.read.mock.calls[0][2]
    const effects = [...m.effects]
    for (const effect of effects) effect?.cleanup?.()
    for (const effect of effects) effect.cleanup = effect.fn()
    await settle()
    expect(firstSignal.aborted).toBe(true)
    expect(m.read).toHaveBeenCalledTimes(2)
    expect(button('Execute worker dispatch').disabled).toBe(true)
    expect(consent('fresh consent').value).toBe(false)
  })

  it.each(['model', 'capability'])(
    'blocks prepared execution when frozen %s identity changes',
    async (change) => {
      await prepare()
      consent('fresh consent').onChange(true)
      if (change === 'model')
        props.models = [
          { ...props.models[0], endpoint: 'http://changed.local' },
          props.models[1],
        ]
      else props.enabled = false
      render()
      expect(button('Execute worker dispatch').disabled).toBe(true)
      button('Execute worker dispatch').onClick()
      await settle()
      expect(m.apply).not.toHaveBeenCalled()
    },
  )

  it('clears private candidate data after a hard 404 while retaining the original ID lock', async () => {
    await prepare()
    m.apply.mockRejectedValueOnce(new ApiError(404, 'missing'))
  m.read.mockRejectedValue(new ApiError(404, 'missing'))
    consent('fresh consent').onChange(true)
    render()
    button('Execute worker dispatch').onClick()
    await settle()
    button('Check original worker request').onClick()
    await settle()
    expect(html).not.toContain('http://fixture.local/a')
    expect(html).toContain('The original request is unresolved')
    expect(props.onRequestId).toHaveBeenCalledTimes(1)
  })

  it('keeps a known execute rejection prepared and discardable after original GET', async () => {
    await prepare()
    m.apply.mockRejectedValueOnce(
      new ApiError(409, 'worker_dispatch_model_changed'),
    )
    m.read.mockResolvedValue(preparedJob())
    consent('fresh consent').onChange(true)
    render()
    button('Execute worker dispatch').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(m.read).toHaveBeenCalled()
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(html).toContain('worker_dispatch_model_changed')
    expect(button('Discard preparation')).toBeDefined()
    expect(consent('fresh consent').value).toBe(false)
  })

  it('keeps an unknown applied Run locked while exposing a read-only Run link', async () => {
    const unknown = preparedJob('applied')
    unknown.run = {
      id: 'run-workers',
      status: 'interrupted',
      error: 'outcome_unknown',
      outcome_unknown: true,
    }
    props.initial = unknown.request_id
    m.read.mockResolvedValue(unknown)
    render()
    await settle()
    expect(button('Open read-only Run')).toEqual(
      expect.objectContaining({
        target: '_blank',
        href: '#run/run-workers',
      }),
    )
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Discard preparation')).toBeUndefined()
    expect(html).toContain('original request stays locked')
  })

  it('uses the shared dirty navigation guard while editing a worker candidate', async () => {
    await review()
    expect(m.guard.getState()).toEqual({ dirty: true, busy: false })
    m.guard.onBlocked({ kind: 'push', href: '#models' })
    render()
    expect(m.draft.keepLabel).toBe('Keep editing')
    m.draft.onKeep()
    render()
    expect(button('Prepare worker dispatch')).toBeDefined()
  })

  it('marks the shared navigation guard busy while preview is in flight', async () => {
    m.preview.mockImplementationOnce(() => new Promise(() => {}))
    await review()
    expect(m.guard.getState()).toEqual({ dirty: true, busy: true })
  })

  it('keeps each editable worker slot mounted while its key changes', () => {
    render()
    const keyInput = m.inputs.find((input) => input.label === 'Key')
    keyInput.onChange('alternate-key')
    render()
    expect(m.inputs.find((input) => input.label === 'Key').value).toBe(
      'alternate-key',
    )
  })
})
