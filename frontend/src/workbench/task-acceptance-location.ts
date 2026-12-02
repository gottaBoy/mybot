import { taskWorkspaceHref, type TaskWorkspaceLocation } from './task-workspace-location'
import { navigateQuestionResult } from './question-request-location'

export function admitAcceptanceRequest({
  taskId, location, requestId, push, canOpen,
}: {
  taskId: string
  location: TaskWorkspaceLocation
  requestId: string
  push: (href: string, options?: { replace?: boolean }) => boolean
  canOpen: () => boolean
}) {
  if (location.error || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) return false
  const { tab, runId, acceptanceRequestId, error: _error, ...others } = location
  if (Object.values(others).some((value) => value !== undefined)) return false
  if (acceptanceRequestId === requestId) return true
  if (acceptanceRequestId !== undefined) return false
  return navigateQuestionResult(taskWorkspaceHref(taskId, { tab, runId, acceptanceRequestId: requestId }), push, canOpen)
}
