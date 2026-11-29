import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TaskWorkspace,
  type TaskWorkspaceProps,
} from '../src/workbench/TaskWorkspace'
import { readTaskWorkspaceLocation } from '../src/workbench/task-workspace-location'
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
  readPi: vi.fn(),
  readCoding: vi.fn(),
  readSuggestion: vi.fn(),
  push: vi.fn(),
  canOpen: vi.fn(),
  location: {} as any,
  dialog: undefined as any,
  read: {} as any,
  project: {} as any,
  turns: {} as any,
  plans: {} as any,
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
      m.effects[i] = { deps, cleanup: fn() }
    })
  },
  lazy: () => (props: any) => {
    if (props.onRequestId && 'enabled' in props) m.dialog = props
    return null
  },
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.label)
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppSegments: () => null,
  AppLoading: () => null,
  AppTextArea: () => null,
}))
vi.mock('../src/components/ui/useViewport', () => ({
  useCompactTaskList: () => false,
}))
vi.mock('../src/components/ui/DraftGuard', () => ({
  AppDraftGuard: () => null,
}))
vi.mock('../src/workbench/useTaskWorkspace', () => ({
  useTaskWorkspace: () => m.read,
}))
vi.mock('../src/workbench/useProjectDetail', () => ({
  useProjectDetail: () => m.project,
}))
vi.mock('../src/workbench/useTaskTurns', () => ({
  useTaskTurns: () => m.turns,
}))
vi.mock('../src/workbench/useTaskPlan', () => ({ useTaskPlan: () => m.plans }))
vi.mock('../src/workbench/pi-tools', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/pi-tools')>(
    '../src/workbench/pi-tools',
  )),
  fetchPreparedPiToolRun: (...args: any[]) => m.readPi(...args),
}))
vi.mock('../src/workbench/coding', () => ({
  fetchPreparedCoding: (...args: any[]) => m.readCoding(...args),
}))
vi.mock('../src/workbench/plan-suggestions', () => ({
  fetchPreparedPlanSuggestion: (...args: any[]) => m.readSuggestion(...args),
}))
vi.mock('../src/workbench/task-workspace-location', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/task-workspace-location')
  >('../src/workbench/task-workspace-location')),
  readTaskWorkspaceLocation: () => m.location,
}))
vi.mock('../src/workbench/navigation-guard', () => ({
  canOpenWorkbenchForm: () => m.canOpen(),
  pushWorkbenchNavigation: (...args: any[]) => m.push(...args),
}))
let props: TaskWorkspaceProps
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  const html = renderToStaticMarkup(createElement(TaskWorkspace, props))
  for (const fn of m.pending.splice(0)) fn()
  return html
}
async function settle() {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve()
    render()
  }
}
const button = (name: string) => m.buttons.find((item) => item.label === name)
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.dialog = undefined
  m.location = { tab: 'goal' }
  m.readPi.mockReset().mockResolvedValue(null)
  m.readCoding.mockReset().mockResolvedValue(null)
  m.readSuggestion.mockReset().mockResolvedValue({ prepared: null })
  m.push.mockReset().mockReturnValue(true)
  m.canOpen.mockReset().mockReturnValue(true)
  vi.stubGlobal('window', {
    location: { href: 'http://localhost/#task/task-pi' },
  })
  const candidate = piCandidate()
  m.read = {
    busy: false,
    error: undefined,
    retry: vi.fn(),
    value: {
      item: {
        id: 'task-pi',
        task: candidate.snapshot.task,
        projectName: 'Research',
        attempts: 0,
      },
      history: { items: [], total: 0, page: 1, total_pages: 1 },
    },
  }
  m.project = { remote: false, busy: false }
  m.turns = { busy: false, remote: false, retry: vi.fn() }
  m.plans = { busy: false, enabled: false, blocked: false, retry: vi.fn() }
  props = {
    taskId: 'task-pi',
    refreshRevision: 0,
    t: (_zh, en) => en,
    locale: 'en',
    legacyUrl: '/classic',
    onPrepare: vi.fn(),
    onChanged: vi.fn().mockResolvedValue(undefined),
    data: {
      workspace: '/fixture',
      projects: [{ ...candidate.snapshot.project, directory: '.' }],
      tasks: [candidate.snapshot.task],
      models: [
        {
          ...candidate.snapshot.model,
          key_env: 'FIXTURE_KEY',
          key_available: true,
        },
      ],
      runs: [],
      backends: [],
      default_model_id: '',
      local_harnesses: [],
      capabilities: {
        backend_sync: false,
        pi_tools_v1: true,
        isolated_coding: true,
      },
    },
  }
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.unstubAllGlobals()
})
describe('Task Pi flow integration', () => {
  it('requires explicit Pi capability and an available pi_sdk model for the action', async () => {
    props.data.capabilities.pi_tools_v1 = undefined
    render()
    await settle()
    expect(button('Pi tool research')).toBeUndefined()
    expect(m.readPi).not.toHaveBeenCalled()
    props.data.capabilities.pi_tools_v1 = true
    props.data.models[0].kind = 'chat_completions'
    render()
    await settle()
    expect(button('Pi tool research')).toBeUndefined()
    expect(button('Arrange execution').disabled).toBe(false)
  })
  it('blocks dependent execution while advertised lock read is pending and failed', async () => {
    let reject: (reason: any) => void = () => {}
    m.readPi.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    render()
    await settle()
    expect(button('Arrange execution').disabled).toBe(true)
    expect(button('Implement & validate').disabled).toBe(true)
    expect(button('Pi tool research').disabled).toBe(true)
    reject(new Error('read failed'))
    await settle()
    expect(render()).toContain('Pi tool state could not be read')
    expect(button('Arrange execution').disabled).toBe(true)
    expect(button('Pi tool research').disabled).toBe(true)
    expect(m.readPi).toHaveBeenCalledTimes(1)
  })
  it('keeps unresolved advertised read blocked on capability loss', async () => {
    m.readPi.mockImplementationOnce(() => new Promise(() => {}))
    render()
    await settle()
    props.data.capabilities.pi_tools_v1 = false
    render()
    await settle()
    expect(button('Arrange execution').disabled).toBe(true)
    expect(render()).toContain('original request remains locked')
  })
  it('hydrates prepared lock independently and reopens its exact original request', async () => {
    m.readPi.mockResolvedValue(piJob())
    render()
    await settle()
    expect(button('Arrange execution').disabled).toBe(true)
    expect(button('Implement & validate').disabled).toBe(true)
    button('Check Pi tool state').onClick()
    render()
    expect(m.dialog.initial).toBe('original-pi-request')
    expect(m.dialog.enabled).toBe(true)
    m.dialog.onRequestId('original-pi-request')
    expect(m.push).toHaveBeenCalledWith(
      '#task/task-pi?taskPiToolRequest=original-pi-request',
      { replace: true },
    )
  })
  it('never replaces a dirty/busy form with the Pi dialog', async () => {
    render()
    await settle()
    expect(button('Pi tool research').disabled).toBe(false)
    const stale = button('Pi tool research')
    m.canOpen.mockReturnValue(false)
    render()
    stale.onClick()
    render()
    expect(m.dialog).toBeUndefined()
    expect(button('Pi tool research').disabled).toBe(true)
  })
  it('navigates confirmed queue authorization to the SAME Task work Run and refreshes all reads', async () => {
    render()
    await settle()
    button('Pi tool research').onClick()
    render()
    m.dialog.onStarted(piJob('applied'))
    await settle()
    expect(m.push).toHaveBeenCalledWith(
      '#task/task-pi?taskTab=work&taskRun=run-pi',
      { replace: true },
    )
    expect(m.read.retry).toHaveBeenCalledOnce()
    expect(m.turns.retry).toHaveBeenCalledOnce()
    expect(m.plans.retry).toHaveBeenCalledOnce()
    expect(props.onChanged).toHaveBeenCalledOnce()
  })
  it('does not navigate stale Task receipts or applied unknown Runs', async () => {
    render()
    await settle()
    button('Pi tool research').onClick()
    render()
    m.dialog.onStarted({ ...piJob('applied'), task_id: 'other-task' })
    const unknown = piJob('applied')
    unknown.run!.outcome_unknown = true
    m.dialog.onStarted(unknown)
    expect(m.push).not.toHaveBeenCalled()
  })
  it('preserves the original marker on ordinary prepared close and across Task tabs', async () => {
    m.location = { tab: 'work', piToolRequestId: 'original-pi-request' }
    render()
    await settle()
    expect(m.dialog.initial).toBe('original-pi-request')
    m.dialog.onClose(false)
    render()
    expect(m.push).not.toHaveBeenCalled()
    expect(m.location.piToolRequestId).toBe('original-pi-request')
  })
  it('reports a global refresh failure after the confirmed Run without success-shaped feedback', async () => {
    vi.mocked(props.onChanged!).mockRejectedValue(new Error('refresh failed'))
    render()
    await settle()
    button('Pi tool research').onClick()
    render()
    m.dialog.onStarted(piJob('applied'))
    await settle()
    expect(render()).toContain('role="alert"')
    expect(render()).toContain('global reads could not refresh')
  })
})
