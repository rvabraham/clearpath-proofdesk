import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, consumeJoinToken, joinWorkspace, loadWorkspace, makeShareUrl, sendAction, shareWorkspace } from '../src/api.mjs'

test('posts exact-version action with concurrency revision and preserves stale snapshot', async (t) => {
  const action = { type: 'approve', campaignId: 'c1', versionId: 'v1', actor: 'Reviewer', note: 'Confirmed' }
  const workspace = { revision: 9, campaigns: [{ id: 'c1' }] }
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/workspace/actions')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), { revision: 8, action })
    return Response.json({ revision: 9, workspace, error: { code: 'revision_conflict', message: 'Review changes and retry.' } }, { status: 409 })
  })
  await assert.rejects(sendAction(8, action), { name: 'ApiError', code: 'revision_conflict', status: 409, snapshot: { revision: 9, workspace } })
  assert.equal(fetch.mock.callCount(), 1)
})

test('keeps shared tokens in fragments and removes them from history', async (t) => {
  const url = new URL(makeShareUrl('abc+/=', 'https://proofdesk.example'))
  assert.equal(url.search, '')
  assert.equal(url.hash, '#join=abc%2B%2F%3D')
  const history = { state: null, replaceState: t.mock.fn() }
  const token = consumeJoinToken(url, history)
  assert.equal(token, 'abc+/=')
  assert.deepEqual(history.replaceState.mock.calls[0].arguments, [null, '', '/'])
  assert.equal(consumeJoinToken(new URL('https://proofdesk.example/#campaign=a'), history), null)
  const fetch = t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/workspace/join')
    assert.deepEqual(JSON.parse(options.body), { token })
    return Response.json({ revision: 0, workspace: {} })
  })
  await joinWorkspace(token)
  assert.equal(fetch.mock.callCount(), 1)
})

test('uses separate load and share endpoints and reports network errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/share')) {
      assert.equal(options.method, 'POST')
      assert.equal(options.body, undefined)
      return Response.json({ token: 'abc' })
    }
    assert.equal(path, '/api/workspace')
    assert.equal(options.method, 'GET')
    throw new TypeError('offline')
  })
  assert.deepEqual(await shareWorkspace(), { token: 'abc' })
  await assert.rejects(loadWorkspace(), err => err instanceof ApiError && err.code === 'offline')
})
