import { isDate, preflight } from './preflight.mjs';
import { demoDate, seedPackets } from './seed.mjs';

export { preflight };
export const PRODUCTS = ['mortgage', 'credit-card', 'personal-loan'];
const FIELDS = ['headline', 'body', 'disclosure', 'evidenceIds'];
const BLOCKING = new Set(['mismatch', 'insufficient-evidence', 'missing-disclosure']);
const RATE_FACTS = ['interestRate', 'apr', 'introApr', 'minApr', 'maxApr'];
const PERIOD_FACTS = ['introMonths', 'termYears', 'termMonths'];

export class WorkflowError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkflowError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new WorkflowError(code, message);
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function inputText(value, label, max, required = true) {
  if (!required && value == null) return '';
  if (typeof value !== 'string') fail('invalid-input', label + ' must be text.');
  const cleaned = value.trim();
  if (required && !cleaned) fail('invalid-input', label + ' is required.');
  if (cleaned.length > max) fail('invalid-input', label + ' must be at most ' + max + ' characters.');
  return cleaned;
}

function inputProduct(value) {
  if (!PRODUCTS.includes(value)) fail('invalid-input', 'Choose a supported product.');
  return value;
}

function inputContent(value, product, workspace) {
  if (!record(value)) fail('invalid-input', 'Creative content is required.');
  if (!Array.isArray(value.evidenceIds) || value.evidenceIds.length > 8 ||
    value.evidenceIds.some((id) => typeof id !== 'string')) {
    fail('invalid-input', 'Choose up to eight evidence documents.');
  }
  const evidenceIds = [...new Set(value.evidenceIds)];
  for (const id of evidenceIds) {
    const source = workspace.evidence.find((doc) => doc.id === id);
    if (!source || source.product !== product) {
      fail('invalid-evidence', 'Select a source in this workspace that applies to the campaign product.');
    }
  }
  return {
    headline: inputText(value.headline, 'Headline', 200),
    body: inputText(value.body, 'Body', 4000),
    disclosure: inputText(value.disclosure, 'Disclosure', 2500, false),
    evidenceIds,
  };
}

function inputEvidence(value, product, id) {
  if (!record(value) || !record(value.facts)) fail('invalid-input', 'Structured evidence facts are required.');
  if (inputProduct(value.product) !== product) fail('invalid-evidence', 'The source must apply to the campaign product.');
  const { issuedOn, effectiveOn, expiresOn } = value;
  if (![issuedOn, effectiveOn, expiresOn].every(isDate) || issuedOn > expiresOn || effectiveOn > expiresOn) {
    fail('invalid-input', 'Use valid YYYY-MM-DD dates. The source cannot expire before issue or effect.');
  }
  const entries = Object.entries(value.facts);
  if (entries.length === 0) fail('invalid-input', 'Provide at least one supported source fact.');
  for (const [key, fact] of entries) {
    const valid = key === 'rateType' ? ['fixed', 'variable'].includes(fact)
      : RATE_FACTS.includes(key) ? Number.isFinite(fact) && fact >= 0 && fact <= 100
      : PERIOD_FACTS.includes(key) ? Number.isInteger(fact) && fact > 0 && fact <= 600
      : key === 'annualFee' ? Number.isFinite(fact) && fact >= 0 && fact <= 100000 : false;
    if (!valid) fail('invalid-input', 'Unsupported source fact or value: ' + key + '.');
  }
  if (value.facts.minApr > value.facts.maxApr) fail('invalid-input', 'Minimum APR cannot exceed maximum APR.');
  return {
    id, product, issuedOn, effectiveOn, expiresOn, facts: Object.fromEntries(entries),
    title: inputText(value.title, 'Source title', 160),
    reference: inputText(value.reference, 'Source reference', 200),
    summary: inputText(value.summary, 'Source summary', 600, false),
  };
}

function makeVersion(workspace, campaign, content, actor, at, number) {
  return {
    ...content, id: campaign.id + '-v' + number, number, createdAt: at, createdBy: actor,
    submittedAt: at, decision: null,
    findings: preflight(content, workspace.evidence, { product: campaign.product, asOf: workspace.demoDate }),
  };
}

function event(id, type, campaignId, versionId, actor, at, note, extra = {}) {
  return { id: 'event-' + id, type, campaignId, versionId, actor, at, note, ...extra };
}

export function createDemoWorkspace() {
  const packets = seedPackets();
  const workspace = {
    schemaVersion: 1, revision: 0, demoDate,
    campaigns: [], evidence: packets.flatMap((packet) => packet.sources), audit: [],
  };
  for (const { campaign, submittedAt, creative } of packets) {
    const version = makeVersion(workspace, campaign, creative, campaign.owner, submittedAt, 1);
    workspace.campaigns.push({ ...campaign, status: 'in-review', versions: [version] });
  }
  workspace.audit = [...workspace.campaigns].reverse().map((campaign, i) => {
    const version = getCurrentVersion(campaign);
    return event('seed-' + (i + 1), 'submitted', campaign.id, version.id, campaign.owner, version.submittedAt, 'Initial creative submitted for review.');
  });
  return workspace;
}

export function getCurrentVersion(campaign) {
  return campaign?.versions?.at(-1) ?? null;
}

export function getQueue(workspace) {
  const priority = ['in-review', 'changes-requested', 'draft', 'approved'];
  return [...workspace.campaigns].sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status) ||
    getCurrentVersion(b).submittedAt.localeCompare(getCurrentVersion(a).submittedAt));
}

export function getApprovalBlockers(version) {
  return (version?.findings ?? []).filter((finding) => BLOCKING.has(finding.status));
}

export function diffVersions(previous, current) {
  if (!previous || !current) return [];
  return FIELDS.flatMap((field) => {
    const before = previous[field];
    const after = current[field];
    if (Array.isArray(before) && Array.isArray(after)) {
      return before.length === after.length && before.every((id) => after.includes(id))
        ? [] : [{ field, before: [...before], after: [...after] }];
    }
    return before === after ? [] : [{ field, before, after }];
  });
}

export function applyAction(workspace, action, { now = new Date().toISOString() } = {}) {
  if (!record(action)) fail('invalid-input', 'A workflow action is required.');
  if (!['create-campaign', 'request-changes', 'approve', 'submit-revision', 'add-evidence'].includes(action.type)) {
    fail('invalid-action', 'Unknown workflow action.');
  }
  if (typeof now !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(now) ||
    !isDate(now.slice(0, 10)) || !Number.isFinite(Date.parse(now))) {
    fail('invalid-input', 'Use a valid ISO timestamp for the action.');
  }
  const at = new Date(now).toISOString();
  const actor = inputText(action.actor, 'Actor', 80);
  const revision = workspace.revision + 1;
  const finish = (changes, type, campaign, version, note, extra) => ({
    ...workspace, ...changes, revision,
    audit: [...workspace.audit, event(revision, type, campaign.id, version.id, actor, at, note, extra)],
  });
  if (action.type === 'create-campaign') {
    const campaign = {
      id: 'campaign-' + revision,
      title: inputText(action.title, 'Campaign title', 120),
      product: inputProduct(action.product),
      channel: inputText(action.channel, 'Channel', 80),
      owner: action.owner == null ? actor : inputText(action.owner, 'Owner', 80),
      reviewer: action.reviewer == null ? 'Maya Chen' : inputText(action.reviewer, 'Reviewer', 80),
      status: 'in-review',
    };
    const content = inputContent(action.content, campaign.product, workspace);
    const note = inputText(action.note, 'Submission note', 2000, false);
    const version = makeVersion(workspace, campaign, content, actor, at, 1);
    return finish({ campaigns: [...workspace.campaigns, { ...campaign, versions: [version] }] },
      'submitted', campaign, version, note || 'Initial creative submitted for review.');
  }
  const campaign = workspace.campaigns.find((item) => item.id === action.campaignId);
  if (!campaign) fail('campaign-not-found', 'That campaign is not in this workspace.');
  const version = getCurrentVersion(campaign);
  if (action.versionId !== version.id) fail('stale-version', 'The campaign has a newer version. Refresh before taking action.');
  const update = (nextCampaign, nextVersion, type, note) => finish({
    campaigns: workspace.campaigns.map((item) => item.id === campaign.id ? nextCampaign : item),
  }, type, campaign, nextVersion, note);
  if (action.type === 'add-evidence') {
    const evidence = inputEvidence(action.evidence, campaign.product, 'evidence-' + revision);
    return finish({ evidence: [...workspace.evidence, evidence] }, 'evidence-added', campaign, version,
      'Added source ' + evidence.reference + ' to the evidence library.', { evidenceId: evidence.id });
  }
  if (action.type === 'submit-revision') {
    const content = inputContent(action.content, campaign.product, workspace);
    if (diffVersions(version, content).length === 0) fail('unchanged-version', 'Change the copy or evidence before resubmitting.');
    const note = inputText(action.note, 'Submission note', 2000, false);
    const next = makeVersion(workspace, campaign, content, actor, at, version.number + 1);
    return update({ ...campaign, status: 'in-review', versions: [...campaign.versions, next] }, next,
      'submitted', note || 'Revised creative submitted for review.');
  }
  if (campaign.status !== 'in-review' || version.decision) {
    fail('not-in-review', 'Only a version currently in review can receive a decision.');
  }
  const note = inputText(action.note, 'Decision note', 2000);
  const outcome = action.type === 'approve' ? 'approved' : 'changes-requested';
  if (outcome === 'approved' && getApprovalBlockers(version).length > 0) {
    fail('approval-blocked', 'Resolve the blocking preflight findings in a new submission before approving.');
  }
  const decided = { ...version, decision: { outcome, note, actor, at } };
  return update({
    ...campaign, status: outcome, versions: [...campaign.versions.slice(0, -1), decided],
  }, decided, outcome, note);
}
