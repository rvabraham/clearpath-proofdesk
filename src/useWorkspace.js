import { useCallback, useEffect, useRef, useState } from 'react'
import { loadWorkspace, sendAction, workspaceMode } from './api.mjs'

export function useWorkspace() {
  const [snapshot, setSnapshot] = useState(null)
  const [pending, setPending] = useState('load')
  const [error, setError] = useState(null)
  const latest = useRef(null)
  const operation = useRef(null)
  const mode = useRef(workspaceMode())

  const run = useCallback(async (kind, task, { background = false } = {}) => {
    if (operation.current) return null
    operation.current = kind
    setPending(kind)
    if (!background) setError(null)
    try {
      const result = await task()
      latest.current = result
      setSnapshot(result)
      return result
    } catch (err) {
      if (err.snapshot) {
        latest.current = err.snapshot
        setSnapshot(err.snapshot)
      } else if (['load', 'refresh'].includes(kind) && (err.status === 401 || err.status === 403)) {
        latest.current = null
        setSnapshot(null)
      }
      setError(err)
      return null
    } finally {
      operation.current = null
      setPending(null)
    }
  }, [])

  const load = useCallback(async () => {
    const response = await loadWorkspace(undefined, mode.current)
    if (response.deploymentMode !== 'single') throw Error('The shared workspace is not enabled on this deployment.')
    return response
  }, [])
  const refresh = useCallback(() => run('load', load), [run, load])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    const refreshOnFocus = () => {
      if (latest.current) run('refresh', load, { background: true })
    }
    window.addEventListener('focus', refreshOnFocus)
    return () => window.removeEventListener('focus', refreshOnFocus)
  }, [run, load])

  const act = useCallback((action, expectedRevision) => run('action', () => {
    const revision = expectedRevision ?? latest.current?.revision
    return sendAction(revision, action, mode.current)
  }), [run])
  const clearError = useCallback(() => setError(null), [])

  return { workspace: snapshot?.workspace, mode: mode.current, revision: snapshot?.revision, pending, error, clearError, refresh, act }
}
