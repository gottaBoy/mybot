import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TaskWorkspace,
  type TaskWorkspaceProps,
} from '../src/workbench/TaskWorkspace'
import {
  questionJob,
  questionModel,
  questionProject,
  questionRecord,
  questionTask,
} from './question-test-data'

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
      m.effects[index] = { deps, cleanup: fn() }
    })
  },
  lazy: () => (props: any) => {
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
vi.mock('../src/workbench/WorkerQuestionPanel', () => ({
  WorkerQuestionPanel: (props: any) => {
    m.panel = props
    return null
  },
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
let html = ''
const button = (label: string) => m.buttons.find((item) => item.label === label)
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  html = renderToStaticMarkup(createElement(TaskWorkspace, props))
  for (const effect of m.pending.splice(0)) effect()
  return html
}
async function settle() {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve()
    render()
  }
}
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.dialog = m.dismissal = m.panel = undefined
  m.location = { tab: 'goal' }
  m.readQuestion
    .mockReset()
    .mockResolvedValue({ prepared: null, question: null })
  m.readCoding.mockReset().mockResolvedValue(null)
  m.readPi.mockReset().mockResolvedValue(null)
  m.readDispatch.mockReset().mockResolvedValue({ prepared: null })
  m.readSuggestion.mockReset().mockResolvedValue({ prepared: null })
  m.push.mockReset().mockReturnValue(true)
  m.canOpen.mockReset().mockReturnValue(true)
  m.read = {
    busy: false,
    error: undefined,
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
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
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
describe('Task question entry, independent reads and cross-entry locks', () => {
  it('requires the new capability explicitly and opens the same Task lazy dialog', async () => {
    props.data.capabilities.worker_questions_v1 = undefined
    render()
    await settle()
    expect(button('Research with clarification')).toBeUndefined()
    expect(m.readQuestion).not.toHaveBeenCalled()
    props.data.capabilities.worker_questions_v1 = true
    render()
    await settle()
    button('Research with clarification').onClick()
    render()
    expect(m.dialog.task).toEqual(questionTask)
    expect(m.dialog.project).toEqual(questionProject)
    expect(m.dialog.models).toEqual([questionModel])
  })
  it('blocks ordinary, coding and worker execution on pending/failed question index reads', async () => {
    let reject: (value: unknown) => void = () => {}
    m.readQuestion.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    render()
    await settle()
    for (const label of [
      'Arrange execution',
      'Implement & validate',
      'Dispatch two research workers',
      'Research with clarification',
    ])
      expect(button(label).disabled).toBe(true)
    reject(new Error('read failed'))
    await settle()
    expect(html).toContain('Question state could not be read')
    expect(button('Arrange execution').disabled).toBe(true)
    expect(m.readQuestion).toHaveBeenCalledTimes(1)
  })
  it('keeps unresolved state blocked when the capability disappears', async () => {
    m.readQuestion.mockImplementationOnce(() => new Promise(() => {}))
    render()
    await settle()
    props.data.capabilities.worker_questions_v1 = false
    render()
    await settle()
    expect(button('Arrange execution').disabled).toBe(true)
    expect(html).toContain('original request remains locked')
  })
  it('blocks new research and competing execution while the Task latest Run is active', async () => {
    m.read.value.item.run = {
      id: 'run-active',
      task_id: questionTask.id,
      status: 'running',
      created_at: '2026-11-30T00:00:00Z',
    }
    render()
    await settle()
    for (const label of [
      'Research with clarification',
      'Arrange execution',
      'Implement & validate',
      'Dispatch two research workers',
    ])
      expect(button(label).disabled).toBe(true)
  })
  it('turns a hanging state read into an explicit blocked error, with GET-only manual retry', async () => {
    vi.useFakeTimers()
    m.readQuestion.mockImplementationOnce(() => new Promise(() => {}))
    render()
    await settle()
    vi.advanceTimersByTime(15_000)
    await settle()
    expect(html).toContain('Question state could not be read')
    expect(button('Arrange execution').disabled).toBe(true)
    expect(m.readQuestion).toHaveBeenCalledOnce()
    button('Check clarification research state').onClick()
    await settle()
    expect(m.readQuestion).toHaveBeenCalledTimes(2)
    expect(button('Arrange execution').disabled).toBe(false)
  })
  it('reads prepared jobs independently and keeps exact marker on known prepared close', async () => {
    m.readQuestion.mockResolvedValue({
      prepared: questionJob(),
      question: null,
    })
    m.location = { tab: 'work', questionRequestId: 'source-request' }
    render()
    await settle()
    expect(m.dialog.initial).toBe('source-request')
    m.dialog.onClose(false)
    render()
    expect(m.push).not.toHaveBeenCalled()
    expect(button('Arrange execution').disabled).toBe(true)
  })
  it('selects a pending question by exact component ID without putting any answer in history', async () => {
    m.readQuestion.mockResolvedValue({
      prepared: null,
      question: questionRecord(),
    })
    m.read.value.item.run = {
      id: 'run-source',
      task_id: questionTask.id,
      status: 'succeeded',
      created_at: '2026-11-30T00:00:00Z',
    }
    render()
    await settle()
    expect(html).toContain('Latest Run')
    expect(html).toContain('Needs answer')
    expect(m.panel.blocked).toBe(false)
    expect(button('Arrange execution').disabled).toBe(true)
    expect(button('Implement & validate').disabled).toBe(true)
    m.panel.onAnswer('question-one')
    render()
    expect(m.dialog.questionId).toBe('question-one')
    expect(m.push).not.toHaveBeenCalled()
  })
  it('does not overwrite another dirty or busy form guard through a stale click', async () => {
    render()
    await settle()
    const stale = button('Research with clarification')
    m.canOpen.mockReturnValue(false)
    render()
    stale.onClick()
    render()
    expect(m.dialog).toBeUndefined()
    expect(button('Research with clarification').disabled).toBe(true)
  })
  it('keeps pending question actions from replacing a same-Task composer draft', async () => {
    m.readQuestion.mockResolvedValue({
      prepared: null,
      question: questionRecord(),
    })
    render()
    await settle()
    m.canOpen.mockReturnValue(false)
    m.panel.onAnswer('question-one')
    render()
    expect(m.dialog).toBeUndefined()
    m.panel.onDismiss('question-one')
    render()
    expect(m.dismissal).toBeUndefined()
  })
  it('keeps exact dismissal available when prerequisites block a new answer Run', async () => {
    m.readQuestion.mockResolvedValue({
      prepared: null,
      question: questionRecord(),
    })
    m.plans.blocked = true
    render()
    await settle()
    expect(m.panel.blocked).toBe(false)
    expect(m.panel.answerBlocked).toBe(true)
    m.panel.onAnswer('question-one')
    render()
    expect(m.dialog).toBeUndefined()
    m.panel.onDismiss('question-one')
    render()
    expect(m.dismissal.questionId).toBe('question-one')
  })
  it('navigates confirmed answer authorization to a new Run in the SAME Task and refreshes all consumers', async () => {
    render()
    await settle()
    button('Research with clarification').onClick()
    render()
    m.dialog.onStarted(questionJob('applied', 'answer'))
    await settle()
    expect(m.push).toHaveBeenCalledWith(
      '#task/task-question?taskTab=work&taskRun=run-answer',
      { replace: true },
    )
    expect(m.read.retry).toHaveBeenCalledOnce()
    expect(m.turns.retry).toHaveBeenCalledOnce()
    expect(m.plans.retry).toHaveBeenCalledOnce()
    expect(props.onChanged).toHaveBeenCalledOnce()
    expect(m.readQuestion).toHaveBeenCalledTimes(2)
    expect(m.readCoding).toHaveBeenCalledTimes(2)
    expect(m.readDispatch).toHaveBeenCalledTimes(2)
  })
  it('never announces or navigates unknown/stale job authorization', async () => {
    render()
    await settle()
    button('Research with clarification').onClick()
    render()
    const unknown = questionJob('applied')
    unknown.run!.outcome_unknown = true
    m.dialog.onStarted(unknown)
    m.dialog.onStarted({ ...questionJob('applied'), task_id: 'other-task' })
    expect(m.push).not.toHaveBeenCalled()
    expect(props.onChanged).not.toHaveBeenCalled()
  })
  it('uses guarded push after known queue authorization from an unmanaged original entry', async () => {
    render()
    await settle()
    button('Research with clarification').onClick()
    render()
    m.push.mockReturnValueOnce(false).mockReturnValueOnce(true)
    m.dialog.onStarted(questionJob('applied', 'answer'))
    await settle()
    expect(m.push.mock.calls).toEqual([
      [
        '#task/task-question?taskTab=work&taskRun=run-answer',
        { replace: true },
      ],
      ['#task/task-question?taskTab=work&taskRun=run-answer'],
    ])
  })
  it('restores dismissal by original request-only marker without a pending question object', async () => {
    m.location = { tab: 'goal', questionDismissRequestId: 'dismiss-request' }
    render()
    await settle()
    expect(m.dismissal.initial).toBe('dismiss-request')
    expect(m.dismissal.questionId).toBeUndefined()
    expect(button('Arrange execution').disabled).toBe(true)
  })
})
