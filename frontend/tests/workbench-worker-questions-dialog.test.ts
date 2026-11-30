import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuestionRunDialog } from '../src/workbench/QuestionRunDialog'
import { QuestionDismissDialog } from '../src/workbench/QuestionDismissDialog'
import { ApiError } from '../src/workbench/api'
import {
  questionCandidate,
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
vi.mock('../src/workbench/worker-questions', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/worker-questions')>(
    '../src/workbench/worker-questions',
  )),
  previewQuestionRun: (...args: any[]) => m.preview(...args),
  previewQuestionAnswer: (...args: any[]) => m.previewAnswer(...args),
  prepareQuestionRun: (...args: any[]) => m.prepare(...args),
  applyQuestionRun: (...args: any[]) => m.apply(...args),
  fetchQuestionJob: (...args: any[]) => m.read(...args),
  dismissWorkerQuestion: (...args: any[]) => m.dismiss(...args),
  fetchQuestionDismissal: (...args: any[]) => m.receipt(...args),
}))
vi.mock('../src/workbench/worker-question-source', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/worker-question-source')
  >('../src/workbench/worker-question-source')),
  fetchWorkerQuestionFacts: (...args: any[]) => m.source(...args),
}))
let props: any
let component: any
let html = ''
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
const dismissalReceipt = () => ({
  schema_version: 1,
  unit: 'worker_question_dismissal',
  request_id: 'dismiss-request',
  task_id: questionTask.id,
  question_id: 'question-one',
  question_hash: 'd'.repeat(64),
  state: 'applied',
  created_at: '2026-11-30T00:01:00Z',
})
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pendingEffects = []
  m.listeners.clear()
  m.preview.mockReset().mockResolvedValue(questionCandidate())
  m.previewAnswer.mockReset().mockResolvedValue(questionCandidate('answer'))
  m.prepare
    .mockReset()
    .mockImplementation(async (_task, request, candidate) => ({
      ...questionJob('prepared', candidate.stage),
      request_id: request,
    }))
  m.apply.mockReset().mockImplementation(async (_task, job, action) => ({
    ...questionJob(action === 'execute' ? 'applied' : 'discarded', job.stage),
    request_id: job.request_id,
    candidate: job.candidate,
  }))
  m.read.mockReset().mockImplementation(async (_task, request) => ({
    ...questionJob(),
    request_id: request,
  }))
  m.source.mockReset().mockResolvedValue({
    question: questionRecord(),
    source: questionJob('applied'),
  })
  m.dismiss.mockReset().mockImplementation(async (_question, request) => ({
    ...dismissalReceipt(),
    request_id: request,
  }))
  m.receipt.mockReset().mockResolvedValue(dismissalReceipt())
  m.cancel.mockReset()
  m.confirm.mockReset()
  component = QuestionRunDialog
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
  m.inputs
    .find((item) => item.label === 'Worker title')
    .onChange(questionCandidate().config.title)
  render()
  m.inputs
    .find((item) => item.label === 'Worker objective')
    .onChange(questionCandidate().config.objective)
  render()
  m.selects[0].onChange(questionModel.id)
  render()
  m.checks.find((item) => item.label === 'README.md').onChange(true)
  render()
  button('Review research context').onClick()
  await settle()
}
async function prepare() {
  await review()
  check('I reviewed').onChange(true)
  render()
  button('Prepare research').onClick()
  await settle()
}
describe('question research initial and answer dialog state machine', () => {
  it('starts with an explicit empty model and requires separate preparation and fresh execution consent', async () => {
    render()
    expect(m.selects[0].value).toBe('')
    expect(button('Review research context').disabled).toBe(true)
    await prepare()
    expect(html).toContain('b'.repeat(64))
    expect(html).toContain('http://fixture.local/model')
    expect(html).toContain('Prepared; no model called')
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
    check('fresh consent').onChange(true)
    render()
    button('Execute research').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(props.onStarted).toHaveBeenCalledOnce()
  })
  it('loads a pending answer by exact ID and freezes question/source/answer plus explicit new budget', async () => {
    props.questionId = 'question-one'
    render()
    await settle()
    expect(m.source).toHaveBeenCalledWith(
      questionTask.id,
      'question-one',
      expect.any(AbortSignal),
    )
    expect(m.selects).toHaveLength(0)
    m.inputs
      .find((item) => item.label === 'This answer')
      .onChange('Use the stable target.')
    render()
    m.numbers
      .find((item) => item.label === 'This Run timeout (minutes)')
      .onChange(5)
    render()
    button('Review research context').onClick()
    await settle()
    expect(m.previewAnswer).toHaveBeenCalledWith(
      props.task,
      questionRecord(),
      {
        answer: 'Use the stable target.',
        max_output_tokens: 1800,
        call_timeout_seconds: 120,
        minutes: 5,
      },
      questionCandidate(),
      expect.any(AbortSignal),
    )
    expect(html).toContain(questionRecord().question)
    expect(html).toContain(questionRecord().reason)
    expect(html).toContain('Use the stable target.')
    check('I reviewed').onChange(true)
    render()
    button('Prepare research').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
    check('fresh consent').onChange(true)
    render()
    button('Execute research').onClick()
    await settle()
    expect(props.onStarted.mock.calls[0][0].run_id).toBe('run-answer')
  })
  it('blocks malformed/error source reads without displaying an empty unlocked answer form', async () => {
    props.questionId = 'question-one'
    m.source.mockRejectedValue(new Error('invalid source'))
    render()
    expect(m.guard.getState().busy).toBe(true)
    await settle()
    expect(button('Review research context')).toBeUndefined()
    expect(html).toContain('Answering is blocked')
    expect(m.previewAnswer).not.toHaveBeenCalled()
  })
  it('retains the original lost prepare ID and GET404 cannot unlock or resend', async () => {
    await review()
    m.prepare.mockRejectedValueOnce(new Error('lost response'))
    check('I reviewed').onChange(true)
    render()
    button('Prepare research').onClick()
    await settle()
    const request = props.onRequestId.mock.calls[0][0]
    expect(m.prepare).toHaveBeenCalledOnce()
    m.read.mockRejectedValue(new ApiError(404, 'missing'))
    button('Check original research request').onClick()
    await settle()
    expect(m.read.mock.calls.every((call) => call[1] === request)).toBe(true)
    expect(m.guard.getState().busy).toBe(true)
    expect(button('Discard preparation')).toBeUndefined()
    expect(html).toContain('A 404 does not prove')
    m.dialogs[0].onClose()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(m.prepare).toHaveBeenCalledTimes(1)
  })
  it('restores prepared answer facts by original request and requires fresh consent on reopen', async () => {
    props.initial = 'answer-request'
    m.read.mockResolvedValue(questionJob('prepared', 'answer'))
    render()
    await settle()
    expect(html).toContain('Use the stable target.')
    expect(check('fresh consent').value).toBe(false)
    check('fresh consent').onChange(true)
    render()
    expect(button('Execute research').disabled).toBe(false)
  })
  it('restarts GET-only after StrictMode cleanup with no stuck operation', async () => {
    props.initial = 'source-request'
    m.read.mockImplementationOnce(() => new Promise(() => {}))
    render()
    const firstSignal = m.read.mock.calls[0][2]
    const effects = [...m.effects]
    for (const effect of effects) effect?.cleanup?.()
    for (const effect of effects) effect.cleanup = effect.fn()
    await settle()
    expect(firstSignal.aborted).toBe(true)
    expect(m.read).toHaveBeenCalledTimes(2)
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
  })
  it('times out a hanging original-ID read without unlocking, then permits another GET check', async () => {
    vi.useFakeTimers()
    props.initial = 'source-request'
    m.read.mockImplementationOnce(() => new Promise(() => {}))
    render()
    const signal = m.read.mock.calls[0][2]
    vi.advanceTimersByTime(15_000)
    render()
    expect(signal.aborted).toBe(true)
    expect(button('Check original research request').disabled).toBe(false)
    expect(m.guard.getState().busy).toBe(true)
    button('Check original research request').onClick()
    await settle()
    expect(m.read).toHaveBeenCalledTimes(2)
    expect(check('fresh consent').value).toBe(false)
    expect(m.prepare).not.toHaveBeenCalled()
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
      props.task = { ...questionTask, goal: 'Changed requirement' }
    if (kind === 'project')
      props.project = { ...questionProject, notes: 'Changed notes' }
    if (kind === 'credential')
      props.models = [{ ...questionModel, key_available: false }]
    if (kind === 'execution') props.executionReady = false
    render()
    await settle()
    expect(check('fresh consent').value).toBe(false)
    expect(button('Execute research').disabled).toBe(true)
    button('Execute research').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('clears hardauth private projections while preserving original IDs and unknown navigation lock', async () => {
    await prepare()
    const request = props.onRequestId.mock.calls[0][0]
    m.listeners.get('mybot:unauthorized')!()
    render()
    expect(html).not.toContain('http://fixture.local/model')
    expect(html).toContain(request)
    expect(m.guard.getState().busy).toBe(true)
    expect(button('Execute research')).toBeUndefined()
  })
  it('leaves an applied unknown Run GET-only with a new-tab recorded Run link on the original dialog', async () => {
    const unknown = questionJob('applied')
    unknown.result = null
    unknown.run = {
      id: unknown.run_id!,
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
        href: '#run/run-source',
        target: '_blank',
        rel: 'noreferrer',
      }),
    )
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(button('Discard preparation')).toBeUndefined()
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('checks lost execute by GET without reporting success before known queue authorization', async () => {
    await prepare()
    m.apply.mockRejectedValueOnce(new Error('lost execute'))
    m.read.mockRejectedValueOnce(new ApiError(404, 'not yet known'))
    check('fresh consent').onChange(true)
    render()
    button('Execute research').onClick()
    await settle()
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(m.apply).toHaveBeenCalledOnce()
    expect(m.read).toHaveBeenCalledOnce()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('discards a late preview after binding drift without changing input or calling a model', async () => {
    let resolve: (value: unknown) => void = () => {}
    m.preview.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    await review()
    props.models = [{ ...questionModel, endpoint: 'http://changed.local' }]
    render()
    await settle()
    resolve(questionCandidate())
    await settle()
    expect(button('Prepare research')).toBeUndefined()
    expect(m.inputs.find((item) => item.label === 'Worker title').value).toBe(
      questionCandidate().config.title,
    )
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('explicit known prepared answer discard keeps the pending source question readable', async () => {
    props.initial = 'answer-request'
    m.read.mockResolvedValue(questionJob('prepared', 'answer'))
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
  it('keeps dirty input under shared Escape/close navigation guard and busy preview cannot be replaced', async () => {
    await review()
    m.dialogs[0].onClose()
    render()
    expect(m.draft.keepLabel).toBe('Keep editing')
    m.draft.onKeep()
    render()
    expect(button('Prepare research')).toBeDefined()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(m.guard.getState()).toEqual({ dirty: true, busy: false })
    m.guard.onBlocked({ kind: 'push', href: '#models' })
    render()
    m.draft.onKeep()
    render()
    expect(m.confirm).not.toHaveBeenCalled()
    button('Back to edit').onClick()
    render()
    m.preview.mockImplementationOnce(() => new Promise(() => {}))
    button('Review research context').onClick()
    await settle()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('does not send prepare if original marker admission rejects a competing request', async () => {
    await review()
    props.onRequestId.mockReturnValue(false)
    check('I reviewed').onChange(true)
    render()
    button('Prepare research').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(html).toContain('Preparation was not sent')
  })
  it('rechecks exact marker admission before prepared execution or reconciliation', async () => {
    await prepare()
    check('fresh consent').onChange(true)
    render()
    props.onRequestId.mockReturnValue(false)
    button('Execute research').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(check('fresh consent').value).toBe(false)
    expect(html).toContain('original request address does not match')
  })
})
describe('explicit dismissal and receipt recovery', () => {
  function openDismiss(initial?: string) {
    component = QuestionDismissDialog
    props = {
      taskId: questionTask.id,
      questionId: initial ? undefined : 'question-one',
      initial,
      enabled: true,
      identity: 'current-identity',
      t: (_zh: string, en: string) => en,
      onRequestId: vi.fn(() => true),
      onClose: vi.fn(),
      onDismissed: vi.fn(),
    }
    render()
  }
  it('requires independent exact question read and explicit consent; dismissal calls no model', async () => {
    openDismiss()
    await settle()
    expect(button('Confirm dismiss question').disabled).toBe(true)
    check('I consent').onChange(true)
    render()
    button('Confirm dismiss question').onClick()
    await settle()
    expect(m.dismiss).toHaveBeenCalledOnce()
    expect(props.onDismissed).toHaveBeenCalledOnce()
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('keeps lost dismissal and404 receipt locked without a replay', async () => {
    openDismiss()
    await settle()
    m.dismiss.mockRejectedValueOnce(new Error('lost dismissal'))
    check('I consent').onChange(true)
    render()
    button('Confirm dismiss question').onClick()
    await settle()
    const original = props.onRequestId.mock.calls[0][0]
    m.receipt.mockRejectedValue(new ApiError(404, 'not yet known'))
    button('Check original dismissal receipt').onClick()
    await settle()
    expect(m.receipt.mock.calls[0][1]).toBe(original)
    expect(html).toContain('A 404 does not prove')
    expect(m.dismiss).toHaveBeenCalledOnce()
    expect(m.guard.getState().busy).toBe(true)
  })
  it('reload reads only the original Task-level receipt even without the old question in memory', async () => {
    openDismiss('dismiss-request')
    await settle()
    expect(m.receipt).toHaveBeenCalledWith(
      questionTask.id,
      'dismiss-request',
      expect.any(AbortSignal),
    )
    expect(m.source).not.toHaveBeenCalled()
    expect(m.dismiss).not.toHaveBeenCalled()
    expect(props.onDismissed).toHaveBeenCalledWith(dismissalReceipt())
  })
  it('restarts receipt GET after StrictMode cleanup and never posts a dismissal', async () => {
    m.receipt.mockImplementationOnce(() => new Promise(() => {}))
    openDismiss('dismiss-request')
    const firstSignal = m.receipt.mock.calls[0][2]
    const effects = [...m.effects]
    for (const effect of effects) effect?.cleanup?.()
    for (const effect of effects) effect.cleanup = effect.fn()
    await settle()
    expect(firstSignal.aborted).toBe(true)
    expect(m.receipt).toHaveBeenCalledTimes(2)
    expect(m.dismiss).not.toHaveBeenCalled()
    expect(props.onDismissed).toHaveBeenCalledOnce()
  })
  it('restarts only receipt GET after StrictMode and invalidates consent on capability drift', async () => {
    openDismiss()
    await settle()
    check('I consent').onChange(true)
    render()
    props.enabled = false
    render()
    await settle()
    expect(button('Confirm dismiss question').disabled).toBe(true)
    expect(check('I consent').value).toBe(false)
  })
})
