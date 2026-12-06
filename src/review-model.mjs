import { getApprovalBlockers, getCurrentVersion, getQueue } from './engine/index.mjs'

export const products = {
  mortgage: 'Mortgage',
  'credit-card': 'Credit card',
  'personal-loan': 'Personal loan',
}

export const statuses = {
  'in-review': 'Needs review',
  'changes-requested': 'Changes requested',
  approved: 'Approved',
  draft: 'Draft',
}

export const fields = {
  headline: 'Headline',
  body: 'Body',
  disclosure: 'Disclosure',
  evidenceIds: 'Evidence',
}

export function queueRows(workspace, { search = '', status = '', product = '' } = {}) {
  const query = search.trim().toLowerCase()
  return getQueue(workspace).filter(campaign => {
    if (status && campaign.status !== status) return false
    if (product && campaign.product !== product) return false
    if (!query) return true
    return [campaign.title, campaign.channel, campaign.owner, campaign.reviewer, products[campaign.product], getCurrentVersion(campaign)?.headline]
      .some(text => text?.toLowerCase().includes(query))
  }).map(campaign => {
    const current = getCurrentVersion(campaign)
    const events = workspace.audit.filter(event => event.campaignId === campaign.id)
    const decision = [...campaign.versions].reverse().find(version => version.decision)
    return {
      campaign, current, decision,
      touches: events.filter(event => event.type !== 'evidence-added').length,
      blockers: getApprovalBlockers(current),
      waiting: campaign.status === 'in-review' ? `Waiting for ${campaign.reviewer} to review`
        : campaign.status === 'changes-requested' ? `Waiting for ${campaign.owner} to revise`
        : campaign.status === 'draft' ? `Waiting for ${campaign.owner} to submit`
        : `Version ${decision?.number ?? current?.number ?? '—'} approved`,
    }
  })
}

export function contentForRevision(version) {
  return {
    headline: version?.headline ?? '',
    body: version?.body ?? '',
    disclosure: version?.disclosure ?? '',
    evidenceIds: [...(version?.evidenceIds ?? [])],
  }
}

export function touchesForVersion(workspace, version) {
  return workspace.audit.filter(event => event.versionId === version.id).toReversed()
}
