import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskAcceptancePanel } from '../src/workbench/TaskAcceptancePanel'
import { ApiError } from '../src/workbench/api'
import {
  acceptanceCandidate, acceptanceCurrent, acceptanceDecision,
  acceptanceHistory, acceptanceOperation,
} from './acceptance-test-data'

const m = vi.hoisted(() => ({
  states: [] as any[], refs: [] as any[], effects: [] as any[], pendingEffects: [] as any[],
  state: 0, ref: 0, effect: 0, buttons: [] as any[], checks: [] as any[],
  inputs: [] as any[], dialogs: [] as any[], draft: undefined as any, guard: undefined as any,
  listeners: new Map<string, Set<() => void>>(),
  preview: vi.fn(), write: vi.fn(), read: vi.fn(), history: vi.fn(),
  cancel: vi.fn(), confirm: vi.fn(), unregister: vi.fn(),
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
    m.pendingEffects.push(() => {
      previous?.cleanup?.()
      m.effects[index] = { deps, cleanup: fn() }
    })
  },
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.children ?? props.label)
  },
  AppCheckbox: (props: any) => {
    m.checks.push(props)
    return createElement('label', null, props.label)
  },
  AppTextArea: (props: any) => { m.inputs.push(props); return createElement('textarea', { value: props.value, readOnly: true }) },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppLoading: (props: any) => createElement('span', null, props.label),
  AppDialog: (props: any) => { m.dialogs.push(props); return createElement('section', null, props.children) },
}))
vi.mock('../src/components/ui/DraftGuard', () => ({
  AppDraftGuard: (props: any) => { m.draft = props; return null },
}))
vi.mock('../src/workbench/navigation-guard', () => ({
  registerWorkbenchNavigationBlocker: (guard: any) => {
    m.guard = guard
    return m.unregister
  },
  cancelWorkbenchNavigation: () => m.cancel(),
  confirmWorkbenchNavigation: () => m.confirm(),
}))
vi.mock('../src/workbench/task-acceptance', async () => ({
  ...(await vi.importActual('../src/workbench/task-acceptance')),
  previewTaskAcceptance: (...args: any[]) => m.preview(...args),
  writeTaskAcceptance: (...args: any[]) => m.write(...args),
  fetchAcceptanceOperation: (...args: any[]) => m.read(...args),
  fetchAcceptanceHistory: (...args: any[]) => m.history(...args),
}))
let props: Parameters<typeof TaskAcceptancePanel>[0], html = ''
const button = (label: string) => m.buttons.find((item) => item.label === label)
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []; m.checks = []; m.inputs = []; m.dialogs = []; m.draft = undefined
  html = renderToStaticMarkup(createElement(TaskAcceptancePanel, props))
  for (const effect of m.pendingEffects.splice(0)) effect()
  return html
}
async function settle() {
  for (let i = 0; i < 12; i++) { await Promise.resolve(); render() }
}
async function preview(kind = 'accepted') {
  m.inputs[0].onChange(acceptanceCandidate().notes)
  render()
  button(kind === 'accepted' ? 'Review & accept delivery' : 'Review & request rework').onClick()
  await settle()
}
async function write() {
  m.checks[0].onChange(true)
  render()
  button('Save human decision').onClick()
  await settle()
}
beforeEach(() => {
  m.states = []; m.refs = []; m.effects = []; m.pendingEffects = []
  m.listeners.clear()
  m.guard = undefined
  m.preview.mockReset().mockImplementation(async (_current, decision, notes) => ({ ...acceptanceCandidate(), decision, notes }))
  m.write.mockReset().mockResolvedValue(acceptanceOperation())
  m.read.mockReset().mockResolvedValue(acceptanceOperation())
  m.history.mockReset().mockResolvedValue(acceptanceHistory())
  m.cancel.mockReset(); m.confirm.mockReset(); m.unregister.mockReset()
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: () => void) => {
      if (!m.listeners.has(type)) m.listeners.set(type, new Set())
      m.listeners.get(type)!.add(listener)
    },
    removeEventListener: (type: string, listener: () => void) => m.listeners.get(type)?.delete(listener),
  })
  vi.stubGlobal('crypto', { randomUUID: () => 'original-request' })
  vi.stubGlobal('document', { body: {}, activeElement: {} })
  props = {
    taskId: 'task-acceptance', current: acceptanceCurrent(), busy: false, error: false,
    enabled: true, blocked: false, identity: 'current-facts', visible: true,
    navigationAllowance: { current: false }, t: (_zh, en) => en,
    onRefresh: vi.fn(), onRequestId: vi.fn().mockReturnValue(true),
    onSettled: vi.fn().mockReturnValue(true), onLockChange: vi.fn(), onConversation: vi.fn(),
  }
})
afterEach(() => {
  for (const effect of m.effects) effect?.cleanup?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('visible Task delivery review and independently frozen human decisions', () => {
  it('shows the actual goal/requirements/report, independent unreviewed state and original history', async () => {
    render(); await settle()
    expect(html).toContain('Deliver a verified change')
    expect(html).toContain('Tests pass and reports are reviewed')
    expect(html).toContain('Actual final report')
    expect(html).toContain('Delivery unreviewed')
    expect(button('Open source artifact: Actual final report').href).toBe('#run/run-current?runArtifact=report-one')
    expect(m.preview).not.toHaveBeenCalled()
    expect(m.write).not.toHaveBeenCalled()
    expect(m.guard).toBeUndefined()
  })
  it('freezes exact notes/current evidence and requires fresh unchecked consent before a real write', async () => {
    render(); await settle()
    await preview()
    expect(m.preview).toHaveBeenCalledWith(props.current, 'accepted', acceptanceCandidate().notes, expect.any(AbortSignal))
    expect(m.checks[0].value).toBe(false)
    expect(button('Save human decision').disabled).toBe(true)
    expect(m.write).not.toHaveBeenCalled()
    await write()
    expect(props.onRequestId).toHaveBeenCalledWith('original-request')
    expect(m.write).toHaveBeenCalledWith(acceptanceCandidate(), 'original-request', expect.any(AbortSignal))
    expect(html).toContain('The human delivery decision is saved')
    expect(props.onRefresh).toHaveBeenCalled()
  })
  it('does not write when shared URL stamp admission fails or throws', async () => {
    render(); await settle(); await preview()
    ;(props.onRequestId as any).mockReturnValue(false)
    await write()
    expect(m.write).not.toHaveBeenCalled()
    expect(html).toContain('No decision was sent')
    expect(m.checks[0].value).toBe(false)
    ;(props.onRequestId as any).mockImplementation(() => { throw new Error('unmanaged') })
    await write()
    expect(m.write).not.toHaveBeenCalled()
  })
  it('does not duplicate a pending write through repeated stale handlers', async () => {
    let resolve: any
    m.write.mockImplementation(() => new Promise((done) => { resolve = done }))
    render(); await settle(); await preview()
    m.checks[0].onChange(true); render()
    const submit = button('Save human decision').onClick
    submit(); submit(); render()
    expect(m.write).toHaveBeenCalledTimes(1)
    expect(m.guard.getState().busy).toBe(true)
    resolve(acceptanceOperation()); await settle()
    expect(m.write).toHaveBeenCalledTimes(1)
  })
  it('settles a rejected receipt without announcing a saved decision or changing its original ID', async () => {
    m.write.mockResolvedValue({ ...acceptanceOperation(), state: 'rejected', decision: null, error: 'task_acceptance_revision_conflict' })
    render(); await settle(); await preview(); await write()
    expect(html).toContain('Decision rejected')
    expect(html).toContain('acceptance revision changed')
    expect(html).not.toContain('human delivery decision is saved')
    expect(button('Check original acceptance receipt')).toBeUndefined()
    button('Finish receipt review').onClick(); render()
    expect(props.onSettled).toHaveBeenCalledOnce()
    expect(button('Review & accept delivery').disabled).toBe(true)
  })
  it('retains original-ID unknown/404 lock and only reconciles GET, without resending', async () => {
    m.write.mockRejectedValue(new ApiError(0, 'response lost'))
    m.read.mockRejectedValue(new ApiError(404, 'operation unavailable'))
    render(); await settle(); await preview(); await write()
    expect(html).toContain('outcome is unresolved')
    expect(m.guard.getState().busy).toBe(true)
    for (let i = 0; i < 2; i++) {
      button('Check original acceptance receipt').onClick(); await settle()
    }
    expect(html).toContain('A 404 does not prove')
    expect(m.write).toHaveBeenCalledTimes(1)
    expect(m.read.mock.calls.every((args) => args[1] === 'original-request')).toBe(true)
    expect(button('Review & accept delivery')).toBeUndefined()
    m.read.mockResolvedValue(acceptanceOperation())
    button('Check original acceptance receipt').onClick(); await settle()
    expect(html).toContain('human delivery decision is saved')
  })
  it('reopens reload markers through the exact operation GET without notes/consent or any write', async () => {
    props.initial = 'original-request'
    props.current = undefined
    props.enabled = false
    render(); await settle()
    expect(m.read).toHaveBeenCalledWith('task-acceptance', 'original-request', expect.any(AbortSignal), undefined)
    expect(m.write).not.toHaveBeenCalled()
    expect(m.preview).not.toHaveBeenCalled()
    expect(m.checks).toHaveLength(0)
  })
  it('holds the original marker after a confirmed receipt until its guarded cleanup succeeds', async () => {
    props.initial = 'original-request'
    ;(props.onSettled as any).mockReturnValue(false)
    render(); await settle()
    button('Finish receipt review').onClick(); render()
    expect(html).toContain('original request address is still present')
    expect(html).toContain('original-request')
    expect(m.write).not.toHaveBeenCalled()
  })
  it.each(['source', 'scope', 'requirements', 'models', 'refresh', 'capability', 'read-error', 'blocker'])(
    'invalidates candidate and consent after %s changes and rejects a captured old submit', async (change) => {
      render(); await settle(); await preview()
      m.checks[0].onChange(true); render()
      const stale = button('Save human decision').onClick
      if (change === 'capability') props.enabled = false
      else if (change === 'read-error') props.error = true
      else if (change === 'blocker') props.current = { ...props.current!, can_accept: false, blockers: ['task_acceptance_operation_pending'] }
      else props.identity = change
      render(); await settle()
      stale(); await settle()
      expect(m.write).not.toHaveBeenCalled()
      expect(m.checks).toHaveLength(0)
      expect(html).toContain('Review again')
    },
  )
  it('aborts preview on changed currentness and discards a late response', async () => {
    let resolve: any
    m.preview.mockImplementation(() => new Promise((done) => { resolve = done }))
    render(); await settle()
    m.inputs[0].onChange(acceptanceCandidate().notes); render()
    button('Review & accept delivery').onClick(); render()
    props.identity = 'changed-source'; render()
    expect(m.preview.mock.calls[0][3].aborted).toBe(true)
    resolve(acceptanceCandidate()); await settle()
    expect(m.checks).toHaveLength(0)
    expect(m.write).not.toHaveBeenCalled()
  })
  it('keeps unresolved writes locked after capability/current source changes and discards late POST responses', async () => {
    let resolve: any
    m.write.mockImplementation(() => new Promise((done) => { resolve = done }))
    m.read.mockRejectedValue(new ApiError(404, 'unknown'))
    render(); await settle(); await preview()
    m.checks[0].onChange(true); render()
    button('Save human decision').onClick(); render()
    props.enabled = false
    render(); await settle()
    resolve(acceptanceOperation()); await settle()
    expect(html).not.toContain('human delivery decision is saved')
    expect(m.guard.getState().busy).toBe(true)
    button('Check original acceptance receipt').onClick(); await settle()
    expect(m.read).toHaveBeenCalledOnce()
    expect(m.write).toHaveBeenCalledOnce()
  })
  it.each([401, 403])('clears private notes/facts/history and blocks late reads after hard auth %s', async (status) => {
    m.preview.mockRejectedValue(new ApiError(status, 'forbidden'))
    render(); await settle()
    m.inputs[0].onChange('Private human notes'); render()
    button('Review & accept delivery').onClick(); await settle()
    expect(html).not.toContain('Private human notes')
    expect(html).not.toContain('Actual final report')
    expect(html).not.toContain('Deliver a verified change')
    expect(button('Review & accept delivery')).toBeUndefined()
  })
  it('clears private accepted receipt and ignores late operation poll on unauthorized event', async () => {
    let resolve: any
    props.initial = 'original-request'
    m.read.mockImplementation(() => new Promise((done) => { resolve = done }))
    render(); await settle()
    for (const listener of m.listeners.get('mybot:unauthorized')!) listener()
    resolve(acceptanceOperation()); await settle()
    expect(html).not.toContain('Actual final report')
    expect(html).not.toContain('human delivery decision is saved')
    expect(button('Check original acceptance receipt').disabled).toBe(true)
  })
  it('times out a lost write into an original-ID unknown state without duplicate write', async () => {
    vi.useFakeTimers()
    m.write.mockImplementation(() => new Promise(() => {}))
    render(); await settle(); await preview()
    m.checks[0].onChange(true); render()
    button('Save human decision').onClick(); render()
    vi.advanceTimersByTime(15_000); await settle()
    expect(html).toContain('operation timed out')
    expect(button('Check original acceptance receipt')).toBeDefined()
    expect(m.write).toHaveBeenCalledOnce()
  })
  it('composes dirty/busy guards, preserves drafts across same-Task tabs and prevents another form from editing notes', async () => {
    render(); await settle()
    m.inputs[0].onChange('Unsaved review'); render()
    expect(m.guard.getState()).toEqual({ dirty: true, busy: false })
    props.navigationAllowance.current = true
    expect(m.guard.getState()).toEqual({ dirty: false, busy: false })
    props.navigationAllowance.current = false
    props.visible = false
    render()
    expect(m.inputs[0].value).toBe('Unsaved review')
    m.guard.onBlocked(); render()
    m.draft.onKeep(); render()
    expect(m.cancel).toHaveBeenCalled()
    props.blocked = true; render()
    m.inputs[0].onChange('replacement'); render()
    expect(m.inputs[0].value).toBe('Unsaved review')
    m.guard.onBlocked(); render(); m.draft.onDiscard(); render()
    expect(m.confirm).toHaveBeenCalledOnce()
  })
  it('loads the full immutable original snapshot through its reference request ID and rejects substituted receipts', async () => {
    render(); await settle()
    button('View original review v1').onClick(); await settle()
    expect(m.read).toHaveBeenCalledWith('task-acceptance', 'original-request', expect.any(AbortSignal))
    expect(m.dialogs.some((dialog) => dialog.title === 'Original human review v1')).toBe(true)
    m.dialogs.find((dialog) => dialog.title === 'Original human review v1').onClose(); render()
    m.read.mockResolvedValue({ ...acceptanceOperation(), decision: { ...acceptanceDecision(), notes: 'substituted' } })
    button('View original review v1').onClick(); await settle()
    expect(html).toContain('original review snapshot could not be validated')
  })
  it('shows stale history and offers navigation-only same-Task continuation after rework', async () => {
    const latest = { ...acceptanceDecision(), decision: 'changes_requested' as const, notes: 'Revise the analysis' }
    props.current = { ...acceptanceCurrent(), status: 'stale', revision: 1, latest }
    props.current.snapshot = { ...props.current.snapshot, snapshot_hash: 'a'.repeat(64) }
    render(); await settle()
    expect(html).toContain('Delivery review stale')
    expect(html).toContain('earlier conclusion is retained in history')
    button('Continue work in this Task').onClick()
    expect(props.onConversation).toHaveBeenCalledOnce()
    expect(m.write).not.toHaveBeenCalled()
    expect(m.preview).not.toHaveBeenCalled()
  })
  it('uses separate server rework admission when positive tests/review/scope blockers exist', async () => {
    props.current = { ...acceptanceCurrent(), can_accept: false, can_request_changes: true,
      blockers: ['task_acceptance_tests_failed', 'task_acceptance_scope_blocked'] }
    render(); await settle()
    m.inputs[0].onChange('Tests failed; revise the change'); render()
    expect(button('Review & accept delivery').disabled).toBe(true)
    expect(button('Review & request rework').disabled).toBe(false)
    await preview('changes_requested')
    expect(m.preview.mock.calls[0][1]).toBe('changes_requested')
    expect(m.checks[0].value).toBe(false)
  })
})
