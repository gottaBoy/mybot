import { useEffect, useRef, useState } from 'react'
import {
  fetchQuestionDispatchState,
  type QuestionDispatchJob,
} from './question-dispatch'
import {
  fetchDispatchGroupFacts,
  type DispatchGroupFacts,
} from './QuestionDispatchFacts'

export function useQuestionDispatch(
  taskId: string,
  enabled: boolean,
  revision: string,
) {
  const observed = useRef({ taskId, advertised: enabled })
  if (observed.current.taskId !== taskId)
    observed.current = { taskId, advertised: enabled }
  if (enabled) observed.current.advertised = true
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<{
    taskId: string
    revision: string
    prepared: QuestionDispatchJob | null
    facts?: DispatchGroupFacts
    error?: boolean
  }>()
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    setState(undefined)
    const timeout = setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setState({ taskId, revision, prepared: null, error: true })
    }, 15_000)
    void fetchQuestionDispatchState(taskId, controller.signal)
      .then(async (value) => {
        const facts = value.group
          ? await fetchDispatchGroupFacts(
              taskId,
              value.group.request_id,
              controller.signal,
            )
          : undefined
        if (!controller.signal.aborted)
          setState({ taskId, revision, prepared: value.prepared, facts })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ taskId, revision, prepared: null, error: true })
      })
      .finally(() => clearTimeout(timeout))
    const unauthorized = () => {
      controller.abort()
      clearTimeout(timeout)
      setState({ taskId, revision, prepared: null, error: true })
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    return () => {
      controller.abort()
      clearTimeout(timeout)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [taskId, enabled, revision, version])
  const current =
    state && state.taskId === taskId && state.revision === revision
      ? state
      : undefined
  const busy = observed.current.advertised && !current
  const group = current?.facts?.group
  useEffect(() => {
    if (!enabled || !group?.active_run_ids.length) return
    const timer = setTimeout(() => setVersion((value) => value + 1), 2500)
    return () => clearTimeout(timer)
  }, [enabled, group, version])
  useEffect(() => {
    if (!enabled) return
    const changed = () => setVersion((value) => value + 1)
    window.addEventListener('mybot:question-dispatch-changed', changed)
    return () =>
      window.removeEventListener('mybot:question-dispatch-changed', changed)
  }, [enabled])
  const blocked =
    observed.current.advertised &&
    (!enabled ||
      busy ||
      current?.error ||
      Boolean(current?.prepared) ||
      Boolean(
        group &&
        (group.outcome_unknown ||
          group.pending_questions ||
          group.active_run_ids.length),
      ))
  return {
    ...current,
    group,
    busy,
    blocked: Boolean(blocked),
    retry: () => setVersion((value) => value + 1),
  }
}
