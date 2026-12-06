export class ApiError extends Error {
  constructor(message, { code, status, snapshot, cause } = {}) {
    super(message, { cause })
    this.name = 'ApiError'
    Object.assign(this, { code, status, snapshot })
  }
}

async function request(path = '', { method = 'GET', data, signal } = {}) {
  let response
  try {
    response = await fetch(`/api/workspace${path}`, {
      method,
      signal,
      credentials: 'same-origin',
      ...(data === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    })
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause
    throw new ApiError('Could not reach the workspace. Check your connection and try again.', { code: 'offline', cause })
  }
  let result
  try {
    result = await response.json()
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause
    throw new ApiError('The workspace returned an unreadable response. Try again.', { code: 'invalid_response', status: response.status, cause })
  }
  if (!response.ok) {
    const code = result?.error?.code
    throw new ApiError(result?.error?.message || 'The workspace could not complete the request.', {
      code,
      status: response.status,
      snapshot: code === 'revision_conflict' && result?.workspace ? { revision: result.revision, workspace: result.workspace } : undefined,
    })
  }
  return result
}

const modeSuffix = mode => mode === 'sample' ? '?mode=sample' : mode && mode !== 'private' ? `?${new URLSearchParams({ teamId: mode })}` : ''
export const loadWorkspace = (signal, mode) => request(modeSuffix(mode), { signal })
export const sendAction = (revision, action, mode) => request(`/actions${modeSuffix(mode)}`, { method: 'POST', data: { revision, action } })
export const shareWorkspace = mode => request(`/share${modeSuffix(mode)}`, { method: 'POST' })
export const joinWorkspace = (token) => request('/join', { method: 'POST', data: { token } })

export function workspaceMode() {
  const query = new URLSearchParams(window.location.search)
  return query.get('mode') === 'sample' ? 'sample' : query.get('teamId') || 'private'
}

export function setWorkspaceMode(mode) {
  const url = new URL(window.location.href)
  url.searchParams.delete('mode')
  url.searchParams.delete('teamId')
  if (mode === 'sample') url.searchParams.set('mode', 'sample')
  else if (mode !== 'private') url.searchParams.set('teamId', mode)
  window.history.replaceState(window.history.state, '', url)
}

export function consumeJoinToken(location = window.location, history = window.history) {
  const hash = new URLSearchParams(location.hash.slice(1))
  if (!hash.has('join')) return null
  const token = hash.get('join')
  hash.delete('join')
  history.replaceState(history.state, '', `${location.pathname}${location.search}${hash.size ? `#${hash}` : ''}`)
  return token
}

export function makeShareUrl(token, origin = window.location.origin) {
  return `${origin}/#${new URLSearchParams({ join: token })}`
}
