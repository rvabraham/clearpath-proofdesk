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

export const loadWorkspace = (signal) => request('', { signal })
export const sendAction = (revision, action) => request('/actions', { method: 'POST', data: { revision, action } })
export const shareWorkspace = () => request('/share', { method: 'POST' })
export const joinWorkspace = (token) => request('/join', { method: 'POST', data: { token } })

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
