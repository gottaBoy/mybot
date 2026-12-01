import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuestionDispatchDialog } from '../src/workbench/QuestionDispatchDialog'
import { QuestionDismissDialog } from '../src/workbench/QuestionDismissDialog'
import { ApiError } from '../src/workbench/api'
import {
  dispatchCandidate,
  dispatchGroup,
  dispatchJob,
  dispatchQuestion,
  questionModel,
  questionProject,
  questionTask,
  stamp,
} from './question-dispatch-test-data'

const m = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  effects: [] as any[],
  pendingEffects: [] as any[],
  state: 0,
  ref: 0,
  effect: 0,
  buttons: [] as any[],
  checks: [] as any[],
  inputs: [] as any[],
  selects: [] as any[],
  numbers: [] as any[],
  dialogs: [] as any[],
  draft: {} as any,
  guard: {} as any,
  preview: vi.fn(),
  previewAnswer: vi.fn(),
  prepare: vi.fn(),
  apply: vi.fn(),
  read: vi.fn(),
  source: vi.fn(),
  dismiss: vi.fn(),
  receipt: vi.fn(),
  cancel: vi.fn(),
  confirm: vi.fn(),
  listeners: new Map<string, () => void>(),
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
    m.pendingEffects.push(() => {
      previous?.cleanup?.()
      m.effects[index] = { deps, fn, cleanup: fn() }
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
  AppLoading: (props: any) => createElement('span', null, props.label),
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
  confirmWorkbenchNavigation: () => m.confirm(),
}))
vi.mock('../src/workbench/question-dispatch', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/question-dispatch')
  >('../src/workbench/question-dispatch')),
  previewQuestionDispatch: (...args: any[]) => m.preview(...args),
  previewDispatchAnswer: (...args: any[]) => m.previewAnswer(...args),
  prepareQuestionDispatch: (...args: any[]) => m.prepare(...args),
  applyQuestionDispatch: (...args: any[]) => m.apply(...args),
  fetchQuestionDispatch: (...args: any[]) => m.read(...args),
  dismissDispatchQuestion: (...args: any[]) => m.dismiss(...args),
  fetchDispatchDismissal: (...args: any[]) => m.receipt(...args),
}))
vi.mock('../src/workbench/QuestionDispatchFacts', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/QuestionDispatchFacts')
  >('../src/workbench/QuestionDispatchFacts')),
  fetchDispatchQuestionFacts: (...args: any[]) => m.source(...args),
}))
let props: any,
  component: any,
  html = ''
const button = (label: string) => m.buttons.find((item) => item.label === label)
const check = (prefix: string) =>
  m.checks.find((item) => String(item.label).includes(prefix))
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  m.checks = []
  m.inputs = []
  m.selects = []
  m.numbers = []
  m.dialogs = []
  html = renderToStaticMarkup(createElement(component, props))
  for (const effect of m.pendingEffects.splice(0)) effect()
  return html
}
async function settle() {
  for (let i = 0; i < 14; i++) {
    await Promise.resolve()
    render()
  }
}
const receipt = () => ({
  schema_version: 1,
  unit: 'dispatch_question_dismissal',
  request_id: 'dismiss-request',
  task_id: questionTask.id,
  group_request_id: 'dispatch-initial',
  question_id: 'question-0',
  question_hash: dispatchQuestion().question_hash,
  state: 'applied',
  created_at: stamp,
})
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pendingEffects = []
  m.listeners.clear()
  m.preview.mockReset().mockResolvedValue(dispatchCandidate())
  m.previewAnswer
    .mockReset()
    .mockImplementation(async (_task, question) =>
      dispatchCandidate('answer', question.worker_key === 'reviewer' ? 1 : 0),
    )
  m.prepare
    .mockReset()
    .mockImplementation(async (_task, request, candidate) => ({
      ...dispatchJob(
        'prepared',
        candidate.stage,
        candidate.stage === 'answer' &&
          candidate.config.workers[0].key === 'reviewer'
          ? 1
          : 0,
      ),
      request_id: request,
      group_request_id:
        candidate.stage === 'initial' ? request : 'dispatch-initial',
      candidate,
    }))
  m.apply.mockReset().mockImplementation(async (_task, job, action) => ({
    ...dispatchJob(
      action === 'execute' ? 'applied' : 'discarded',
      job.stage,
      job.stage === 'answer' &&
        job.candidate.config.workers[0].key === 'reviewer'
        ? 1
        : 0,
    ),
    request_id: job.request_id,
    group_request_id: job.group_request_id,
    candidate: job.candidate,
  }))
  m.read
    .mockReset()
    .mockImplementation(async (_task, request) => ({
      ...dispatchJob(),
      request_id: request,
      group_request_id: request,
    }))
  m.source.mockReset().mockImplementation(async (_task, questionId) => ({
    question: dispatchQuestion(Number(questionId.at(-1))),
    source: dispatchJob('applied'),
    group: dispatchGroup(),
  }))
  m.dismiss
    .mockReset()
    .mockImplementation(async (_question, request) => ({
      ...receipt(),
      request_id: request,
    }))
  m.receipt.mockReset().mockResolvedValue(receipt())
  m.cancel.mockReset()
  m.confirm.mockReset()
  component = QuestionDispatchDialog
  props = {
    task: structuredClone(questionTask),
    project: structuredClone(questionProject),
    models: [structuredClone(questionModel)],
    enabled: true,
    executionReady: true,
    scopeKnown: true,
    t: (_zh: string, en: string) => en,
    onClose: vi.fn(),
    onRequestId: vi.fn(() => true),
    onActionRequestId: vi.fn(() => true),
    onStarted: vi.fn(),
  }
  vi.stubGlobal('window', {
    addEventListener: (key: string, listener: () => void) =>
      m.listeners.set(key, listener),
    removeEventListener: (key: string) => m.listeners.delete(key),
  })
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function review() {
  render()
  for (let index = 0; index < 2; index++) {
    const worker = dispatchCandidate().config.workers[index]
    m.inputs
      .filter((item) => item.label === 'Title')
      [index].onChange(worker.title)
    render()
    m.inputs
      .filter((item) => item.label === 'Objective')
      [index].onChange(worker.objective)
    render()
    m.selects[index].onChange(questionModel.id)
    render()
    m.checks.filter((item) => item.label === 'README.md')[index].onChange(true)
    render()
  }
  button('Review worker clarification context').onClick()
  await settle()
}
async function prepare() {
  await review()
  check('I reviewed').onChange(true)
  render()
  button('Prepare worker clarification').onClick()
  await settle()
}
describe('complete dual worker clarification form and original request state', () => {
  it('starts with two empty models and independently freezes two worker inputs before fresh execution consent', async () => {
    render()
    expect(m.selects.map((item) => item.value)).toEqual(['', ''])
    expect(button('Review worker clarification context').disabled).toBe(true)
    await prepare()
    expect(m.preview.mock.calls[0][1]).toEqual(dispatchCandidate().config)
    expect(html).toContain('Worker 1')
    expect(html).toContain('Worker 2')
    expect(html).toContain('3'.repeat(64))
    expect(html).toContain('4'.repeat(64))
    expect(html).toContain('http://fixture.local/model')
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
    check('fresh consent').onChange(true)
    render()
    button('Execute worker clarification').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(props.onActionRequestId).toHaveBeenCalledWith(
      props.onRequestId.mock.calls[0][0],
    )
    expect(props.onStarted).toHaveBeenCalledOnce()
  })
  it.each([0, 1])(
    'answers selected worker %s without exposing the sibling objective, model or question',
    async (index) => {
      props.questionId = `question-${index}`
      render()
      await settle()
      expect(m.source).toHaveBeenCalledWith(
        questionTask.id,
        props.questionId,
        expect.any(AbortSignal),
      )
      expect(m.selects).toHaveLength(0)
      expect(html).toContain(`Independent objective ${index + 1}`)
      expect(html).not.toContain(`Independent objective ${2 - index}`)
      expect(html).not.toContain(`Question from worker ${2 - index}`)
      m.inputs
        .find((item) => item.label === 'This answer')
        .onChange(`Explicit answer ${index + 1}.`)
      render()
      button('Review worker clarification context').onClick()
      await settle()
      expect(m.previewAnswer.mock.calls[0][1]).toEqual(dispatchQuestion(index))
      check('I reviewed').onChange(true)
      render()
      button('Prepare worker clarification').onClick()
      await settle()
      expect(m.apply).not.toHaveBeenCalled()
      expect(check('fresh consent').value).toBe(false)
      check('fresh consent').onChange(true)
      render()
      button('Execute worker clarification').onClick()
      await settle()
      expect(props.onStarted.mock.calls[0][0].run_id).toBe(
        `run-answer-${index}`,
      )
      expect(
        props.onStarted.mock.calls[0][0].candidate.config.workers,
      ).toHaveLength(1)
    },
  )
  it('shows requested and Codex narrowed effective parallelism, and validates key/title edits without remounting a slot', async () => {
    props.models[0].kind = 'codex_cli'
    render()
    m.selects[0].onChange(questionModel.id)
    render()
    expect(html).toContain('Effective parallelism')
    expect(html).toMatch(/Effective parallelism.*1/)
    const keys = m.inputs.filter((item) => item.label === 'Key')
    keys[0].onChange('first-worker')
    render()
    expect(m.inputs.filter((item) => item.label === 'Key')[0].value).toBe(
      'first-worker',
    )
  })
  it.each([
    'model',
    'capability',
    'scope',
    'task',
    'project',
    'credential',
    'execution',
  ])('withdraws prepared consent on %s drift', async (kind) => {
    await prepare()
    check('fresh consent').onChange(true)
    render()
    if (kind === 'model')
      props.models = [{ ...questionModel, endpoint: 'http://changed.local' }]
    if (kind === 'capability') props.enabled = false
    if (kind === 'scope')
      props.currentScope = {
        schema_version: 1,
        task_id: questionTask.id,
        scope_hash: '0'.repeat(64),
      }
    if (kind === 'task')
      props.task = { ...questionTask, goal: 'Changed requirements' }
    if (kind === 'project')
      props.project = { ...questionProject, notes: 'Changed notes' }
    if (kind === 'credential')
      props.models = [{ ...questionModel, key_available: false }]
    if (kind === 'execution') props.executionReady = false
    render()
    await settle()
    expect(check('fresh consent').value).toBe(false)
    expect(button('Execute worker clarification').disabled).toBe(true)
    button('Execute worker clarification').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('restores known answer preparation by original ID with exact sources and unchecked consent', async () => {
    props.initial = 'dispatch-answer-1'
    m.read.mockResolvedValue(dispatchJob('prepared', 'answer', 1))
    render()
    await settle()
    expect(m.read).toHaveBeenCalledWith(
      questionTask.id,
      props.initial,
      expect.any(AbortSignal),
    )
    expect(html).toContain('Explicit answer 2.')
    expect(html).not.toContain('Independent objective 1')
    expect(check('fresh consent').value).toBe(false)
    expect(button('Execute worker clarification').disabled).toBe(true)
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('retains lost preparation original ID through GET404 and never retries POST/discards/unlocks', async () => {
    m.prepare.mockRejectedValueOnce(new Error('lost prepare'))
    await prepare()
    const request = props.onRequestId.mock.calls[0][0]
    m.read.mockRejectedValue(new ApiError(404, 'missing'))
    button('Check original worker clarification request').onClick()
    await settle()
    expect(m.read.mock.calls[0][1]).toBe(request)
    expect(m.prepare).toHaveBeenCalledOnce()
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.guard.getState().busy).toBe(true)
    expect(button('Discard preparation')).toBeUndefined()
    expect(html).toContain('A 404 does not prove')
    m.dialogs[0].onClose()
    expect(props.onClose).not.toHaveBeenCalled()
  })
  it('uses only original GET after lost execution and never reports authorization before confirmation', async () => {
    await prepare()
    m.apply.mockRejectedValueOnce(new Error('lost execute'))
    m.read.mockRejectedValue(new ApiError(404, 'not yet known'))
    check('fresh consent').onChange(true)
    render()
    button('Execute worker clarification').onClick()
    await settle()
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(m.read).toHaveBeenCalledOnce()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('keeps unknown sibling outcome original job GET-only and opens its exact recorded Run in a new tab', async () => {
    const job = dispatchJob('applied')
    job.run!.status = 'interrupted'
    job.run!.outcome_unknown = true
    props.initial = job.request_id
    m.read.mockResolvedValue(job)
    render()
    await settle()
    expect(button('Open read-only Run')).toEqual(
      expect.objectContaining({
        href: '#run/run-initial',
        target: '_blank',
        rel: 'noreferrer',
      }),
    )
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(m.guard.getState().busy).toBe(true)
    expect(button('Discard preparation')).toBeUndefined()
  })
  it('restarts only original-ID GET after StrictMode cleanup and times out a hanging read without unlocking', async () => {
    vi.useFakeTimers()
    props.initial = 'dispatch-initial'
    m.read.mockImplementationOnce(() => new Promise(() => {}))
    render()
    const firstSignal = m.read.mock.calls[0][2]
    const effects = [...m.effects]
    for (const effect of effects) effect?.cleanup?.()
    for (const effect of effects) effect.cleanup = effect.fn()
    await settle()
    expect(firstSignal.aborted).toBe(true)
    expect(m.read).toHaveBeenCalledTimes(2)
    expect(check('fresh consent').value).toBe(false)
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('discards a late preview after scope drift, preserving dirty inputs under the shared navigation guard', async () => {
    let resolve: (value: unknown) => void = () => {}
    m.preview.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    await review()
    expect(m.guard.getState().busy).toBe(true)
    props.executionReady = false
    render()
    await settle()
    resolve(dispatchCandidate())
    await settle()
    expect(button('Prepare worker clarification')).toBeUndefined()
    expect(m.inputs.find((item) => item.label === 'Title').value).toBe(
      'Worker 1',
    )
    m.dialogs[0].onClose()
    render()
    expect(m.draft.keepLabel).toBe('Keep editing')
    m.draft.onKeep()
    render()
    expect(props.onClose).not.toHaveBeenCalled()
  })
  it('clears private facts on auth expiry, retaining original ID and unknown navigation lock', async () => {
    await prepare()
    const request = props.onRequestId.mock.calls[0][0]
    m.listeners.get('mybot:unauthorized')!()
    render()
    expect(html).not.toContain('http://fixture.local/model')
    expect(html).toContain(request)
    expect(m.guard.getState().busy).toBe(true)
    expect(button('Execute worker clarification')).toBeUndefined()
  })
  it('requires original marker admission before prepare and every execute/reconcile action', async () => {
    await review()
    props.onRequestId.mockReturnValue(false)
    check('I reviewed').onChange(true)
    render()
    button('Prepare worker clarification').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    props.onRequestId.mockReturnValue(true)
    check('I reviewed').onChange(true)
    render()
    button('Prepare worker clarification').onClick()
    await settle()
    props.onActionRequestId.mockReturnValue(false)
    check('fresh consent').onChange(true)
    render()
    button('Execute worker clarification').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('explicitly discards only a known prepared answer and keeps the source question', async () => {
    props.initial = 'dispatch-answer-0'
    m.read.mockResolvedValue(dispatchJob('prepared', 'answer'))
    render()
    await settle()
    button('Discard preparation').onClick()
    render()
    button('Confirm discard').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
    expect(props.onClose).toHaveBeenCalledWith(true)
    expect(m.dismiss).not.toHaveBeenCalled()
  })
  it.each(['execute', 'discard'])(
    'keeps a lost %s and exact prepared GET unknown, with no action retry or discard',
    async (action) => {
      await prepare()
      const original = props.onRequestId.mock.calls[0][0]
      m.apply.mockRejectedValue(new Error(`lost ${action}`))
      if (action === 'execute') {
        check('fresh consent').onChange(true)
        render()
        button('Execute worker clarification').onClick()
      } else {
        button('Discard preparation').onClick()
        render()
        button('Confirm discard').onClick()
      }
      await settle()
      expect(props.onActionRequestId).toHaveBeenCalledExactlyOnceWith(original)
      expect(m.read).toHaveBeenCalledWith(
        questionTask.id,
        original,
        expect.any(AbortSignal),
      )
      expect(html).toContain('prepared read may precede an in-flight operation')
      expect(button('Execute worker clarification')).toBeUndefined()
      expect(button('Discard preparation')).toBeUndefined()
      expect(m.guard.getState().busy).toBe(true)
      button('Check original worker clarification request').onClick()
      await settle()
      expect(m.apply).toHaveBeenCalledOnce()
      expect(m.read).toHaveBeenCalledTimes(2)
      expect(props.onStarted).not.toHaveBeenCalled()
    },
  )
  it.each(['prepared', '404'])(
    'action-marker reload keeps original GET %s locked, without POST, execute or discard',
    async (result) => {
      props.initial = 'dispatch-initial'
      props.initialAction = true
      if (result === '404')
        m.read.mockRejectedValue(new ApiError(404, 'not yet known'))
      render()
      await settle()
      expect(props.onActionRequestId).toHaveBeenCalledWith('dispatch-initial')
      expect(props.onRequestId).not.toHaveBeenCalled()
      expect(m.guard.getState().busy).toBe(true)
      expect(button('Execute worker clarification')).toBeUndefined()
      expect(button('Discard preparation')).toBeUndefined()
      expect(m.apply).not.toHaveBeenCalled()
      expect(m.prepare).not.toHaveBeenCalled()
    },
  )
  it.each(['applied', 'discarded'] as const)(
    'settles an action-marker only from an exact known %s receipt',
    async (state) => {
      props.initial = 'dispatch-initial'
      props.initialAction = true
      m.read.mockResolvedValue(dispatchJob(state))
      render()
      await settle()
      expect(m.apply).not.toHaveBeenCalled()
      if (state === 'applied') expect(props.onStarted).toHaveBeenCalledOnce()
      else expect(props.onClose).toHaveBeenCalledWith(true)
    },
  )
  it('sends no execute or discard when same-ID action marker promotion is rejected', async () => {
    await prepare()
    props.onActionRequestId.mockReturnValue(false)
    check('fresh consent').onChange(true)
    render()
    button('Execute worker clarification').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
    button('Discard preparation').onClick()
    render()
    button('Confirm discard').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('retains an exact recorded Run link after subsequent action reconciliation404', async () => {
    props.initial = 'dispatch-initial'
    props.initialAction = true
    const unknown = dispatchJob('applied')
    unknown.run!.status = 'interrupted'
    unknown.run!.outcome_unknown = true
    m.read
      .mockResolvedValueOnce(unknown)
      .mockRejectedValue(new ApiError(404, 'missing'))
    render()
    await settle()
    button('Check original worker clarification request').onClick()
    await settle()
    expect(button('Open read-only Run').href).toBe('#run/run-initial')
    expect(m.guard.getState().busy).toBe(true)
    expect(m.apply).not.toHaveBeenCalled()
  })
})
describe('dispatch dismissal uses shared dialog and Task-scoped receipt', () => {
  function open(initial?: string) {
    component = QuestionDismissDialog
    props = {
      taskId: questionTask.id,
      questionId: initial ? undefined : 'question-0',
      initial,
      dispatch: true,
      enabled: true,
      identity: 'current-group',
      t: (_zh: string, en: string) => en,
      onRequestId: vi.fn(() => true),
      onClose: vi.fn(),
      onDismissed: vi.fn(),
    }
    render()
  }
  it('loads exact group and source question, then requires explicit independent dismissal consent', async () => {
    open()
    await settle()
    expect(button('Confirm dismiss question').disabled).toBe(true)
    check('I consent').onChange(true)
    render()
    button('Confirm dismiss question').onClick()
    await settle()
    expect(m.dismiss).toHaveBeenCalledOnce()
    expect(m.apply).not.toHaveBeenCalled()
    expect(props.onDismissed).toHaveBeenCalledOnce()
  })
  it('reload reads original Task receipt without needing a now-dismissed pending question', async () => {
    open('dismiss-request')
    await settle()
    expect(m.receipt).toHaveBeenCalledWith(
      questionTask.id,
      'dismiss-request',
      expect.any(AbortSignal),
    )
    expect(m.source).not.toHaveBeenCalled()
    expect(m.dismiss).not.toHaveBeenCalled()
    expect(props.onDismissed).toHaveBeenCalledWith(receipt())
  })
  it('keeps lost dismiss POST and404 receipt sticky on the original ID without resend', async () => {
    open()
    await settle()
    m.dismiss.mockRejectedValue(new Error('lost dismissal'))
    check('I consent').onChange(true)
    render()
    button('Confirm dismiss question').onClick()
    await settle()
    const original = props.onRequestId.mock.calls[0][0]
    m.receipt.mockRejectedValue(new ApiError(404, 'unknown'))
    button('Check original dismissal receipt').onClick()
    await settle()
    expect(m.receipt.mock.calls[0][1]).toBe(original)
    expect(m.guard.getState().busy).toBe(true)
    expect(m.dismiss).toHaveBeenCalledOnce()
    expect(html).toContain('A 404 does not prove')
  })
})
