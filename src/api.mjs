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
      credentials: 'omit',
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

const modeSuffix = mode => mode === 'sample' ? '?mode=sample' : ''
export const loadWorkspace = (signal, mode) => request(modeSuffix(mode), { signal })
export const sendAction = (revision, action, mode) => request(`/actions${modeSuffix(mode)}`, { method: 'POST', data: { revision, action } })
export function workspaceMode(search = window.location.search) {
  return new URLSearchParams(search).get('mode') === 'sample' ? 'sample' : 'shared'
}
