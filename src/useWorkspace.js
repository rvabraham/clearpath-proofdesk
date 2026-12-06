import { useCallback, useEffect, useRef, useState } from 'react'
import { consumeJoinToken, joinWorkspace, loadWorkspace, sendAction, shareWorkspace } from './api.mjs'

export function useWorkspace() {
  const [snapshot, setSnapshot] = useState(null)
  const [pending, setPending] = useState('load')
  const [error, setError] = useState(null)
  const latest = useRef(null)
  const operation = useRef(null)

  const run = useCallback(async (kind, task, { snapshotResult = true, background = false } = {}) => {
    if (operation.current) return null
    operation.current = kind
    setPending(kind)
    if (!background) setError(null)
    try {
      const result = await task()
      if (snapshotResult) {
        latest.current = result
        setSnapshot(result)
      }
      return result
    } catch (err) {
      if (err.snapshot) {
        latest.current = err.snapshot
        setSnapshot(err.snapshot)
      }
      setError(err)
      return null
    } finally {
      operation.current = null
      setPending(null)
    }
  }, [])

  const refresh = useCallback(() => run('load', loadWorkspace), [run])

  useEffect(() => {
    const token = consumeJoinToken()
    if (token === null) refresh()
    else run('join', () => joinWorkspace(token))
  }, [refresh, run])

  useEffect(() => {
    const joinOnHashChange = () => {
      if (operation.current) return
      const token = consumeJoinToken()
      if (token !== null) run('join', () => joinWorkspace(token))
    }
    if (pending === null) joinOnHashChange()
    window.addEventListener('hashchange', joinOnHashChange)
    return () => window.removeEventListener('hashchange', joinOnHashChange)
  }, [pending, run])

  useEffect(() => {
    const refreshOnFocus = () => {
      if (latest.current) run('refresh', loadWorkspace, { background: true })
    }
    window.addEventListener('focus', refreshOnFocus)
    return () => window.removeEventListener('focus', refreshOnFocus)
  }, [run])

  const act = useCallback((action, expectedRevision) => run('action', () => {
    const revision = expectedRevision ?? latest.current?.revision
    return sendAction(revision, action)
  }), [run])
  const share = useCallback(() => run('share', shareWorkspace, { snapshotResult: false }), [run])
  const clearError = useCallback(() => setError(null), [])

  return { workspace: snapshot?.workspace, revision: snapshot?.revision, pending, error, clearError, refresh, act, share }
}
