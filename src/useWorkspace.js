import { useCallback, useEffect, useRef, useState } from 'react'
import { consumeJoinToken, joinWorkspace, loadWorkspace, sendAction, setWorkspaceMode, shareWorkspace, workspaceMode } from './api.mjs'
import { createBlankWorkspace } from './engine/index.mjs'

export function useWorkspace() {
  const [snapshot, setSnapshot] = useState(null)
  const [pending, setPending] = useState('load')
  const [error, setError] = useState(null)
  const latest = useRef(null)
  const operation = useRef(null)
  const mode = useRef(workspaceMode())

  const run = useCallback(async (kind, task, { snapshotResult = true, background = false } = {}) => {
    if (operation.current) return null
    operation.current = kind
    setPending(kind)
    if (!background) setError(null)
    try {
      const result = await task()
      if (snapshotResult) {
        if (kind === 'join' && (result.mode || result.workspace?.mode)) {
          mode.current = result.mode || result.workspace.mode
          setWorkspaceMode(mode.current)
        }
        latest.current = result
        setSnapshot(result)
      }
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

  const load = useCallback(() => mode.current === 'private'
    ? Promise.resolve({ workspace: createBlankWorkspace(), revision: 0 })
    : loadWorkspace(undefined, mode.current), [])
  const refresh = useCallback(() => run('load', load), [run, load])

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
      if (latest.current) run('refresh', load, { background: true })
    }
    window.addEventListener('focus', refreshOnFocus)
    return () => window.removeEventListener('focus', refreshOnFocus)
  }, [run, load])

  const act = useCallback((action, expectedRevision) => run('action', () => {
    const revision = expectedRevision ?? latest.current?.revision
    return sendAction(revision, action, mode.current)
  }), [run])
  const share = useCallback(() => run('share', () => shareWorkspace(mode.current), { snapshotResult: false }), [run])
  const clearError = useCallback(() => setError(null), [])

  return { workspace: snapshot?.workspace, mode: mode.current, revision: snapshot?.revision, pending, error, clearError, refresh, act, share }
}
