import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TaskWorkspace,
  type TaskWorkspaceProps,
} from '../src/workbench/TaskWorkspace'
import {
  dispatchGroup,
  dispatchJob,
  questionModel,
  questionProject,
  questionTask,
} from './question-dispatch-test-data'
import { acceptanceCurrent } from './acceptance-test-data'

const m = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  effects: [] as any[],
  pending: [] as any[],
  state: 0,
  ref: 0,
  effect: 0,
  buttons: [] as any[],
  readQuestion: vi.fn(),
  readCoding: vi.fn(),
  readPi: vi.fn(),
  readDispatch: vi.fn(),
  readSuggestion: vi.fn(),
  readState: vi.fn(),
  readGroup: vi.fn(),
  readAcceptance: vi.fn(),
  acceptancePanel: undefined as any,
  push: vi.fn(),
  canOpen: vi.fn(),
  location: {} as any,
  dialog: undefined as any,
  dismissal: undefined as any,
  panel: undefined as any,
  read: {} as any,
  project: {} as any,
  turns: {} as any,
  plans: {} as any,
  listeners: new Map<string, Set<() => void>>(),
}))
vi.mock('react', async () => ({
  ...(await vi.importActual<typeof import('react')>('react')),
  useState: (initial: any) => {
    const index = m.state++
    if (!(index in m.states))
      m.states[index] = typeof initial === 'function' ? initial() : initial
    return [
      m.states[index],
      (value: any) => {
        m.states[index] =
          typeof value === 'function' ? value(m.states[index]) : value
      },
    ]
  },
  useRef: (initial: any) => (m.refs[m.ref++] ??= { current: initial }),
  useEffect: (fn: any, deps: any[]) => {
    const index = m.effect++,
      previous = m.effects[index]
    if (
      previous &&
      deps.every((value, key) => Object.is(value, previous.deps[key]))
    )
      return
    m.pending.push(() => {
      previous?.cleanup?.()
      m.effects[index] = { deps, fn, cleanup: fn() }
    })
  },
  lazy: () => (props: any) => {
    if (props.onLockChange) m.acceptancePanel = props
    if (props.onStarted && props.scopeKnown !== undefined && props.project)
      m.dialog = props
    if (props.onDismissed) m.dismissal = props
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
vi.mock('../src/workbench/QuestionDispatchFacts', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/QuestionDispatchFacts')
  >('../src/workbench/QuestionDispatchFacts')),
  QuestionDispatchGroupPanel: (props: any) => {
    m.panel = props
    return null
  },
  fetchDispatchGroupFacts: (...args: any[]) => m.readGroup(...args),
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
vi.mock('../src/workbench/worker-questions', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/worker-questions')>(
    '../src/workbench/worker-questions',
  )),
  fetchQuestionState: (...args: any[]) => m.readQuestion(...args),
}))
vi.mock('../src/workbench/question-dispatch', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/question-dispatch')
  >('../src/workbench/question-dispatch')),
  fetchQuestionDispatchState: (...args: any[]) => m.readState(...args),
}))
vi.mock('../src/workbench/coding', () => ({
  fetchPreparedCoding: (...args: any[]) => m.readCoding(...args),
}))
vi.mock('../src/workbench/pi-tools', () => ({
  fetchPreparedPiToolRun: (...args: any[]) => m.readPi(...args),
}))
vi.mock('../src/workbench/worker-dispatch', () => ({
  fetchPreparedWorkerDispatch: (...args: any[]) => m.readDispatch(...args),
}))
vi.mock('../src/workbench/plan-suggestions', () => ({
  fetchPreparedPlanSuggestion: (...args: any[]) => m.readSuggestion(...args),
}))
vi.mock('../src/workbench/task-acceptance', async () => ({
  ...(await vi.importActual('../src/workbench/task-acceptance')),
  fetchTaskAcceptance: (...args: any[]) => m.readAcceptance(...args),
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
let props: TaskWorkspaceProps,
  html = ''
const button = (label: string) => m.buttons.find((item) => item.label === label)
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  html = renderToStaticMarkup(createElement(TaskWorkspace, props))
  for (const effect of m.pending.splice(0)) effect()
  return html
}
async function settle() {
  for (let i = 0; i < 16; i++) {
    await Promise.resolve()
    render()
  }
}
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.listeners.clear()
  m.dialog = m.dismissal = m.panel = undefined
  m.acceptancePanel = undefined
  m.readAcceptance.mockReset().mockResolvedValue(acceptanceCurrent())
  m.location = { tab: 'goal' }
  m.readQuestion
    .mockReset()
    .mockResolvedValue({ prepared: null, question: null })
  m.readCoding.mockReset().mockResolvedValue(null)
  m.readPi.mockReset().mockResolvedValue(null)
  m.readDispatch.mockReset().mockResolvedValue({ prepared: null })
  m.readSuggestion.mockReset().mockResolvedValue({ prepared: null })
  m.readState.mockReset().mockResolvedValue({ prepared: null, group: null })
  m.readGroup
    .mockReset()
    .mockResolvedValue({ group: dispatchGroup(), reports: [] })
  m.push.mockReset().mockReturnValue(true)
  m.canOpen.mockReset().mockReturnValue(true)
  m.read = {
    busy: false,
    retry: vi.fn(),
    value: {
      item: {
        id: questionTask.id,
        task: questionTask,
        projectName: questionProject.name,
        attempts: 0,
      },
      history: { items: [], total: 0, page: 1, total_pages: 1 },
    },
  }
  m.project = { remote: false, busy: false }
  m.turns = { busy: false, remote: false, retry: vi.fn() }
  m.plans = { busy: false, enabled: false, blocked: false, retry: vi.fn() }
  vi.stubGlobal('window', {
    location: { href: 'http://localhost/#task/task-question' },
    addEventListener: (key: string, listener: () => void) => {
      if (!m.listeners.has(key)) m.listeners.set(key, new Set())
      m.listeners.get(key)!.add(listener)
    },
    removeEventListener: (key: string, listener: () => void) =>
      m.listeners.get(key)?.delete(listener),
  })
  props = {
    taskId: questionTask.id,
    refreshRevision: 0,
    t: (_zh, en) => en,
    locale: 'en',
    legacyUrl: '/classic',
    onPrepare: vi.fn(),
    onChanged: vi.fn().mockResolvedValue(undefined),
    data: {
      workspace: '/fixture',
      projects: [questionProject],
      tasks: [questionTask],
      models: [questionModel],
      runs: [],
      backends: [],
      default_model_id: '',
      local_harnesses: [],
      capabilities: {
        backend_sync: false,
        question_dispatch_v1: true,
        worker_questions_v1: true,
        worker_dispatch_v1: true,
        isolated_coding: true,
        pi_tools_v1: true,
        task_plan_suggestions: true,
      },
    },
  }
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('Task schema4 opt-in and independently read group controls', () => {
  it('makes the admitted collaboration entry the first primary Task command without starting work', async () => {
    render()
    await settle()
    const entry = button('Dispatch two workers with clarification')
    expect(entry.tone).toBe('primary')
    expect(m.buttons[0]).toBe(entry)
    expect(button('Arrange execution').tone).toBe('secondary')
    expect(m.dialog).toBeUndefined()
    expect(props.onPrepare).not.toHaveBeenCalled()
  })
  it('retains the legacy primary command when question dispatch is not advertised', async () => {
    props.data.capabilities.question_dispatch_v1 = undefined
    render()
    await settle()
    expect(button('Dispatch two workers with clarification')).toBeUndefined()
    expect(button('Arrange execution').tone).toBe('primary')
  })
  it('requires explicit capability and opens the same Task lazy business dialog', async () => {
    props.data.capabilities.question_dispatch_v1 = undefined
    render()
    await settle()
    expect(button('Dispatch two workers with clarification')).toBeUndefined()
    expect(m.readState).not.toHaveBeenCalled()
    props.data.capabilities.question_dispatch_v1 = true
    render()
    await settle()
    button('Dispatch two workers with clarification').onClick()
    render()
    expect(m.dialog.task).toEqual(questionTask)
    expect(m.dialog.project).toEqual(questionProject)
    expect(m.dialog.models).toEqual([questionModel])
  })
  it('keeps execution and structure locked until exact group reads validate, even when index says ready', async () => {
    let resolve: (value: unknown) => void = () => {}
    m.readState.mockResolvedValue({
      prepared: null,
      group: dispatchGroup(2, 2),
    })
    m.readGroup.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    render()
    await settle()
    for (const label of [
      'Arrange execution',
      'Implement & validate',
      'Dispatch two research workers',
      'Research with clarification',
      'Dispatch two workers with clarification',
    ])
      expect(button(label).disabled).toBe(true)
    resolve({ group: dispatchGroup(), reports: [] })
    await settle()
    expect(m.panel.facts.group.pending_questions).toBe(2)
    expect(m.panel.blocked).toBe(false)
    expect(button('Arrange execution').disabled).toBe(true)
    expect(m.readGroup).toHaveBeenCalledWith(
      questionTask.id,
      'dispatch-initial',
      expect.any(AbortSignal),
    )
  })
  it.each([0, 1])(
    'allows either of two pending questions to be selected by stable ID: worker %s',
    async (index) => {
      m.readState.mockResolvedValue({ prepared: null, group: dispatchGroup() })
      render()
      await settle()
      m.panel.onAnswer(`question-${index}`)
      render()
      expect(m.dialog.questionId).toBe(`question-${index}`)
      expect(m.push).not.toHaveBeenCalled()
      expect(button('Dispatch two workers with clarification').disabled).toBe(
        true,
      )
    },
  )
  it.each(['unknown', 'active', 'prepared'])(
    'blocks both question actions and competing modes for %s',
    async (kind) => {
      const group = dispatchGroup()
      if (kind === 'unknown') group.outcome_unknown = true
      if (kind === 'active') group.active_run_ids = ['run-answer-0']
      m.readState.mockResolvedValue({
        prepared:
          kind === 'prepared' ? dispatchJob('prepared', 'answer') : null,
        group,
      })
      m.readGroup.mockResolvedValue({ group, reports: [] })
      render()
      await settle()
      expect(m.panel.blocked).toBe(true)
      expect(button('Arrange execution').disabled).toBe(true)
      expect(button('Research with clarification').disabled).toBe(true)
    },
  )
  it('retains failure/unknown lock when the capability disappears and does not silently use legacy data', async () => {
    m.readState.mockRejectedValue(new Error('bad envelope'))
    render()
    await settle()
    expect(html).toContain('Clarification group could not be read')
    props.data.capabilities.question_dispatch_v1 = false
    render()
    await settle()
    expect(button('Arrange execution').disabled).toBe(true)
    expect(m.readState).toHaveBeenCalledTimes(1)
  })
  it('times out hanging reads, then permits only an explicit GET refresh without fabricating empty results', async () => {
    vi.useFakeTimers()
    m.readState.mockImplementationOnce(() => new Promise(() => {}))
    render()
    await settle()
    vi.advanceTimersByTime(15_000)
    await settle()
    expect(html).toContain('Clarification group could not be read')
    expect(button('Arrange execution').disabled).toBe(true)
    button('Check worker clarification state').onClick()
    await settle()
    expect(m.readState).toHaveBeenCalledTimes(2)
    expect(button('Arrange execution').disabled).toBe(false)
  })
  it('does not let stale clicks replace a dirty/busy form or same-Task composer', async () => {
    render()
    await settle()
    const stale = button('Dispatch two workers with clarification')
    m.canOpen.mockReturnValue(false)
    render()
    stale.onClick()
    render()
    expect(m.dialog).toBeUndefined()
  })
  it('restores original prepared operation and dismissal markers without requiring a pending question', async () => {
    m.location = { tab: 'work', questionDispatchRequestId: 'dispatch-initial' }
    m.readState.mockResolvedValue({ prepared: dispatchJob(), group: null })
    render()
    await settle()
    expect(m.dialog.initial).toBe('dispatch-initial')
    m.dialog.onClose(false)
    render()
    expect(m.push).not.toHaveBeenCalled()
  })
  it('restores a Task-level original dismissal receipt after its pending question disappeared', async () => {
    m.location = {
      tab: 'goal',
      questionDispatchDismissRequestId: 'dismiss-request',
    }
    render()
    await settle()
    expect(m.dismissal.initial).toBe('dismiss-request')
    expect(m.dismissal.dispatch).toBe(true)
    expect(m.dismissal.questionId).toBeUndefined()
    expect(button('Arrange execution').disabled).toBe(true)
  })
  it('restores action intent separately from preparation and keeps all competing entry points locked', async () => {
    m.location = {
      tab: 'work',
      questionDispatchActionRequestId: 'dispatch-initial',
    }
    m.readState.mockResolvedValue({ prepared: dispatchJob(), group: null })
    render()
    await settle()
    expect(m.dialog.initial).toBe('dispatch-initial')
    expect(m.dialog.initialAction).toBe(true)
    for (const label of [
      'Arrange execution',
      'Implement & validate',
      'Dispatch two research workers',
      'Research with clarification',
      'Dispatch two workers with clarification',
    ])
      expect(button(label).disabled).toBe(true)
    m.dialog.onClose(false)
    render()
    expect(m.push).not.toHaveBeenCalled()
  })
  it('promotes same-ID preparation to action URL before execute/discard through guarded navigation', async () => {
    m.location = { tab: 'work', questionDispatchRequestId: 'dispatch-initial' }
    render()
    await settle()
    expect(m.dialog.initialAction).toBe(false)
    expect(m.dialog.onActionRequestId('different-request')).toBe(false)
    expect(m.push).not.toHaveBeenCalled()
    expect(m.dialog.onActionRequestId('dispatch-initial')).toBe(true)
    expect(m.push).toHaveBeenCalledWith(
      '#task/task-question?taskTab=work&taskQuestionDispatchActionRequest=dispatch-initial',
      { replace: true },
    )
  })
  it('refreshes every dependent reader and navigates confirmed new answer authorization within the same Task', async () => {
    render()
    await settle()
    button('Dispatch two workers with clarification').onClick()
    render()
    m.dialog.onStarted(dispatchJob('applied', 'answer', 1))
    await settle()
    expect(m.push).toHaveBeenCalledWith(
      '#task/task-question?taskTab=work&taskRun=run-answer-1',
      { replace: true },
    )
    expect(m.read.retry).toHaveBeenCalledOnce()
    expect(m.turns.retry).toHaveBeenCalledOnce()
    expect(m.plans.retry).toHaveBeenCalledOnce()
    expect(props.onChanged).toHaveBeenCalledOnce()
    expect(m.readState).toHaveBeenCalledTimes(2)
  })
  it('ignores unknown and foreign Task authorization callbacks', async () => {
    render()
    await settle()
    button('Dispatch two workers with clarification').onClick()
    render()
    const unknown = dispatchJob('applied')
    unknown.run!.outcome_unknown = true
    m.dialog.onStarted(unknown)
    m.dialog.onStarted({ ...dispatchJob('applied'), task_id: 'foreign-task' })
    expect(m.push).not.toHaveBeenCalled()
    expect(props.onChanged).not.toHaveBeenCalled()
  })
  it('clears private group projections on auth events and ignores a late group read', async () => {
    let resolve: (value: unknown) => void = () => {}
    m.readState.mockResolvedValue({ prepared: null, group: dispatchGroup() })
    m.readGroup.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    render()
    await settle()
    for (const listener of m.listeners.get('mybot:unauthorized')!) listener()
    resolve({ group: dispatchGroup(), reports: [] })
    await settle()
    expect(m.panel).toBeUndefined()
    expect(button('Arrange execution').disabled).toBe(true)
  })
})

describe('Task acceptance composes with existing C02/C03 and conversation guards', () => {
  it('keeps legacy capability-absent Tasks unchanged and performs no acceptance reads', async () => {
    render(); await settle()
    expect(m.readAcceptance).not.toHaveBeenCalled()
    expect(m.acceptancePanel).toBeUndefined()
    expect(button('Review Task delivery')).toBeUndefined()
  })
  it('exposes review in the heading and the same persistent surface across goal/review/conversation tabs', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    render(); await settle()
    expect(html).toContain('Delivery unreviewed')
    expect(m.acceptancePanel.visible).toBe(true)
    button('Review Task delivery').onClick()
    expect(m.push).toHaveBeenLastCalledWith('#task/task-question?taskTab=review')
    m.location = { tab: 'review' }; render(); await settle()
    expect(m.acceptancePanel.visible).toBe(true)
    m.location = { tab: 'conversation' }; render(); await settle()
    expect(m.acceptancePanel.visible).toBe(false)
  })
  it('preserves all existing execution entry guards while acceptance draft or unknown operation is locked', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    render(); await settle()
    m.acceptancePanel.onLockChange(true)
    render(); await settle()
    for (const label of ['Arrange execution', 'Implement & validate',
      'Dispatch two research workers', 'Research with clarification', 'Dispatch two workers with clarification'])
      expect(button(label).disabled).toBe(true)
    m.acceptancePanel.onLockChange(false)
    m.location = { tab: 'review', acceptanceRequestId: 'original-request' }
    render(); await settle()
    for (const label of ['Arrange execution', 'Implement & validate',
      'Dispatch two research workers', 'Research with clarification', 'Dispatch two workers with clarification'])
      expect(button(label).disabled).toBe(true)
    expect(m.acceptancePanel.initial).toBe('original-request')
  })
  it('blocks acceptance candidates for existing prepared, unknown or pending question state', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    m.readState.mockResolvedValue({ prepared: dispatchJob(), group: dispatchGroup() })
    render(); await settle()
    expect(m.acceptancePanel.blocked).toBe(true)
  })
  it('stamps original acceptance request through the shared guard and rejects every competing marker', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    render(); await settle()
    expect(m.acceptancePanel.onRequestId('original-request')).toBe(true)
    expect(m.push).toHaveBeenLastCalledWith(
      '#task/task-question?taskAcceptanceRequest=original-request', { replace: true },
    )
    m.location = { tab: 'review', questionDispatchActionRequestId: 'another-request' }
    render(); await settle()
    m.push.mockClear()
    expect(m.acceptancePanel.onRequestId('original-request')).toBe(false)
    expect(m.push).not.toHaveBeenCalled()
  })
  it('reopens only original receipt reconciliation after capability loss', async () => {
    m.location = { tab: 'review', acceptanceRequestId: 'original-request' }
    props.data.capabilities.task_acceptance_v1 = false
    render(); await settle()
    expect(m.acceptancePanel.initial).toBe('original-request')
    expect(m.acceptancePanel.enabled).toBe(false)
    expect(m.readAcceptance).not.toHaveBeenCalled()
    expect(button('Arrange execution').disabled).toBe(true)
  })
  it('navigates rework to the same Task conversation without creating or replacing a message', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    render(); await settle()
    m.acceptancePanel.onConversation()
    expect(m.push).toHaveBeenLastCalledWith('#task/task-question?taskTab=conversation')
    expect(props.onPrepare).not.toHaveBeenCalled()
    expect(props.onPrepareTurn).toBeUndefined()
  })
  it('clears failed acceptance reads to unknown without manufacturing unreviewed or success', async () => {
    props.data.capabilities.task_acceptance_v1 = true
    m.readAcceptance.mockRejectedValue(new Error('corrupt source'))
    render(); await settle()
    expect(html).toContain('Delivery review unknown')
    expect(m.acceptancePanel.error).toBe(true)
    expect(m.acceptancePanel.current).toBeUndefined()
  })
})
