import {
  taskWorkspaceHref,
  type TaskWorkspaceLocation,
} from './task-workspace-location'

export function navigateQuestionResult(
  href: string,
  push: (href: string, options?: { replace?: boolean }) => boolean,
  canOpen: () => boolean,
) {
  if (push(href, { replace: true })) return true
  return canOpen() && push(href)
}

export function admitQuestionRequest({
  taskId,
  location,
  requestId,
  kind,
  push,
  canOpen,
}: {
  taskId: string
  location: TaskWorkspaceLocation
  requestId: string
  kind: 'job' | 'dismiss' | 'dispatch' | 'dispatchAction' | 'dispatchDismiss'
  push: (href: string, options?: { replace?: boolean }) => boolean
  canOpen: () => boolean
}) {
  if (location.error || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) return false
  const field = {
    job: 'questionRequestId',
    dismiss: 'questionDismissRequestId',
    dispatch: 'questionDispatchRequestId',
    dispatchAction: 'questionDispatchActionRequestId',
    dispatchDismiss: 'questionDispatchDismissRequestId',
  } as const
  const current = location[field[kind]]
  const promoting = kind === 'dispatchAction' && location.questionDispatchRequestId === requestId
  if (kind === 'dispatchAction' && !promoting && current !== requestId) return false
  const others = [
    location.pendingRequestId,
    location.codingRequestId,
    location.planRequestId,
    location.suggestionRequestId,
    location.piToolRequestId,
    location.workerDispatchRequestId,
    location.acceptanceRequestId,
    ...Object.values(field).filter((key) => key !== field[kind] &&
      !(promoting && key === 'questionDispatchRequestId')).map((key) => location[key]),
  ]
  if (others.some((value) => value !== undefined)) return false
  if (current === requestId) return true
  if (current !== undefined) return false
  const href = taskWorkspaceHref(taskId, {
    tab: location.tab,
    runId: location.runId,
    [field[kind]]: requestId,
  })
  return navigateQuestionResult(href, push, canOpen)
}
