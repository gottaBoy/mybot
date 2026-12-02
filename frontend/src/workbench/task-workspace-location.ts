import { isTaskReadIdentifier } from './task-query'

export type TaskWorkspaceTab = 'goal' | 'work' | 'review' | 'conversation'
export type TaskWorkspaceLocation = {
  tab: TaskWorkspaceTab
  runId?: string
  pendingRequestId?: string
  codingRequestId?: string
  planRequestId?: string
  suggestionRequestId?: string
  piToolRequestId?: string
  workerDispatchRequestId?: string
  questionRequestId?: string
  questionDismissRequestId?: string
  questionDispatchRequestId?: string
  questionDispatchActionRequestId?: string
  questionDispatchDismissRequestId?: string
  acceptanceRequestId?: string
  error?:
    | 'tab_invalid'
    | 'run_invalid'
    | 'request_invalid'
    | 'coding_invalid'
    | 'plan_invalid'
    | 'pi_tool_invalid'
    | 'worker_dispatch_invalid'
    | 'question_invalid'
    | 'acceptance_invalid'
}
export type TaskWorkspaceDestination = {
  tab?: TaskWorkspaceTab
  runId?: string
  pendingRequestId?: string
  codingRequestId?: string
  planRequestId?: string
  suggestionRequestId?: string
  piToolRequestId?: string
  workerDispatchRequestId?: string
  questionRequestId?: string
  questionDismissRequestId?: string
  questionDispatchRequestId?: string
  questionDispatchActionRequestId?: string
  questionDispatchDismissRequestId?: string
  acceptanceRequestId?: string
}

export function taskWorkspaceHref(
  taskId: string,
  destination: TaskWorkspaceDestination = {},
) {
  const requests = [
    destination.pendingRequestId,
    destination.codingRequestId,
    destination.planRequestId,
    destination.suggestionRequestId,
    destination.piToolRequestId,
    destination.workerDispatchRequestId,
    destination.questionRequestId,
    destination.questionDismissRequestId,
    destination.questionDispatchRequestId,
    destination.questionDispatchActionRequestId,
    destination.questionDispatchDismissRequestId,
    destination.acceptanceRequestId,
  ].filter((value) => value !== undefined)
  if (
    requests.length > 1 ||
    requests.some((value) => !/^[A-Za-z0-9_-]{8,100}$/.test(value)) ||
    !isTaskReadIdentifier(taskId) ||
    (destination.tab !== undefined &&
      !['goal', 'work', 'review', 'conversation'].includes(destination.tab)) ||
    (destination.runId !== undefined &&
      !isTaskReadIdentifier(destination.runId)) ||
    (destination.pendingRequestId !== undefined &&
      !/^[A-Za-z0-9_-]{8,100}$/.test(destination.pendingRequestId)) ||
    (destination.codingRequestId !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(destination.codingRequestId) ||
        destination.pendingRequestId !== undefined)) ||
    (destination.planRequestId !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(destination.planRequestId) ||
        destination.pendingRequestId !== undefined ||
        destination.codingRequestId !== undefined ||
        destination.suggestionRequestId !== undefined)) ||
    (destination.suggestionRequestId !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(destination.suggestionRequestId) ||
        destination.pendingRequestId !== undefined ||
        destination.codingRequestId !== undefined ||
        destination.planRequestId !== undefined ||
        destination.workerDispatchRequestId !== undefined)) ||
    (destination.piToolRequestId !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(destination.piToolRequestId) ||
        destination.workerDispatchRequestId !== undefined ||
        destination.pendingRequestId !== undefined ||
        destination.codingRequestId !== undefined ||
        destination.planRequestId !== undefined ||
        destination.suggestionRequestId !== undefined)) ||
    (destination.workerDispatchRequestId !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(destination.workerDispatchRequestId) ||
        destination.pendingRequestId !== undefined ||
        destination.codingRequestId !== undefined ||
        destination.planRequestId !== undefined ||
        destination.suggestionRequestId !== undefined ||
        destination.piToolRequestId !== undefined))
  )
    throw new Error('task_workspace_location_invalid')
  const params = new URLSearchParams()
  if (destination.tab && destination.tab !== 'goal')
    params.set('taskTab', destination.tab)
  if (destination.runId !== undefined) params.set('taskRun', destination.runId)
  if (destination.pendingRequestId !== undefined)
    params.set('taskSend', destination.pendingRequestId)
  if (destination.codingRequestId !== undefined)
    params.set('codingRequest', destination.codingRequestId)
  if (destination.planRequestId !== undefined)
    params.set('taskPlanRequest', destination.planRequestId)
  if (destination.suggestionRequestId !== undefined)
    params.set('taskSuggestionRequest', destination.suggestionRequestId)
  if (destination.piToolRequestId !== undefined)
    params.set('taskPiToolRequest', destination.piToolRequestId)
  if (destination.workerDispatchRequestId !== undefined)
    params.set('taskWorkerDispatchRequest', destination.workerDispatchRequestId)
  if (destination.questionRequestId !== undefined)
    params.set('taskQuestionRequest', destination.questionRequestId)
  if (destination.questionDismissRequestId !== undefined)
    params.set(
      'taskQuestionDismissRequest',
      destination.questionDismissRequestId,
    )
  if (destination.questionDispatchRequestId !== undefined)
    params.set('taskQuestionDispatchRequest', destination.questionDispatchRequestId)
  if (destination.questionDispatchActionRequestId !== undefined)
    params.set('taskQuestionDispatchActionRequest', destination.questionDispatchActionRequestId)
  if (destination.questionDispatchDismissRequestId !== undefined)
    params.set('taskQuestionDispatchDismissRequest', destination.questionDispatchDismissRequestId)
  if (destination.acceptanceRequestId !== undefined)
    params.set('taskAcceptanceRequest', destination.acceptanceRequestId)
  return `#task/${encodeURIComponent(taskId)}${params.size ? `?${params}` : ''}`
}

export function readTaskWorkspaceLocation(href: string): TaskWorkspaceLocation {
  let query: string
  try {
    const url = new URL(href, 'http://localhost')
    const separator = url.hash.indexOf('?')
    query = separator < 0 ? '' : url.hash.slice(separator + 1)
  } catch {
    return { tab: 'goal', error: 'tab_invalid' }
  }
  const values = (key: string) =>
    query.split('&').flatMap((part) => {
      const separator = part.indexOf('=')
      const rawKey = separator < 0 ? part : part.slice(0, separator)
      let decodedKey: string
      try {
        decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '))
      } catch {
        return []
      }
      if (decodedKey !== key) return []
      return [
        decodeURIComponent(
          (separator < 0 ? '' : part.slice(separator + 1)).replace(/\+/g, ' '),
        ),
      ]
    })
  let tabs: string[]
  try {
    tabs = values('taskTab')
  } catch {
    return { tab: 'goal', error: 'tab_invalid' }
  }
  const tab = tabs[0] ?? 'goal'
  if (
    tabs.length > 1 ||
    !['goal', 'work', 'review', 'conversation'].includes(tab)
  )
    return { tab: 'goal', error: 'tab_invalid' }
  const selectedTab = tab as TaskWorkspaceTab
  let runs: string[]
  try {
    runs = values('taskRun')
  } catch {
    return { tab: selectedTab, error: 'run_invalid' }
  }
  const runId = runs[0]
  if (runs.length > 1 || (runId !== undefined && !isTaskReadIdentifier(runId)))
    return { tab: selectedTab, error: 'run_invalid' }
  let requests: string[]
  try {
    requests = values('taskSend')
  } catch {
    return { tab: selectedTab, error: 'request_invalid' }
  }
  const pendingRequestId = requests[0]
  if (
    requests.length > 1 ||
    (pendingRequestId !== undefined &&
      !/^[A-Za-z0-9_-]{8,100}$/.test(pendingRequestId))
  )
    return { tab: selectedTab, error: 'request_invalid' }
  let coding: string[]
  try {
    coding = values('codingRequest')
  } catch {
    return { tab: selectedTab, error: 'coding_invalid' }
  }
  if (
    coding.length > 1 ||
    (coding[0] !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(coding[0]) ||
        pendingRequestId !== undefined))
  )
    return { tab: selectedTab, error: 'coding_invalid' }
  let plans: string[]
  try {
    plans = values('taskPlanRequest')
  } catch {
    return { tab: selectedTab, error: 'plan_invalid' }
  }
  if (
    plans.length > 1 ||
    (plans[0] !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(plans[0]) ||
        pendingRequestId !== undefined ||
        coding[0] !== undefined))
  )
    return { tab: selectedTab, error: 'plan_invalid' }
  let suggestions: string[]
  try {
    suggestions = values('taskSuggestionRequest')
  } catch {
    return { tab: selectedTab, error: 'request_invalid' }
  }
  if (
    suggestions.length > 1 ||
    (suggestions[0] !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(suggestions[0]) ||
        pendingRequestId !== undefined ||
        coding[0] !== undefined ||
        plans[0] !== undefined))
  )
    return { tab: selectedTab, error: 'request_invalid' }
  let piTools: string[]
  try {
    piTools = values('taskPiToolRequest')
  } catch {
    return { tab: selectedTab, error: 'pi_tool_invalid' }
  }
  if (
    piTools.length > 1 ||
    (piTools[0] !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(piTools[0]) ||
        pendingRequestId !== undefined ||
        coding[0] !== undefined ||
        plans[0] !== undefined ||
        suggestions[0] !== undefined))
  )
    return { tab: selectedTab, error: 'pi_tool_invalid' }
  let workerDispatch: string[]
  try {
    workerDispatch = values('taskWorkerDispatchRequest')
  } catch {
    return { tab: selectedTab, error: 'worker_dispatch_invalid' }
  }
  if (
    workerDispatch.length > 1 ||
    (workerDispatch[0] !== undefined &&
      (!/^[A-Za-z0-9_-]{8,100}$/.test(workerDispatch[0]) ||
        pendingRequestId !== undefined ||
        coding[0] !== undefined ||
        plans[0] !== undefined ||
        suggestions[0] !== undefined ||
        piTools[0] !== undefined))
  )
    return { tab: selectedTab, error: 'worker_dispatch_invalid' }
  let questionRequests: string[]
  let dismissRequests: string[]
  let dispatchRequests: string[]
  let dispatchActionRequests: string[]
  let dispatchDismissRequests: string[]
  try {
    questionRequests = values('taskQuestionRequest')
    dismissRequests = values('taskQuestionDismissRequest')
    dispatchRequests = values('taskQuestionDispatchRequest')
    dispatchActionRequests = values('taskQuestionDispatchActionRequest')
    dispatchDismissRequests = values('taskQuestionDispatchDismissRequest')
  } catch {
    return { tab: selectedTab, error: 'question_invalid' }
  }
  const questionMarkers = [...questionRequests, ...dismissRequests, ...dispatchRequests, ...dispatchActionRequests, ...dispatchDismissRequests]
  if (
    questionMarkers.length > 1 ||
    questionMarkers.some((value) => !/^[A-Za-z0-9_-]{8,100}$/.test(value)) ||
    (questionMarkers.length > 0 &&
      [
        pendingRequestId,
        coding[0],
        plans[0],
        suggestions[0],
        piTools[0],
        workerDispatch[0],
      ].some((value) => value !== undefined))
  )
    return { tab: selectedTab, error: 'question_invalid' }
  let acceptance: string[]
  try {
    acceptance = values('taskAcceptanceRequest')
  } catch {
    return { tab: selectedTab, error: 'acceptance_invalid' }
  }
  if (acceptance.length > 1 ||
    acceptance.some((value) => !/^[A-Za-z0-9_-]{8,100}$/.test(value)) ||
    (acceptance.length && [...questionMarkers, pendingRequestId, coding[0],
      plans[0], suggestions[0], piTools[0], workerDispatch[0]]
      .some((value) => value !== undefined)))
    return { tab: selectedTab, error: 'acceptance_invalid' }
  return {
    tab: selectedTab,
    ...(runId === undefined ? {} : { runId }),
    ...(pendingRequestId === undefined ? {} : { pendingRequestId }),
    ...(coding[0] === undefined ? {} : { codingRequestId: coding[0] }),
    ...(plans[0] === undefined ? {} : { planRequestId: plans[0] }),
    ...(suggestions[0] === undefined
      ? {}
      : { suggestionRequestId: suggestions[0] }),
    ...(piTools[0] === undefined ? {} : { piToolRequestId: piTools[0] }),
    ...(workerDispatch[0] === undefined
      ? {}
      : { workerDispatchRequestId: workerDispatch[0] }),
    ...(questionRequests[0] === undefined
      ? {}
      : { questionRequestId: questionRequests[0] }),
    ...(dismissRequests[0] === undefined
      ? {}
      : { questionDismissRequestId: dismissRequests[0] }),
    ...(dispatchRequests[0] === undefined
      ? {}
      : { questionDispatchRequestId: dispatchRequests[0] }),
    ...(dispatchActionRequests[0] === undefined
      ? {}
      : { questionDispatchActionRequestId: dispatchActionRequests[0] }),
    ...(dispatchDismissRequests[0] === undefined
      ? {}
      : { questionDispatchDismissRequestId: dispatchDismissRequests[0] }),
    ...(acceptance[0] === undefined ? {} : { acceptanceRequestId: acceptance[0] }),
  }
}
