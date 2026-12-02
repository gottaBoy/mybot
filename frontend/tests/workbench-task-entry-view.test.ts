import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bootstrap, Run, Task } from '../src/workbench/api'
import { TaskInspector } from '../src/workbench/TaskInspector'

const controls = vi.hoisted(() => ({ buttons: [] as Record<string, any>[] }))
vi.mock('../src/components/ui', () => ({
  AppButton: (props: Record<string, any>) => {
    controls.buttons.push(props)
    return createElement(props.href ? 'a' : 'button', {
      href: props.href, 'aria-label': props.label,
    }, props.label)
  },
  AppBadge: ({ children }: any) => createElement('span', null, children),
  AppLoading: () => null,
}))

beforeEach(() => { controls.buttons = [] })
describe('Task workspace discovery from the list inspector', () => {
  it.each([false, true])('keeps the workspace primary when a latest Run exists: %s', (withRun) => {
    const task: Task = {
      id: 'task-entry', project_id: 'project-entry', title: 'Selected task',
      goal: 'Explicit saved goal', acceptance: 'Review the actual evidence', files: [],
    }
    const run = { id: 'run-entry', task_id: task.id, status: 'succeeded',
      created_at: '2026-12-01T00:00:00Z' } as Run
    const onPrepare = vi.fn()
    renderToStaticMarkup(createElement(TaskInspector, {
      id: 'inspector-entry', titleRef: null, showClose: true,
      item: { id: task.id, task, projectName: 'Owned project', column: 'pending',
        attempts: withRun ? 1 : 0, run: withRun ? run : undefined },
      data: { capabilities: {}, runs: withRun ? [run] : [] } as unknown as Bootstrap,
      refreshRevision: 0, t: (_zh, en) => en, when: () => 'Saved date',
      onClose: vi.fn(), onPrepare,
    }))
    const workspace = controls.buttons.find((button) => button.label === 'Open task workspace')
    expect(workspace?.href).toBe('#task/task-entry')
    expect(workspace?.tone).toBe('primary')
    expect(controls.buttons.filter((button) => button.tone === 'primary')).toEqual([workspace])
    const secondary = controls.buttons.find((button) =>
      button.label === (withRun ? 'Open latest run' : 'Review & run'))
    if (withRun) expect(secondary?.href).toBe('#run/run-entry')
    else expect(secondary?.disabled).toBe(false)
    expect(onPrepare).not.toHaveBeenCalled()
  })
  it.each(['accepted', 'changes_requested', 'stale', undefined] as const)(
    'shows separate bounded Task acceptance %s without relabeling a successful Run', (status) => {
      const task: Task = { id: 'task-entry', project_id: 'project-entry', title: 'Selected task',
        goal: 'Explicit saved goal', acceptance: 'Review evidence', files: [] }
      const run: Run = { id: 'run-entry', task_id: task.id, status: 'succeeded', created_at: '2026-12-01T00:00:00Z' }
      const html = renderToStaticMarkup(createElement(TaskInspector, {
        id: 'inspector-entry', titleRef: null, showClose: true,
        item: { id: task.id, task, projectName: 'Project', column: 'completed', attempts: 1, run },
        data: { capabilities: { task_acceptance_v1: true }, runs: [run] } as unknown as Bootstrap,
        acceptance: status ? { task_id: task.id, status, revision: 1, snapshot_hash: 'a'.repeat(64),
          last_decision_id: 'decision-one', last_decision_at: '2026-12-01T00:01:00Z' } : undefined,
        refreshRevision: 0, t: (_zh, en) => en, when: () => 'Saved date',
        onClose: vi.fn(), onPrepare: vi.fn(),
      }))
      expect(html).toContain('Completed')
      expect(html).toContain(status === 'accepted' ? 'Delivery accepted'
        : status === 'changes_requested' ? 'Delivery needs rework'
          : status === 'stale' ? 'Delivery review stale' : 'Delivery review unknown')
    },
  )
})
