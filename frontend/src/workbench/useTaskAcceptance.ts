import { useEffect, useRef, useState } from 'react'
import { ApiError } from './api'
import {
  fetchTaskAcceptance,
  fetchAcceptanceIndex,
  type TaskAcceptance,
  type AcceptanceIndex,
} from './task-acceptance'

type ReadState<T> = { key: string; value?: T; busy: boolean; error?: boolean }
export function useAcceptanceRead<T>(
  key: string,
  enabled: boolean,
  load: (signal: AbortSignal) => Promise<T>,
  poll: boolean,
) {
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<ReadState<T>>()
  const request = useRef<AbortController | undefined>(undefined)
  const loader = useRef(load)
  loader.current = load
  useEffect(() => {
    if (!enabled) {
      setState(undefined)
      return
    }
    const controller = new AbortController()
    request.current = controller
    let denied = false
    const live = () => !controller.signal.aborted && !denied
    setState((previous) => ({
      key, busy: true, value: previous?.key === key ? previous.value : undefined,
    }))
    const timer = setTimeout(() => {
      if (!live()) return
      controller.abort()
      setState({ key, busy: false, error: true })
    }, 15_000)
    const unauthorized = () => {
      denied = true
      controller.abort()
      clearTimeout(timer)
      setState({ key, busy: false, error: true })
    }
    window.addEventListener('mybot:unauthorized', unauthorized)
    void loader.current(controller.signal)
      .then((value) => {
        if (live()) setState({ key, busy: false, value })
      })
      .catch((reason) => {
        if (!live()) return
        if (reason instanceof ApiError && [401, 403].includes(reason.status))
          denied = true
        setState({ key, busy: false, error: true })
      })
      .finally(() => clearTimeout(timer))
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('mybot:unauthorized', unauthorized)
    }
  }, [key, enabled, version])
  useEffect(() => {
    if (!enabled || !poll || state?.key !== key || state.busy || state.error) return
    const timer = setTimeout(() => setVersion((value) => value + 1), 5000)
    return () => clearTimeout(timer)
  }, [key, enabled, poll, state])
  useEffect(() => {
    if (!enabled) return
    const changed = () => setVersion((value) => value + 1)
    window.addEventListener('mybot:task-evidence-changed', changed)
    return () => window.removeEventListener('mybot:task-evidence-changed', changed)
  }, [enabled])
  const current = enabled && state?.key === key ? state : undefined
  return {
    value: current?.value,
    busy: enabled && (!current || current.busy),
    error: enabled && current?.error === true,
    retry: () => setVersion((value) => value + 1),
    invalidate: () => {
      request.current?.abort()
      setState({ key, busy: false, error: true })
    },
  }
}
export function useTaskAcceptance(taskId: string, enabled: boolean, revision: string) {
  return useAcceptanceRead<TaskAcceptance>(
    JSON.stringify([taskId, revision]), enabled,
    (signal) => fetchTaskAcceptance(taskId, signal), true,
  )
}
export function useAcceptanceIndex(ids: string[], enabled: boolean, revision: string) {
  return useAcceptanceRead<AcceptanceIndex>(
    JSON.stringify([ids, revision]), enabled && ids.length > 0,
    (signal) => fetchAcceptanceIndex(ids, signal), false,
  )
}
