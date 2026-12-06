import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, loadWorkspace, sendAction, workspaceMode } from '../src/api.mjs'

test('posts exact-version action with concurrency revision and preserves stale snapshot', async (t) => {
  const action = { type: 'approve', campaignId: 'c1', versionId: 'v1', actor: 'Reviewer', note: 'Confirmed' }
  const workspace = { revision: 9, campaigns: [{ id: 'c1' }] }
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/workspace/actions')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), { revision: 8, action })
    return Response.json({ revision: 9, workspace, error: { code: 'revision_conflict', message: 'Review changes and retry.' } }, { status: 409 })
  })
  await assert.rejects(sendAction(8, action), { name: 'ApiError', code: 'revision_conflict', status: 409, snapshot: { revision: 9, workspace } })
  assert.equal(fetch.mock.callCount(), 1)
})

test('loads the single shared workspace without credentials and the example only when requested', async (t) => {
  const base = { deploymentMode: 'single', revision: 0, workspace: {} }
  const fetch = t.mock.method(globalThis, 'fetch', async (_path, options) => {
    assert.equal(options.method, 'GET')
    assert.equal(options.credentials, 'omit')
    return Response.json(base)
  })
  assert.deepEqual(await loadWorkspace(undefined, workspaceMode('?teamId=legacy')), base)
  assert.deepEqual(await loadWorkspace(undefined, workspaceMode('?mode=sample')), base)
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), ['/api/workspace', '/api/workspace?mode=sample'])
})

test('reports workspace transport errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('offline')
  })
  await assert.rejects(loadWorkspace(), err => err instanceof ApiError && err.code === 'offline')
})
