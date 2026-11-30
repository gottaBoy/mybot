import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/workbench/api'
import { RunRecovery } from '../src/workbench/RunRecovery'
import { executionDetail, type FixtureMode } from './execution-fixture'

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
  api: vi.fn(),
  ledger: vi.fn(),
  prepare: vi.fn(),
  execute: vi.fn(),
  abandon: vi.fn(),
  receipt: vi.fn(),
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
}))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: any) => {
    m.buttons.push(props)
    return createElement('button', { disabled: props.disabled }, props.label)
  },
  AppBadge: (props: any) => createElement('span', null, props.children),
  AppCheckbox: (props: any) => {
    m.checks.push(props)
    return null
  },
  AppSelect: () => null,
  AppNumber: () => null,
  AppLoading: () => null,
  AppDialog: (props: any) => createElement('section', null, props.children),
}))
vi.mock('../src/components/ui/DraftGuard', () => ({
  AppDraftGuard: () => null,
}))
vi.mock('../src/workbench/navigation-guard', () => ({
  registerWorkbenchNavigationBlocker: () => () => {},
  refreshWorkbenchNavigationBlocker: () => {},
  confirmWorkbenchNavigation: () => false,
  cancelWorkbenchNavigation: () => {},
}))
vi.mock('../src/workbench/api', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/api')>(
    '../src/workbench/api',
  )),
  api: (...args: any[]) => m.api(...args),
}))
vi.mock('../src/workbench/recovery-intents', async () => ({
  ...(await vi.importActual<typeof import('../src/workbench/recovery-intents')>(
    '../src/workbench/recovery-intents',
  )),
  readRecoveryIntents: (...args: any[]) => m.ledger(...args),
  readRecoveryIntent: (...args: any[]) => m.receipt(...args),
  prepareRecoveryIntent: (...args: any[]) => m.prepare(...args),
  executeRecoveryIntent: (...args: any[]) => m.execute(...args),
  abandonRecoveryIntent: (...args: any[]) => m.abandon(...args),
}))
let props: Parameters<typeof RunRecovery>[0]
let fresh: ReturnType<typeof executionDetail>
let bootstrapCap: boolean | undefined
const config = {
  coordinator_model: 'model-a',
  researcher_model: 'model-a',
  reviewer_model: 'model-a',
  max_calls: 2,
  parallel: 1,
  minutes: 10,
  max_output_tokens: 1800,
  call_timeout_seconds: 120,
}
function preview() {
  return {
    source_run_id: fresh.run.id,
    source_status: fresh.run.status,
    allowed: true,
    snapshot_hash: 'a'.repeat(64),
    minimum_calls: 1,
    steps: [
      {
        key: 'research-0',
        role: 'researcher',
        title: 'Research',
        action: 'retry',
      },
    ],
    defaults: config,
    retry_runs: [],
    reuse_step_keys: [],
    source_call_count: 0,
    source_unknown_usage: 0,
    requires_acknowledgement: false,
    context: {
      goal: 'Private frozen source',
      acceptance: '',
      notes: '',
      text: '',
      evidence: [],
    },
    reused_outputs: [],
  }
}
function render() {
  m.state = m.ref = m.effect = 0
  m.buttons = []
  m.checks = []
  const html = renderToStaticMarkup(createElement(RunRecovery, props))
  for (const fn of m.pending.splice(0)) fn()
  return html
}
async function settle() {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve()
    render()
  }
}
const button = (label: string) => m.buttons.find((item) => item.label === label)
beforeEach(() => {
  m.states = []
  m.refs = []
  m.effects = []
  m.pending = []
  fresh = executionDetail()
  fresh.run.status = 'failed'
  bootstrapCap = true
  m.api
    .mockReset()
    .mockImplementation(async (path) =>
      path === '/bootstrap'
        ? {
            capabilities: { execution_contract_v1: bootstrapCap },
            models: [{ id: 'model-a', key_available: true }],
          }
        : path.endsWith('/retry-preview')
          ? preview()
          : fresh,
    )
  m.ledger
    .mockReset()
    .mockResolvedValue({
      latest: null,
      unresolved: null,
      history: [],
      total: 0,
      history_truncated: false,
    })
  m.prepare.mockReset().mockImplementation(async (_source, input) => ({
    ...input,
    source_run_id: 'run-a',
    config: input.config ?? config,
    state: 'prepared',
    candidate_hash: 'b'.repeat(64),
    target_run_id: null,
    error_code: null,
    requires_acknowledgement: false,
    outcome_unknown: false,
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    settled_at: null,
  }))
  m.execute.mockReset()
  m.abandon.mockReset()
  m.receipt.mockReset()
  props = {
    source: structuredClone(fresh),
    mode: 'retry',
    open: true,
    t: (_zh, en) => en,
    legacyUrl: '/classic',
    executionContractRequired: true,
    controlsEnabled: true,
    onClose: vi.fn(),
    onUncertain: vi.fn(),
    onComplete: vi.fn(),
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
async function prepared() {
  render()
  await settle()
  await button('Review retry scope').onClick()
  await settle()
  expect(m.prepare).toHaveBeenCalledTimes(1)
  m.checks.find((item) => item.label.startsWith('I consent')).onChange(true)
  render()
  expect(button('Confirm linked retry').disabled).toBe(false)
}

describe('recovery execution contract admission', () => {
  it.each(['coding', 'suggestion', 'pi'] as FixtureMode[])(
    'blocks direct %s recovery mutations despite an open dialog',
    async (mode) => {
      fresh = executionDetail(mode)
      fresh.run.status = 'failed'
      props.source = structuredClone(fresh)
      render()
      await settle()
      expect(button('Review retry scope').disabled).toBe(true)
      await button('Review retry scope').onClick()
      expect(m.prepare).not.toHaveBeenCalled()
      expect(m.execute).not.toHaveBeenCalled()
      expect(m.abandon).not.toHaveBeenCalled()
    },
  )
  it.each([null, undefined, {}])(
    'rejects malformed fresh projection before recovery can register %#',
    async (execution) => {
      fresh.execution = execution
      render()
      await settle()
      expect(button('Review retry scope')).toBeUndefined()
      expect(m.prepare).not.toHaveBeenCalled()
    },
  )
  it('requires an advertised projection even when its parent came from an older Bootstrap', async () => {
    props.executionContractRequired = false
    delete fresh.execution
    render()
    await settle()
    expect(render()).toContain('run_execution_required')
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('retains supported legacy recovery only for an older backend', async () => {
    props.executionContractRequired = false
    bootstrapCap = undefined
    delete props.source.execution
    delete fresh.execution
    await prepared()
    expect(m.execute).not.toHaveBeenCalled()
  })
  it('revalidates changed fresh contract before the prepare mutation', async () => {
    render()
    await settle()
    fresh = executionDetail('suggestion')
    fresh.run.status = 'failed'
    await button('Review retry scope').onClick()
    await settle()
    expect(render()).toContain('run_execution_recovery_unsupported')
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it('blocks a retained submit handler after parent admission is revoked', async () => {
    await prepared()
    const oldSubmit = button('Confirm linked retry').onClick
    props.controlsEnabled = false
    render()
    expect(button('Confirm linked retry').disabled).toBe(true)
    await oldSubmit()
    expect(m.execute).not.toHaveBeenCalled()
  })
  it.each([401, 403, 404])(
    'clears private scope after a hard %s reconciliation and denies retained submit',
    async (status) => {
      await prepared()
      const oldSubmit = button('Confirm linked retry').onClick
      m.api.mockRejectedValue(new ApiError(status, 'No private access'))
      await button('Read recovery outcome').onClick()
      await settle()
      expect(render()).not.toContain('Private frozen source')
      expect(button('Confirm linked retry')).toBeUndefined()
      await oldSubmit()
      expect(m.execute).not.toHaveBeenCalled()
    },
  )
  it('keeps recovery history reads available while a changed status denies mutation', async () => {
    await prepared()
    const oldSubmit = button('Confirm linked retry').onClick
    props.source.run.status = 'succeeded'
    fresh.run.status = 'succeeded'
    render()
    expect(button('Confirm linked retry').disabled).toBe(true)
    expect(button('Read recovery outcome').disabled).toBe(false)
    await oldSubmit()
    expect(m.execute).not.toHaveBeenCalled()
  })
  it('keeps unknown receipts locked under the original request instead of reopening controls', async () => {
    m.ledger.mockResolvedValue({
      latest: null,
      history: [],
      total: 1,
      history_truncated: false,
      unresolved: {
        request_id: 'original-request',
        source_run_id: 'run-a',
        mode: 'retry',
        state: 'unknown',
        config,
        snapshot_hash: 'a'.repeat(64),
        candidate_hash: 'b'.repeat(64),
      },
    })
    render()
    await settle()
    expect(render()).toContain('original-request')
    expect(button('Confirm linked retry')).toBeUndefined()
    expect(button('Review retry scope')).toBeUndefined()
    expect(button('Read recovery outcome').disabled).toBe(false)
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.execute).not.toHaveBeenCalled()
  })
})
