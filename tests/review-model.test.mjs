import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyAction, createDemoWorkspace, diffVersions } from '../src/engine/index.mjs'
import { contentForRevision, queueRows, touchesForVersion } from '../src/review-model.mjs'

test('review queue preserves ownership, previous decision and touches throughout the revision loop', () => {
  let workspace = createDemoWorkspace()
  const row = () => queueRows(workspace, { search: 'harbor', product: 'mortgage' })[0]
  let { current, campaign, waiting, blockers, touches } = row()
  const version1 = current
  assert.equal(campaign.owner, 'Jordan Lee')
  assert.equal(waiting, 'Waiting for Maya Chen to review')
  assert.equal(blockers.length, 1)
  assert.equal(touches, 1)
  workspace = applyAction(workspace, { type: 'request-changes', campaignId: campaign.id, versionId: current.id, actor: campaign.reviewer, note: 'Update the APR to 6.08% to match HHL-30F-0512 §2.' })
  assert.equal(row().waiting, 'Waiting for Jordan Lee to revise')
  assert.equal(row().touches, 2)
  const content = contentForRevision(row().current)
  content.headline = '6.08% APR on a 30-year fixed-rate mortgage'
  workspace = applyAction(workspace, { type: 'submit-revision', campaignId: campaign.id, versionId: current.id, actor: campaign.owner, content })
  current = row().current
  assert.equal(current.number, 2)
  assert.equal(row().decision.number, 1)
  assert.equal(row().blockers.length, 0)
  assert.equal(row().touches, 3)
  assert.deepEqual(diffVersions(version1, current), [{ field: 'headline', before: version1.headline, after: content.headline }])
  workspace = applyAction(workspace, { type: 'approve', campaignId: campaign.id, versionId: current.id, actor: campaign.reviewer, note: 'Verified the 6.08% APR against the rate sheet; read the full creative.' })
  assert.equal(row().waiting, 'Version 2 approved')
  assert.equal(row().touches, 4)
  assert.deepEqual(touchesForVersion(workspace, current).map(event => event.type), ['approved', 'submitted'])
  assert.equal(queueRows(workspace, { search: 'not in the queue' }).length, 0)
})
