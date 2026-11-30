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
  kind: 'job' | 'dismiss'
  push: (href: string, options?: { replace?: boolean }) => boolean
  canOpen: () => boolean
}) {
  if (location.error || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) return false
  const current =
    kind === 'job'
      ? location.questionRequestId
      : location.questionDismissRequestId
  const others = [
    location.pendingRequestId,
    location.codingRequestId,
    location.planRequestId,
    location.suggestionRequestId,
    location.piToolRequestId,
    location.workerDispatchRequestId,
    kind === 'job'
      ? location.questionDismissRequestId
      : location.questionRequestId,
  ]
  if (others.some((value) => value !== undefined)) return false
  if (current === requestId) return true
  if (current !== undefined) return false
  const href = taskWorkspaceHref(taskId, {
    tab: location.tab,
    runId: location.runId,
    ...(kind === 'job'
      ? { questionRequestId: requestId }
      : { questionDismissRequestId: requestId }),
  })
  return navigateQuestionResult(href, push, canOpen)
}
