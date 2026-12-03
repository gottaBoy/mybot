import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/workbench/api'
import { RunWorkspace } from '../src/workbench/RunWorkspace'
import { executionDetail, type FixtureMode } from './execution-fixture'
import { testHistoryDetail } from './coding-test-history-fixture'
import { dispatchCandidate, dispatchDetail, dispatchGroup, dispatchJob, questionTask } from './question-dispatch-test-data'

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
  groupRead: {} as any,
  testHistory: undefined as any,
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
  AppLoading: () => null,
  AppDialog: (props: any) => createElement('section', null, props.children),
}))
vi.mock('../src/components/ui/Avatars', () => ({ AppAvatarGroup: () => null }))
vi.mock('../src/workbench/CodingTestHistory', () => ({
  CodingTestHistory: (props: any) => {
    m.testHistory = props
    return createElement('section', null, 'Actual test history')
  },
}))
vi.mock('../src/components/ui/Markdown', () => ({ AppMarkdown: () => null }))
vi.mock('../src/workbench/api', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/api')>(
    '../src/workbench/api',
  )),
  api: (...args: any[]) => m.api(...args),
  post: (...args: any[]) => m.post(...args),
}))
vi.mock('../src/workbench/QuestionDispatchFacts', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/QuestionDispatchFacts')>('../src/workbench/QuestionDispatchFacts')),
  useDispatchGroupFacts: () => m.groupRead,
}))
let props: Parameters<typeof RunWorkspace>[0]
function render() {
  m.state = m.ref = m.effect = m.callback = 0
  m.buttons = []
  m.checkboxes = []
  m.recovery = undefined
  m.testHistory = undefined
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
  m.groupRead = { retry: vi.fn() }
  vi.useFakeTimers()
  vi.stubGlobal('window', { setInterval, clearInterval, location: { href: 'http://localhost/#run/run-initial' },
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })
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

describe('Task delivery evidence source links and acceptance locks', () => {
  it('opens an exact legacy research artifact and rejects a missing source instead of choosing another', async () => {
    const detail = load('research', 'succeeded')
    detail.artifacts = ['artifact-other', 'artifact-source'].map((id) => ({
      id, run_id: detail.run.id, agent_id: 'agent-a', title: id, kind: 'report',
      content: 'Actual source report', decision: 'pending', created_at: '2026-12-01T00:00:00Z',
    }))
    window.location.href = 'http://localhost/#run/run-a?runArtifact=artifact-source'
    render(); await settle()
    expect(render()).toContain('artifact-source')
    window.location.href = 'http://localhost/#run/run-a?runArtifact=artifact-missing'
    m.api.mockResolvedValue({ ...detail })
    button('Refresh run').onClick()
    await settle()
    expect(render()).toContain('The exact source artifact is unavailable')
    expect(button('Accept')).toBeUndefined()
    expect(m.post).not.toHaveBeenCalled()
  })
  it('blocks report decisions, cancel and recovery through the same Run tree during Task acceptance work', async () => {
    const detail = load('research', 'succeeded')
    detail.artifacts = [{ id: 'artifact-source', run_id: detail.run.id, agent_id: 'agent-a',
      title: 'Report', kind: 'report', content: 'Actual report', decision: 'pending', created_at: '2026-12-01T00:00:00Z' }]
    props.externalBlocked = true
    render(); await settle()
    expect(button('Accept').disabled).toBe(true)
    expect(button('Request changes').disabled).toBe(true)
    button('Accept').onClick()
    expect(m.post).not.toHaveBeenCalled()
  })
})

describe('Run actual test attempts', () => {
  it('opens exact prefetched evidence without an API call or mutation', async () => {
    m.api.mockResolvedValue(testHistoryDetail())
    render(); await settle()
    expect(m.testHistory.history.rows).toHaveLength(3)
    const readCount = m.api.mock.calls.length
    m.testHistory.onArtifact('test-artifact-1')
    const html = render()
    expect(html).toContain('Actual attempt 1')
    expect(html).toContain('121')
    expect(m.api.mock.calls).toHaveLength(readCount)
    expect(m.post).not.toHaveBeenCalled()
  })
  it('discards stale evidence clicks after switching Run identity', async () => {
    m.api.mockResolvedValue(testHistoryDetail())
    render(); await settle()
    const stale = m.testHistory.onArtifact
    props.runId = 'run-b'
    render()
    const before = [...m.states]
    stale('test-artifact-1')
    expect(m.states).toEqual(before)
  })
  it('discards a stale click when the same Run refresh replaces the receipt with invalid evidence', async () => {
    const detail = testHistoryDetail()
    m.api.mockResolvedValue(detail)
    render(); await settle()
    const stale = m.testHistory.onArtifact
    const next = structuredClone(detail)
    next.artifacts[1].content = '{broken'
    m.api.mockResolvedValue(next)
    button('Refresh run').onClick()
    await settle()
    const before = [...m.states]
    stale('test-artifact-1')
    expect(m.states).toEqual(before)
  })
  it('shows the newest actual validator as testing rather than reusing an earlier result', async () => {
    const detail = testHistoryDetail()
    detail.run.status = 'running'
    detail.agents[2].status = 'running'
    detail.artifacts.pop()
    m.api.mockResolvedValue(detail)
    render(); await settle()
    expect(render()).toContain('Testing')
    expect(m.testHistory.history.rows.at(-1).result).toBeUndefined()
  })
  it('keeps invalid test evidence distinct from no tests', async () => {
    const detail = testHistoryDetail()
    detail.artifacts[2].agent_id = 'foreign-agent'
    m.api.mockResolvedValue(detail)
    render(); await settle()
    expect(render()).toContain('Invalid evidence')
    expect(m.testHistory.invalid).toBe(true)
    expect(m.testHistory.history).toBeUndefined()
  })
})

describe('schema4 Run group admission and exact source links', () => {
  function queued() {
    const detail = dispatchDetail()
    detail.run.status = 'queued'
    detail.agents = []; detail.calls = []
    const projection = detail.question_dispatch as any
    projection.workers.forEach((attempt: any) => {
      attempt.status = 'queued'; attempt.result = null; attempt.owner_instance_id = null
      attempt.agent_id = null; attempt.call_id = null
      attempt.claimed_at = null; attempt.started_at = null; attempt.ended_at = null
    })
    const source = dispatchJob('applied')
    source.run!.status = 'queued'
    source.workers = projection.workers
    const group = dispatchGroup()
    group.workers.forEach((worker) => { worker.question = null; worker.initial_status = 'queued' })
    group.pending_questions = 0; group.active_run_ids = ['run-initial']
    const facts = { source, group, initial: { detail, candidate: dispatchCandidate(), projection }, reports: [], answers: [] }
    props.runId = detail.run.id; props.expectedTaskId = questionTask.id
    m.api.mockResolvedValue(detail)
    return { detail, facts }
  }
  it('withholds cancel until the exact group read is loaded independently', async () => {
    const { facts } = queued()
    m.groupRead = { busy: true, retry: vi.fn() }
    render(); await settle()
    expect(button('Cancel').disabled).toBe(true)
    m.groupRead = { facts, busy: false, retry: vi.fn() }
    render(); await settle()
    expect(button('Cancel').disabled).toBe(false)
    expect(button('Pause')).toBeUndefined()
    expect(button('Retry & resources')).toBeUndefined()
    expect(button('Resume')).toBeUndefined()
  })
  it('blocks stale cancellation handlers after group read failure or wrong source identity', async () => {
    const { facts } = queued()
    m.groupRead = { facts, retry: vi.fn() }
    render(); await settle()
    const stale = button('Cancel').onClick
    m.groupRead = { error: true, retry: vi.fn() }
    render()
    stale(); render()
    expect(button('Confirm cancellation')).toBeUndefined()
    m.groupRead = { facts: { ...facts, group: { ...facts.group, request_id: 'foreign-group' } }, retry: vi.fn() }
    expect(render()).toContain('Group sources or reviews are unverified')
    expect(button('Cancel').disabled).toBe(true)
    stale()
    expect(m.post).not.toHaveBeenCalled()
  })
  it('opens exact artifact/call links against their actual Run and never renders planner/synthesis stages', async () => {
    const detail = dispatchDetail('answer', 1)
    const source = dispatchJob('applied')
    const group = dispatchGroup(2, 1)
    m.api.mockResolvedValue(detail)
    props.runId = detail.run.id; props.expectedTaskId = detail.task.id
    m.groupRead = { facts: { source, group, answers: [], reports: [] }, retry: vi.fn() }
    window.location.href = 'http://localhost/#run/run-answer-1?runArtifact=artifact-answer-1'
    render(); await settle()
    expect(render()).toContain('data-testid="question-dispatch-run-facts"')
    expect(render()).not.toContain('Agent work stages')
    expect(m.buttons.filter((item) => item.label === 'Open report and review').map((item) => item.href))
      .toEqual(['#run/run-answer-0?runArtifact=artifact-answer-0', '#run/run-answer-1?runArtifact=artifact-answer-1'])
    expect(m.buttons.filter((item) => item.label === 'Open source Call').map((item) => item.href))
      .toEqual(['#run/run-initial?runCall=call-initial-0', '#run/run-answer-0?runCall=call-answer-0',
        '#run/run-initial?runCall=call-initial-1', '#run/run-answer-1?runCall=call-answer-1'])
    expect(button('Accept')).toBeDefined()
    expect(render()).toContain('Both reports require review')
  })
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
