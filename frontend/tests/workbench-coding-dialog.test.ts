import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { CodingRunDialog } from '../src/workbench/CodingRunDialog'
import { ApiError } from '../src/workbench/api'
import {
  reconciliationComparison,
  reconciledCandidate,
} from './coding-reconciliation-fixture'
import { codingReport, codingReportRef } from './coding-report-fixture'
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
  areas: [] as any[],
  selects: [] as any[],
  checkpointPicker: {} as any,
  baseline: {} as any,
  reportPicker: {} as any,
  compare: vi.fn(),
  dialog: {} as any,
  guard: {} as any,
  preview: vi.fn(),
  prepare: vi.fn(),
  apply: vi.fn(),
  read: vi.fn(),
  push: vi.fn(),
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
  useEffect: (fn: any, deps: any[]) => {
    const i = m.effect++,
      before = m.effects[i]
    if (before && deps.every((v, k) => Object.is(v, before.deps[k]))) return
    m.pending.push(() => {
      before?.cleanup?.()
      m.effects[i] = { deps, cleanup: fn() }
    })
  },
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (p: any) => {
    m.buttons.push(p)
    return createElement('button', { disabled: p.disabled }, p.label)
  },
  AppCheckbox: (p: any) => {
    m.checks.push(p)
    return createElement('input', {
      type: 'checkbox',
      checked: p.value,
      readOnly: true,
    })
  },
  AppDialog: (p: any) => {
    m.dialog = p
    return createElement('section', null, p.children)
  },
  AppNumber: () => null,
  AppSelect: (props: any) => {
    m.selects.push(props)
    return null
  },
  AppTextArea: (props: any) => {
    m.areas.push(props)
    return null
  },
}))
vi.mock('../src/workbench/CodingCheckpointPicker', () => ({
  CodingCheckpointPicker: (props: any) => {
    m.checkpointPicker = props
    return null
  },
}))
vi.mock('../src/workbench/CodingReportPicker', () => ({
  CodingReportPicker: (props: any) => { m.reportPicker = props; return null },
}))
vi.mock('../src/workbench/CodingBaselineResolution', () => ({
  CodingBaselineResolution: (props: any) => {
    m.baseline = props
    return createElement(
      'section',
      null,
      props.stale ? 'Comparison stale' : 'Comparison current',
    )
  },
}))
vi.mock('../src/workbench/coding-reconciliation', async () => ({
  ...(await vi.importActual<
    typeof import('../src/workbench/coding-reconciliation')
  >('../src/workbench/coding-reconciliation')),
  compareCodingBaseline: (...args: any[]) => m.compare(...args),
}))
vi.mock('../src/components/ui/DraftGuard', () => ({
  AppDraftGuard: () => null,
}))
vi.mock('../src/workbench/navigation-guard', () => ({
  registerWorkbenchNavigationBlocker: (guard: any) => {
    m.guard = guard
    return () => {}
  },
  pushWorkbenchNavigation: (...args: any[]) => m.push(...args),
  cancelWorkbenchNavigation: () => {},
  confirmWorkbenchNavigation: () => false,
}))
vi.mock('../src/workbench/coding', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/coding')>(
    '../src/workbench/coding',
  )),
  previewCoding: (...args: any[]) => m.preview(...args),
  prepareCoding: (...args: any[]) => m.prepare(...args),
  applyCoding: (...args: any[]) => m.apply(...args),
  fetchCoding: (...args: any[]) => m.read(...args),
}))
const candidate: any = {
  config: {
    model_id: 'model-a',
    writable: ['code.py'],
    tests: ['test_code.py'],
    max_rounds: 2,
    test_timeout: 10,
    max_output_tokens: 8192,
  },
  candidate_hash: 'a'.repeat(64),
  snapshot: {
    task_id: 'task-a',
    goal: 'Change source',
    acceptance: 'Tests pass',
    notes: '',
    files: [
      { path: 'code.py', content: '<script>unsafe()</script>', bytes: 25 },
    ],
    profile: 'python-unittest',
    model: {
      id: 'model-a',
      name: 'Model',
      model: 'm',
      kind: 'chat_completions',
      endpoint: 'http://127.0.0.1:9999/v1',
    },
  },
}
const job: any = {
  request_id: 'original-coding-id',
  task_id: 'task-a',
  candidate_hash: candidate.candidate_hash,
  state: 'prepared',
  run_id: null,
  created_at: '2026-11-25T00:00:00Z',
  candidate,
}
let props: any,
  html = ''
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  m.checks = []
  m.areas = []
  m.selects = []
  m.checkpointPicker = {}
  m.baseline = {}
  html = renderToStaticMarkup(createElement(CodingRunDialog, props))
  for (const fn of m.pending.splice(0)) fn()
  return html
}
async function settle() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve()
    render()
  }
}
const button = (name: string) => m.buttons.find((b) => b.label === name)
describe('explicit research handoff in the existing implementation dialog', () => {
  const adopted = () => ({
    ...candidate, config: { ...candidate.config, report_refs: [codingReportRef] },
    snapshot: { ...candidate.snapshot, reports: [codingReport] },
  })
  async function reviewFinding() {
    props.reportsEnabled = true
    render()
    m.reportPicker.onChange([codingReportRef])
    render()
    m.preview.mockResolvedValue(adopted())
    await button('Review sources & test environment').onClick()
    await settle()
  }
  it('requires a selected report for the dedicated handoff while preserving ordinary coding', async () => {
    props.reportsRequired = true
    props.reportsEnabled = true
    render()
    const stale = button('Review sources & test environment')
    expect(stale.disabled).toBe(true)
    await stale.onClick()
    expect(m.preview).not.toHaveBeenCalled()
    render()
    expect(html).toContain('Select at least one accepted research report')
    m.reportPicker.onChange([codingReportRef])
    render()
    expect(button('Review sources & test environment').disabled).toBe(false)
  })
  it('selects explicitly, invalidates old preview and displays the exact body before consent', async () => {
    await reviewFinding()
    expect(m.preview.mock.calls[0][1].report_refs).toEqual([codingReportRef])
    expect(html).toContain('Findings adopted for this implementation')
    expect(html).toContain('&lt;script&gt;untrusted()&lt;/script&gt;')
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.guard.getState().dirty).toBe(true)
    m.checks[0].onChange(true)
    render()
    m.reportPicker.onChange(undefined)
    render()
    expect(button('Confirm implementation & tests')).toBeUndefined()
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('blocks stale callbacks after capability withdrawal but retains the source choice', async () => {
    await reviewFinding()
    const stale = button('Confirm implementation & tests')
    m.checks[0].onChange(true)
    props.reportsEnabled = false
    render()
    await stale.onClick()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    expect(html).toContain('does not admit research handoff')
    expect(html).toContain(codingReport.content.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
  })
  it('reopens the original frozen candidate with fresh consent even when current report reads are unavailable', async () => {
    props.initial = job.request_id
    m.read.mockResolvedValue({ ...job, candidate: adopted() })
    render()
    await settle()
    expect(m.read.mock.calls[0][1]).toBe(job.request_id)
    expect(html).toContain('Accepted research')
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('does not execute when handoff capability is withdrawn while preparation is in flight', async () => {
    await reviewFinding()
    m.checks[0].onChange(true)
    render()
    let finish: ((value: any) => void) | undefined
    m.prepare.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const sending = button('Confirm implementation & tests').onClick()
    await Promise.resolve()
    props.reportsEnabled = false
    render()
    finish?.({ ...job, candidate: adopted() })
    await sending
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Discard this preparation')).toBeDefined()
  })
})
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  m.preview.mockReset().mockResolvedValue(candidate)
  m.prepare
    .mockReset()
    .mockImplementation(async (_task, id) => ({ ...job, request_id: id }))
  m.apply.mockReset().mockImplementation(async (_task, prepared, action) => ({
    ...prepared,
    state: action === 'execute' ? 'applied' : 'discarded',
    run_id: action === 'execute' ? 'run-a' : null,
  }))
  m.read.mockReset().mockResolvedValue(job)
  m.compare.mockReset().mockResolvedValue(reconciliationComparison)
  m.push.mockReset().mockReturnValue(true)
  vi.stubGlobal('window', {
    location: { href: 'http://localhost/#task/task-a' },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  props = {
    task: { id: 'task-a', title: 'Task', files: ['code.py', 'test_code.py'] },
    models: [{ id: 'model-a' }],
    t: (_zh: string, en: string) => en,
    onClose: vi.fn(),
    onStarted: vi.fn(),
  }
})
async function chooseChangedBase() {
  props.continuationEnabled = true
  props.reconciliationEnabled = true
  render()
  m.selects
    .find((select) => select.label === 'Implementation starting point')
    .onChange('checkpoint')
  render()
  m.checkpointPicker.onChange({ id: 'checkpoint-a', sha256: 'a'.repeat(64) })
  render()
  m.areas
    .find((area) => area.label === 'Requirements for this implementation')
    .onChange(reconciliationComparison.config.continuation!.instruction)
  render()
  await button('Compare & resolve baseline changes').onClick()
  await settle()
}
describe('changed-base manual resolution confirmation', () => {
  it.each(['task', 'model'])(
    'discards a late preview after %s identity changes and preserves manual drafts',
    async (changed) => {
      await chooseChangedBase()
      m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
      render()
      let finish: ((value: any) => void) | undefined
      m.preview.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      const pending = button('Review sources & test environment').onClick()
      await settle()
      if (changed === 'task')
        props.task = { ...props.task, goal: 'Changed task requirements' }
      else
        props.models = [
          { ...props.models[0], endpoint: 'http://127.0.0.1:9998/v1' },
        ]
      render()
      await settle()
      finish?.(reconciledCandidate())
      await pending
      await settle()
      expect(m.preview).toHaveBeenCalledOnce()
      expect(button('Confirm implementation & tests')).toBeUndefined()
      expect(m.checks).toHaveLength(0)
      expect(m.baseline.stale).toBe(true)
      expect(m.baseline.drafts['code.py'].content).toBe('x=3\n')
      expect(html).toContain('The stale preview was discarded')
      expect(m.prepare).not.toHaveBeenCalled()
      expect(m.apply).not.toHaveBeenCalled()
    },
  )
  it('blocks a retained confirmation handler immediately after a changed binding', async () => {
    await chooseChangedBase()
    m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
    render()
    m.preview.mockResolvedValue(reconciledCandidate())
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    const staleConfirm = button('Confirm implementation & tests').onClick
    props.task = { ...props.task, goal: 'Changed task requirement' }
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await staleConfirm()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('keeps a persisted reconciliation candidate executable after presentation inputs change', async () => {
    props.initial = job.request_id
    props.continuationEnabled = true
    props.reconciliationEnabled = true
    m.read.mockResolvedValue({ ...job, candidate: reconciledCandidate() })
    render()
    await settle()
    props.task = {
      ...props.task,
      goal: 'Current task changed after preparation',
    }
    props.models = [{ ...props.models[0], name: 'Changed visible model name' }]
    render()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(false)
    await button('Confirm implementation & tests').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).toHaveBeenCalledWith(
      'task-a',
      expect.objectContaining({ candidate: reconciledCandidate() }),
      'execute',
      expect.any(AbortSignal),
    )
  })
  it('does not expose baseline resolution without explicit capability', () => {
    props.continuationEnabled = true
    render()
    m.selects
      .find((select) => select.label === 'Implementation starting point')
      .onChange('checkpoint')
    render()
    expect(button('Compare & resolve baseline changes')).toBeUndefined()
    expect(m.compare).not.toHaveBeenCalled()
  })
  it('compares only explicitly and requires a choice for every writable file before preview', async () => {
    await chooseChangedBase()
    expect(m.compare).toHaveBeenCalledOnce()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.preview).not.toHaveBeenCalled()
    expect(m.guard.getState().dirty).toBe(true)
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview).not.toHaveBeenCalled()
    m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
    render()
    m.preview.mockResolvedValue(reconciledCandidate())
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[0][1].continuation.reconciliation).toEqual(
      reconciledCandidate().config.continuation!.reconciliation,
    )
    expect(m.checks.at(-1).value).toBe(false)
    expect(html).toContain('Adopted current project base')
  })
  it('preserves manual content across config edits but requires a new comparison and fresh choices', async () => {
    await chooseChangedBase()
    m.baseline.onChange('code.py', {
      source: 'manual',
      content: 'retained draft',
    })
    render()
    m.areas
      .find((area) => area.label === 'Requirements for this implementation')
      .onChange('Changed explicit instructions')
    render()
    expect(m.baseline.stale).toBe(true)
    expect(m.baseline.drafts['code.py'].content).toBe('retained draft')
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview).not.toHaveBeenCalled()
    m.compare.mockImplementation(async (_task, config) => ({
      ...reconciliationComparison,
      config,
    }))
    await button('Compare the three baselines again').onClick()
    await settle()
    expect(m.baseline.stale).toBe(false)
    expect(m.baseline.drafts['code.py']).toEqual({ content: 'retained draft' })
    expect(html).toContain('choose content for every editable file again')
  })
  it('keeps resolution drafts on a stale-current409 without retrying or preparing', async () => {
    await chooseChangedBase()
    m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
    render()
    m.preview.mockRejectedValue(
      new ApiError(409, 'changed', {
        code: 'coding_reconciliation_current_changed',
      }),
    )
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.baseline.stale).toBe(true)
    expect(m.baseline.drafts['code.py'].content).toBe('x=3\n')
    expect(html).toContain('Manual content is retained')
    expect(m.compare).toHaveBeenCalledOnce()
    expect(m.preview).toHaveBeenCalledOnce()
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('preserves unknown reconciliation requests and GET never implicitly executes', async () => {
    await chooseChangedBase()
    m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
    render()
    m.preview.mockResolvedValue(reconciledCandidate())
    m.prepare.mockRejectedValueOnce(new Error('lost preparation'))
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    const id = m.prepare.mock.calls[0][1]
    m.read.mockResolvedValue({
      ...job,
      request_id: id,
      candidate: reconciledCandidate(),
    })
    await button('Check original implementation').onClick()
    await settle()
    expect(m.prepare).toHaveBeenCalledOnce()
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.read.mock.calls[0][1]).toBe(id)
    expect(m.checks.at(-1).value).toBe(false)
  })
  it('lets a frozen reconciled candidate be discarded after capability loss', async () => {
    props.initial = job.request_id
    m.read.mockResolvedValue({ ...job, candidate: reconciledCandidate() })
    render()
    await settle()
    expect(html).toContain('This server does not admit baseline reconciliation')
    m.checks.at(-1).onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('reports the128KiB request boundary without deleting manual content', async () => {
    await chooseChangedBase()
    m.baseline.onChange('code.py', { source: 'manual', content: 'x=3\n' })
    render()
    m.preview.mockRejectedValue(new ApiError(413, 'too large'))
    await button('Review sources & test environment').onClick()
    await settle()
    expect(html).toContain('The request exceeds 128 KiB')
    expect(m.baseline.drafts['code.py'].content).toBe('x=3\n')
    expect(m.prepare).not.toHaveBeenCalled()
  })
})
afterEach(() => {
  for (const value of m.effects) value?.cleanup?.()
  vi.unstubAllGlobals()
})
describe('isolated coding confirmation', () => {
  it('keeps a frozen scoped coding candidate available for discard when current child evidence changes', async () => {
    const scoped = {
      ...candidate,
      snapshot: {
        ...candidate.snapshot,
        task_plan_scope: {
          schema_version: 1,
          task_id: 'task-a',
          scope_hash: 'a'.repeat(64),
        },
      },
    }
    props.initial = job.request_id
    props.nestedEnabled = true
    props.currentTaskPlanScope = scoped.snapshot.task_plan_scope
    m.read.mockResolvedValue({ ...job, candidate: scoped })
    render()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    const staleExecute = button('Confirm implementation & tests').onClick
    props.currentTaskPlanScope = {
      ...scoped.snapshot.task_plan_scope,
      scope_hash: 'b'.repeat(64),
    }
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await staleExecute()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('does not prepare a formerly flat candidate after its Task becomes part of a nested scope', async () => {
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    const staleExecute = button('Confirm implementation & tests').onClick
    props.nestedEnabled = true
    props.currentTaskPlanScope = {
      schema_version: 1,
      task_id: 'task-a',
      scope_hash: 'a'.repeat(64),
    }
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await staleExecute()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(button('Confirm implementation & tests')).toBeUndefined()
  })
  it.each([undefined, false])(
    'keeps Node unavailable unless its independent capability is explicit: %j',
    async (nodeEnabled) => {
      props.pytestEnabled = true
      props.nodeEnabled = nodeEnabled
      render()
      const selector = m.selects.find(
        (select) => select.label === 'Test profile',
      )
      expect(selector.options.map((option: any) => option.value)).toEqual([
        'python-unittest',
        'python-pytest',
      ])
      selector.onChange('node-test')
      render()
      expect(
        m.selects.find((select) => select.label === 'Test profile').value,
      ).toBe('python-unittest')
      await button('Review sources & test environment').onClick()
      await settle()
      expect(m.preview.mock.calls[0][1]).not.toHaveProperty('profile')
    },
  )
  it('preserves source and test path edits while changing profiles and rejects unsupported Node tests', async () => {
    props.nodeEnabled = true
    render()
    m.areas
      .find((area) => area.label === 'Editable files (one per line)')
      .onChange('draft-source.py')
    render()
    m.areas
      .find((area) => area.label === 'Immutable test files (one per line)')
      .onChange('draft-test.js')
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('node-test')
    render()
    expect(
      m.areas.find((area) => area.label === 'Editable files (one per line)')
        .value,
    ).toBe('draft-source.py')
    expect(
      m.areas.find(
        (area) => area.label === 'Immutable test files (one per line)',
      ).value,
    ).toBe('draft-test.js')
    expect(m.guard.getState().dirty).toBe(true)
    await button('Review sources & test environment').onClick()
    await settle()
    expect(html).toContain('requires explicitly selected .mjs/.cjs test files')
    expect(m.preview).not.toHaveBeenCalled()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-unittest')
    render()
    expect(
      m.areas.find(
        (area) => area.label === 'Immutable test files (one per line)',
      ).value,
    ).toBe('draft-test.js')
  })
  it('requires fresh consent after selecting Node and explicitly returns to the omitted legacy profile', async () => {
    await chooseNode()
    expect(m.preview.mock.calls[0][1].profile).toBe('node-test')
    expect(html).toContain('Node.js node:test')
    m.checks.at(-1).onChange(true)
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-unittest')
    render()
    expect(button('Confirm implementation & tests')).toBeUndefined()
    expect(
      m.areas.find(
        (area) => area.label === 'Immutable test files (one per line)',
      ).value,
    ).toBe('test_code.mjs')
    m.preview.mockResolvedValue(candidate)
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[1][1]).not.toHaveProperty('profile')
    expect(m.checks.at(-1).value).toBe(false)
  })
  it('revokes a baseline comparison after changing the test profile while preserving manual drafts', async () => {
    props.nodeEnabled = true
    await chooseChangedBase()
    m.baseline.onChange('code.py', {
      source: 'manual',
      content: 'retained manual draft',
    })
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('node-test')
    render()
    expect(m.baseline.stale).toBe(true)
    expect(m.baseline.drafts['code.py'].content).toBe('retained manual draft')
    expect(m.compare).toHaveBeenCalledOnce()
    expect(m.preview).not.toHaveBeenCalled()
  })
  it('blocks a prepared Node candidate after capability loss but retains original GET and discard', async () => {
    const selected = nodeDialogCandidate()
    props.initial = job.request_id
    props.nodeEnabled = true
    m.read.mockResolvedValue({ ...job, candidate: selected })
    render()
    await settle()
    m.checks.at(-1).onChange(true)
    render()
    const staleExecute = button('Confirm implementation & tests').onClick
    props.nodeEnabled = false
    render()
    expect(html).toContain('This server does not admit Node.js node:test')
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await staleExecute()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Check original implementation').onClick()
    await settle()
    expect(m.read.mock.calls.at(-1)[1]).toBe(job.request_id)
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('does not execute Node when the capability disappears while preparing it', async () => {
    await chooseNode()
    let finish: ((value: any) => void) | undefined
    m.prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    m.checks.at(-1).onChange(true)
    render()
    const pending = button('Confirm implementation & tests').onClick()
    await settle()
    props.nodeEnabled = false
    render()
    finish?.({
      ...job,
      request_id: m.prepare.mock.calls[0][1],
      candidate: nodeDialogCandidate(),
    })
    await pending
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Discard this preparation')).toBeDefined()
  })
  it.each([
    [
      'coding_node_unavailable',
      'Node.js is unavailable in this execution environment',
    ],
    ['coding_node_sandbox_unavailable', 'cannot confine Node.js node:test'],
  ])(
    'reports %s precisely without fallback or automatic preparation',
    async (code, message) => {
      props.nodeEnabled = true
      props.task.files = ['code.mjs', 'test_code.mjs']
      render()
      m.selects
        .find((select) => select.label === 'Test profile')
        .onChange('node-test')
      render()
      m.areas
        .find((area) => area.label === 'Immutable test files (one per line)')
        .onChange('test_code.mjs')
      render()
      m.preview.mockRejectedValue(new ApiError(422, 'unavailable', { code }))
      await button('Review sources & test environment').onClick()
      await settle()
      expect(html).toContain(message)
      expect(m.preview).toHaveBeenCalledOnce()
      expect(m.preview.mock.calls[0][1].profile).toBe('node-test')
      expect(m.prepare).not.toHaveBeenCalled()
      expect(m.apply).not.toHaveBeenCalled()
    },
  )
  it('reconciles a lost Node preparation by original GET without execution', async () => {
    await chooseNode()
    m.prepare.mockRejectedValueOnce(new Error('lost response'))
    m.checks.at(-1).onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    const id = m.prepare.mock.calls[0][1]
    m.read.mockResolvedValue({
      ...job,
      request_id: id,
      candidate: nodeDialogCandidate(),
    })
    await button('Check original implementation').onClick()
    await settle()
    expect(m.prepare).toHaveBeenCalledOnce()
    expect(m.read.mock.calls[0][1]).toBe(id)
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.checks.at(-1).value).toBe(false)
  })
  it.each([undefined, false])(
    'keeps pytest unavailable without an explicit capability %j',
    async (pytestEnabled) => {
      props.pytestEnabled = pytestEnabled
      render()
      const selector = m.selects.find(
        (select) => select.label === 'Test profile',
      )
      expect(selector.value).toBe('python-unittest')
      expect(selector.options.map((option: any) => option.value)).toEqual([
        'python-unittest',
      ])
      selector.onChange('python-pytest')
      render()
      await button('Review sources & test environment').onClick()
      await settle()
      expect(m.preview.mock.calls[0][1]).not.toHaveProperty('profile')
    },
  )
  it('selects pytest independently of the source mode and clears preview and consent on changes', async () => {
    props.pytestEnabled = true
    props.continuationEnabled = true
    const pytestCandidate = {
      ...candidate,
      config: { ...candidate.config, profile: 'python-pytest' },
      snapshot: { ...candidate.snapshot, profile: 'python-pytest' },
    }
    m.preview.mockResolvedValue(pytestCandidate)
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-pytest')
    render()
    expect(
      m.selects.find(
        (select) => select.label === 'Implementation starting point',
      ).value,
    ).toBe('original')
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[0][1].profile).toBe('python-pytest')
    expect(html).toContain('Python pytest')
    m.checks[0].onChange(true)
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-unittest')
    render()
    expect(button('Confirm implementation & tests')).toBeUndefined()
    m.preview.mockResolvedValue(candidate)
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[1][1]).not.toHaveProperty('profile')
    expect(m.checks[0].value).toBe(false)
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-pytest')
    render()
    m.selects
      .find((select) => select.label === 'Implementation starting point')
      .onChange('checkpoint')
    render()
    expect(
      m.selects.find((select) => select.label === 'Test profile').value,
    ).toBe('python-pytest')
  })
  it('blocks a hydrated pytest candidate after capability loss but permits explicit discard', async () => {
    props.initial = job.request_id
    props.pytestEnabled = true
    m.read.mockResolvedValue({
      ...job,
      candidate: {
        ...candidate,
        config: { ...candidate.config, profile: 'python-pytest' },
        snapshot: { ...candidate.snapshot, profile: 'python-pytest' },
      },
    })
    render()
    await settle()
    m.checks[0].onChange(true)
    render()
    const staleExecute = button('Confirm implementation & tests').onClick
    props.pytestEnabled = false
    render()
    expect(html).toContain('This server does not admit pytest tests')
    expect(html).toContain('Python pytest')
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await staleExecute()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('does not execute a pytest candidate if capability disappears while preparing it', async () => {
    props.pytestEnabled = true
    const pytestCandidate = {
      ...candidate,
      config: { ...candidate.config, profile: 'python-pytest' },
      snapshot: { ...candidate.snapshot, profile: 'python-pytest' },
    }
    let finish: ((value: any) => void) | undefined
    m.preview.mockResolvedValue(pytestCandidate)
    m.prepare.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-pytest')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks[0].onChange(true)
    render()
    button('Confirm implementation & tests').onClick()
    await settle()
    props.pytestEnabled = false
    render()
    finish?.({
      ...job,
      request_id: m.prepare.mock.calls[0][1],
      candidate: pytestCandidate,
    })
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Discard this preparation')).toBeDefined()
  })
  it('reports missing pytest precisely without preparing or substituting a test profile', async () => {
    props.pytestEnabled = true
    m.preview.mockRejectedValue(
      new ApiError(422, 'unavailable', { code: 'coding_pytest_unavailable' }),
    )
    render()
    m.selects
      .find((select) => select.label === 'Test profile')
      .onChange('python-pytest')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(html).toContain(
      'pytest is unavailable in this execution environment',
    )
    expect(m.preview).toHaveBeenCalledTimes(1)
    expect(m.preview.mock.calls[0][1].profile).toBe('python-pytest')
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
  })
  it('requires explicit checkpoint and requirements before previewing continued code', async () => {
    props.continuationEnabled = true
    render()
    m.selects
      .find((select) => select.label === 'Implementation starting point')
      .onChange('checkpoint')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview).not.toHaveBeenCalled()
    m.checkpointPicker.onChange({ id: 'checkpoint-a', sha256: 'c'.repeat(64) })
    render()
    m.areas
      .find((area) => area.label === 'Requirements for this implementation')
      .onChange('Fix remaining tests')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview).toHaveBeenCalledWith(
      'task-a',
      expect.objectContaining({
        continuation: {
          checkpoint: { id: 'checkpoint-a', sha256: 'c'.repeat(64) },
          instruction: 'Fix remaining tests',
        },
      }),
      expect.any(AbortSignal),
    )
    expect(m.guard.getState().dirty).toBe(true)
  })
  it('blocks a hydrated continuation when its explicit capability is unavailable', async () => {
    props.initial = job.request_id
    m.read.mockResolvedValue({
      ...job,
      candidate: {
        ...candidate,
        config: {
          ...candidate.config,
          continuation: {
            checkpoint: { id: 'checkpoint-a', sha256: 'c'.repeat(64) },
            instruction: 'Continue',
          },
        },
        snapshot: {
          ...candidate.snapshot,
          continuation: {
            id: 'checkpoint-a',
            sha256: 'c'.repeat(64),
            run_id: 'source-run',
            round: 1,
            patch: 'Diff',
          },
        },
      },
    })
    render()
    await settle()
    m.checks[0].onChange(true)
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    expect(html).toContain('This server does not admit code continuation')
    await button('Confirm implementation & tests').onClick()
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledWith(
      'task-a',
      expect.anything(),
      'discard',
      expect.any(AbortSignal),
    )
  })
  it('closes an unchanged configuration without a discard confirmation', async () => {
    props.task.files = [
      'workbench/schemas.py',
      'tests/fixtures/coding_relative_path_case.py',
    ]
    render()
    await settle()
    expect(m.areas[0].value).toBe('workbench/schemas.py')
    expect(m.areas[1].value).toBe('tests/fixtures/coding_relative_path_case.py')
    m.dialog.onClose()
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
  it('preview is separate from execution, escapes code and requires consent', async () => {
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    expect(html).toContain('&lt;script&gt;unsafe()&lt;/script&gt;')
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    m.checks[0].onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    expect(m.prepare).toHaveBeenCalledTimes(1)
    expect(m.apply).toHaveBeenCalledTimes(1)
    expect(props.onStarted).toHaveBeenCalledWith('run-a')
  })
  it('lost preparation retains its original ID, locks close and GET never auto-executes', async () => {
    m.prepare.mockRejectedValueOnce(new Error('lost response'))
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks[0].onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    expect(m.dialog.busy).toBe(true)
    m.dialog.onClose()
    expect(props.onClose).not.toHaveBeenCalled()
    const id = m.prepare.mock.calls[0][1]
    m.read.mockResolvedValueOnce({ ...job, request_id: id })
    await button('Check original implementation').onClick()
    await settle()
    expect(m.read.mock.calls[0][1]).toBe(id)
    expect(m.apply).not.toHaveBeenCalled()
    expect(m.checks[0].value).toBe(false)
    expect(m.dialog.busy).toBe(false)
  })
  it('unknown execution reconciles original prepared identity without a second POST', async () => {
    m.apply.mockRejectedValueOnce(new Error('lost execution'))
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks[0].onChange(true)
    render()
    await button('Confirm implementation & tests').onClick()
    await settle()
    const id = m.prepare.mock.calls[0][1]
    m.read.mockResolvedValueOnce({
      ...job,
      request_id: id,
      state: 'applied',
      run_id: 'run-a',
    })
    await button('Check original implementation').onClick()
    await settle()
    expect(m.apply).toHaveBeenCalledTimes(1)
    expect(props.onStarted).toHaveBeenCalledWith('run-a')
  })
  it('reload without original content keeps a404 unknown and does not prepare another candidate', async () => {
    props.initial = job.request_id
    m.read.mockRejectedValue(new ApiError(404, 'missing'))
    render()
    await settle()
    expect(m.dialog.busy).toBe(true)
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.apply).not.toHaveBeenCalled()
    expect(html).toContain('does not prove an in-flight write ended')
  })
  it('fresh persisted preparation needs new consent and can be explicitly discarded', async () => {
    props.initial = job.request_id
    render()
    await settle()
    expect(m.checks[0].value).toBe(false)
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
    expect(props.onClose).toHaveBeenCalled()
  })
})

function nodeDialogCandidate() {
  return {
    ...candidate,
    config: {
      ...candidate.config,
      profile: 'node-test',
      writable: ['code.mjs'],
      tests: ['test_code.mjs'],
    },
    snapshot: {
      ...candidate.snapshot,
      profile: 'node-test',
      files: [
        { path: 'code.mjs', content: 'export const n=0\n', bytes: 17 },
        { path: 'test_code.mjs', content: '', bytes: 0 },
      ],
    },
  }
}
async function chooseNode() {
  props.nodeEnabled = true
  props.task.files = ['code.mjs', 'test_code.mjs']
  render()
  m.selects
    .find((select) => select.label === 'Test profile')
    .onChange('node-test')
  render()
  m.areas
    .find((area) => area.label === 'Immutable test files (one per line)')
    .onChange('test_code.mjs')
  render()
  m.preview.mockResolvedValue(nodeDialogCandidate())
  await button('Review sources & test environment').onClick()
  await settle()
}

describe('explicit new-file scope', () => {
  it('retains line breaks while entering several paths', () => {
    props.newFilesEnabled = true
    render()
    m.areas.find((area) => area.label === 'New files (one per line)').onChange('first.py\n')
    render()
    expect(m.areas.find((area) => area.label === 'New files (one per line)').value).toBe('first.py\n')
    m.areas.find((area) => area.label === 'New files (one per line)').onChange('first.py\nsecond.py\n')
    render()
    expect(m.areas.find((area) => area.label === 'New files (one per line)').value).toBe('first.py\nsecond.py\n')
  })
  it('shows the optional field only with explicit capability and adds paths to writable scope', async () => {
    render()
    expect(
      m.areas.find((area) => area.label === 'New files (one per line)'),
    ).toBeUndefined()
    props.newFilesEnabled = true
    render()
    m.areas
      .find((area) => area.label === 'New files (one per line)')
      .onChange('helpers/new.py')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[0][1].new_files).toEqual(['helpers/new.py'])
    expect(m.preview.mock.calls[0][1].writable).toContain('helpers/new.py')
  })
  it('removes replaced declarations from writable scope and clears consent/preview', async () => {
    props.newFilesEnabled = true
    render()
    m.areas
      .find((area) => area.label === 'New files (one per line)')
      .onChange('first.py')
    render()
    m.areas
      .find((area) => area.label === 'New files (one per line)')
      .onChange('second.py')
    render()
    await button('Review sources & test environment').onClick()
    await settle()
    expect(m.preview.mock.calls[0][1].writable).not.toContain('first.py')
    expect(m.preview.mock.calls[0][1].new_files).toEqual(['second.py'])
    expect(m.checks[0].value).toBe(false)
  })
  it('keeps a prepared candidate readable on capability loss and permits only discard', async () => {
    props.initial = job.request_id
    m.read.mockResolvedValue({
      ...job,
      candidate: {
        ...candidate,
        config: {
          ...candidate.config,
          new_files: ['new.py'],
          writable: ['code.py', 'new.py'],
        },
        snapshot: { ...candidate.snapshot, absent_files: ['new.py'] },
      },
    })
    render()
    await settle()
    expect(html).toContain('New paths in the copy')
    expect(html).toContain('new.py')
    m.checks[0].onChange(true)
    render()
    expect(button('Confirm implementation & tests').disabled).toBe(true)
    await button('Confirm implementation & tests').onClick()
    expect(m.apply).not.toHaveBeenCalled()
    await button('Discard this preparation').onClick()
    await settle()
    expect(m.apply.mock.calls[0][2]).toBe('discard')
  })
  it('does not execute when capability disappears during preparation', async () => {
    props.newFilesEnabled = true
    const next = {
      ...candidate,
      config: {
        ...candidate.config,
        new_files: ['new.py'],
        writable: ['code.py', 'new.py'],
      },
      snapshot: { ...candidate.snapshot, absent_files: ['new.py'] },
    }
    render()
    m.areas
      .find((area) => area.label === 'New files (one per line)')
      .onChange('new.py')
    render()
    m.preview.mockResolvedValue(next)
    await button('Review sources & test environment').onClick()
    await settle()
    m.checks[0].onChange(true)
    render()
    let finish: ((value: any) => void) | undefined
    m.prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const submitted = button('Confirm implementation & tests').onClick()
    await Promise.resolve()
    props.newFilesEnabled = false
    render()
    finish?.({ ...job, candidate: next })
    await submitted
    await settle()
    expect(m.apply).not.toHaveBeenCalled()
    expect(button('Discard this preparation')).toBeDefined()
  })
})
