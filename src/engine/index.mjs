import { isCurrentSource, isDate, preflight } from './preflight.mjs';
import { demoDate, seedPackets } from './seed.mjs';
import { parseSourceTerms } from './source-terms.mjs';

export { parseSourceTerms, preflight };
export const PRODUCTS = ['mortgage', 'credit-card', 'personal-loan'];
const FIELDS = ['headline', 'body', 'disclosure', 'evidenceIds', 'creativeDocument'];
const BLOCKING = new Set(['mismatch', 'insufficient-evidence', 'missing-disclosure']);
const seedCampaignIds = new Set(seedPackets().map(({ campaign }) => campaign.id));
const seedSourceIds = new Set(seedPackets().flatMap(({ sources }) => sources.map(({ id }) => id)));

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
  let creativeDocument;
  if (value.creativeDocument != null) {
    if (!record(value.creativeDocument)) fail('invalid-input', 'The original creative requires a document ID and checksum.');
    creativeDocument = inputAttachment(value.creativeDocument);
    if (!creativeDocument.documentId) fail('invalid-input', 'The original creative requires a document ID and checksum.');
  }
  return {
    headline: inputText(value.headline, 'Headline', 200),
    body: inputText(value.body, 'Body', 4000),
    disclosure: inputText(value.disclosure, 'Disclosure', 2500, false),
    evidenceIds, ...(creativeDocument ? { creativeDocument } : {}),
  };
}

function inputEvidence(value, product, id, actor, at) {
  if (!record(value)) fail('invalid-input', 'Provide source text and provenance.');
  if (inputProduct(value.product) !== product) fail('invalid-evidence', 'The source must apply to the campaign product.');
  const { issuedOn, effectiveOn, expiresOn = null } = value;
  if (![issuedOn, effectiveOn].every(isDate) ||
    (expiresOn !== null && (!isDate(expiresOn) || issuedOn > expiresOn || effectiveOn > expiresOn))) {
    fail('invalid-input', 'Use valid YYYY-MM-DD dates or leave expiry unstated. The source cannot expire before issue or effect.');
  }
  const sourceText = inputExcerpt(value.sourceText, 'Source excerpt', 6000);
  const parsed = parseSourceTerms(sourceText, product);
  if (value.facts !== undefined && !record(value.facts)) fail('invalid-input', 'Selected terms must match the source excerpt.');
  const entries = Object.entries(value.facts ?? parsed.facts);
  if (entries.some(([key, fact]) => !Object.hasOwn(parsed.facts, key) || parsed.facts[key] !== fact)) {
    fail('invalid-evidence', 'A selected term does not match an unambiguous term in the source excerpt.');
  }
  const facts = Object.fromEntries(entries);
  const attachment = inputAttachment(value);
  return {
    id, product, issuedOn, effectiveOn, expiresOn, kind: 'provided', sourceText, facts,
    terms: parsed.terms.filter((term) => Object.hasOwn(facts, term.key)), unknowns: parsed.unknowns,
    addedBy: actor, addedAt: at, ...attachment,
    title: inputText(value.title, 'Source title', 160),
    reference: inputText(value.reference, 'Source reference', 200),
    summary: inputText(value.summary, 'Source summary', 600, false),
  };
}

function inputExcerpt(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    fail('invalid-input', label + ' must be non-empty plain text of at most ' + max + ' characters.');
  }
  return value;
}

function inputAttachment(value) {
  if (value.documentId == null && value.checksum == null) return {};
  if (typeof value.documentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.documentId) ||
    typeof value.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(value.checksum)) {
    fail('invalid-evidence', 'An original document reference requires a document ID and SHA-256 checksum.');
  }
  return { documentId: value.documentId, checksum: value.checksum.toLowerCase() };
}

function normalizedEvidence(workspace) {
  return workspace.evidence.map((doc) => !doc.kind && seedSourceIds.has(doc.id)
    ? { ...doc, kind: 'fictional' } : doc);
}

export function getPreflightContext(workspace, campaign, { now = new Date().toISOString(), evidenceIds, evidence } = {}) {
  const version = getCurrentVersion(campaign);
  const attached = evidenceIds ?? version?.evidenceIds ?? [];
  const docs = evidence ?? normalizedEvidence(workspace);
  const fictional = workspace.mode !== 'private' && seedCampaignIds.has(campaign?.id) && version?.sourceMode !== 'live' &&
    !attached.some((id) => docs.some((doc) => doc.id === id && doc.kind !== 'fictional'));
  return { product: campaign?.product, asOf: fictional ? workspace.demoDate : new Date(now).toISOString().slice(0, 10),
    sourceMode: fictional ? 'fictional' : 'live' };
}

function makeVersion(workspace, campaign, content, actor, at, number) {
  const evidence = normalizedEvidence(workspace);
  const context = getPreflightContext(workspace, campaign, { now: at, evidenceIds: content.evidenceIds, evidence });
  return {
    ...content, id: campaign.id + '-v' + number, number, createdAt: at, createdBy: actor,
    submittedAt: at, decision: null, annotations: [], checkedAsOf: context.asOf, sourceMode: context.sourceMode,
    attachments: evidence.filter((doc) => doc.documentId && content.evidenceIds.includes(doc.id))
      .map(({ id: sourceId, documentId, checksum }) => ({ sourceId, documentId, checksum })),
    findings: preflight(content, evidence, context),
  };
}

function event(id, type, campaignId, versionId, actor, at, note, extra = {}) {
  return { id: 'event-' + id, type, campaignId, versionId, actor, at, note, ...extra };
}

export function createBlankWorkspace() {
  return { schemaVersion: 1, mode: 'private', revision: 0, demoDate: null, campaigns: [], evidence: [], audit: [] };
}

export function createDemoWorkspace() {
  const packets = seedPackets();
  const workspace = {
    schemaVersion: 1, mode: 'sample', revision: 0, demoDate,
    campaigns: [], evidence: packets.flatMap((packet) => packet.sources.map((doc) => ({ ...doc, kind: 'fictional' }))), audit: [],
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

export function getActiveClaimAnnotations(version) {
  const active = new Map();
  for (const annotation of version?.annotations ?? []) active.set(annotation.field + ':' + annotation.offset + ':' + annotation.quote, annotation);
  return [...active.values()];
}

function reviewFindings(workspace, campaign, version, now, confirmedSourceIds) {
  const evidence = normalizedEvidence(workspace);
  const context = getPreflightContext(workspace, campaign, { now, evidenceIds: version.evidenceIds, evidence });
  const findings = preflight(version, evidence, { ...context, confirmedSourceIds });
  for (const annotation of getActiveClaimAnnotations(version)) {
    const source = evidence.find((doc) => doc.id === annotation.sourceId && version.evidenceIds.includes(doc.id));
    const current = source?.kind === 'provided' && isCurrentSource(source, campaign.product, context.asOf);
    const { outcome, note, quote, field, sourceId, locator } = annotation;
    const status = outcome === 'contradicted' ? 'mismatch'
      : current && outcome === 'supported' ? 'matched' : 'insufficient-evidence';
    findings.push({
      id: annotation.id, origin: 'human', annotationId: annotation.id, status,
      title: status === 'matched' ? 'Reviewer found supporting evidence' : status === 'mismatch'
        ? 'Reviewer found contradictory evidence' : 'Reviewer claim needs current evidence',
      detail: note + (outcome === 'supported' && !current ? ' The cited source is not current on ' + context.asOf + '.' : ''),
      quote, field, sourceId, sourceIds: sourceId ? [sourceId] : [], reference: locator,
      key: null, expected: null, actual: null, passage: annotation.passage, actor: annotation.actor, at: annotation.at,
    });
  }
  return findings;
}

export function getReviewFindings(workspace, campaign, version, { now = new Date().toISOString() } = {}) {
  if (!version) return [];
  if (version.decision || getCurrentVersion(campaign)?.id !== version.id) return version.findings;
  return reviewFindings(workspace, campaign, version, now, []);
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
    if (field === 'creativeDocument') {
      return before?.documentId === after?.documentId && before?.checksum === after?.checksum
        ? [] : [{ field, before: before ?? null, after: after ?? null }];
    }
    return before === after ? [] : [{ field, before, after }];
  });
}

export function applyAction(workspace, action, { now = new Date().toISOString(), actorId } = {}) {
  if (!record(action)) fail('invalid-input', 'A workflow action is required.');
  if (!['create-campaign', 'request-changes', 'approve', 'submit-revision', 'add-evidence', 'create-source', 'annotate-claim'].includes(action.type)) {
    fail('invalid-action', 'Unknown workflow action.');
  }
  if (typeof now !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(now) ||
    !isDate(now.slice(0, 10)) || !Number.isFinite(Date.parse(now))) {
    fail('invalid-input', 'Use a valid ISO timestamp for the action.');
  }
  const at = new Date(now).toISOString();
  const actor = inputText(action.actor, 'Actor', 80);
  const attribution = actorId == null ? {} : { actorId: inputText(actorId, 'Actor ID', 128) };
  const revision = workspace.revision + 1;
  const finish = (changes, type, campaign, version, note, extra, before = []) => ({
    ...workspace, ...changes, revision,
    audit: [...workspace.audit, ...before, event(revision, type, campaign?.id ?? null, version?.id ?? null, actor, at, note, { ...extra, ...attribution })],
  });
  const makeEvidence = (value, product, id) => ({
    ...inputEvidence(value, product, id, actor, at), ...(actorId == null ? {} : { addedById: attribution.actorId }),
  });
  const addSource = (campaign, version) => {
    const product = campaign?.product ?? inputProduct(action.evidence?.product);
    const evidence = makeEvidence(action.evidence, product, 'evidence-' + revision);
    return finish({ evidence: [...workspace.evidence, evidence] }, 'evidence-added', campaign, version,
      'Added source ' + evidence.reference + ' to the evidence library.', { evidenceId: evidence.id });
  };
  const submitVersion = (campaign, content, number) => {
    const inputs = action.sources ?? [];
    if (!Array.isArray(inputs) || inputs.length > 3) fail('invalid-input', 'Add at most three pasted sources per submission.');
    const sources = inputs.map((value, index) => makeEvidence(value, campaign.product, 'evidence-' + revision + '-' + (index + 1)));
    const sourceState = sources.length ? { ...workspace, evidence: [...workspace.evidence, ...sources] } : workspace;
    const body = { ...content, evidenceIds: [...content.evidenceIds, ...sources.map((source) => source.id)] };
    if (body.evidenceIds.length > 8) fail('invalid-input', 'Choose up to eight evidence documents.');
    const version = makeVersion(sourceState, campaign, body, actor, at, number);
    if (actorId != null) version.createdById = attribution.actorId;
    const sourceEvents = sources.map((source, i) => event(revision + '-source-' + (i + 1), 'evidence-added', campaign.id, version.id,
      actor, at, 'Added source ' + source.reference + ' to the evidence library.', { evidenceId: source.id, ...attribution }));
    return { version, evidence: sourceState.evidence, sourceEvents };
  };
  if (action.type === 'create-source') return addSource(null, null);
  if (action.type === 'create-campaign') {
    const campaign = {
      id: 'campaign-' + revision,
      title: inputText(action.title, 'Campaign title', 120),
      product: inputProduct(action.product),
      channel: inputText(action.channel, 'Channel', 80),
      owner: action.owner == null ? actor : inputText(action.owner, 'Owner', 80),
      reviewer: inputText(action.reviewer, 'Reviewer', 80, false),
      status: 'in-review',
    };
    const content = inputContent(action.content, campaign.product, workspace);
    const note = inputText(action.note, 'Submission note', 2000, false);
    const { version, evidence, sourceEvents } = submitVersion(campaign, content, 1);
    return finish({ evidence, campaigns: [...workspace.campaigns, { ...campaign, versions: [version] }] },
      'submitted', campaign, version, note || 'Initial creative submitted for review.', {}, sourceEvents);
  }
  const campaign = workspace.campaigns.find((item) => item.id === action.campaignId);
  if (!campaign) fail('campaign-not-found', 'That campaign is not in this workspace.');
  const version = getCurrentVersion(campaign);
  if (action.versionId !== version.id) fail('stale-version', 'The campaign has a newer version. Refresh before taking action.');
  const update = (nextCampaign, nextVersion, type, note, changes = {}, extra, before) => finish({
    ...changes, campaigns: workspace.campaigns.map((item) => item.id === campaign.id ? nextCampaign : item),
  }, type, campaign, nextVersion, note, extra, before);
  if (action.type === 'add-evidence') return addSource(campaign, version);
  if (action.type === 'submit-revision') {
    const content = inputContent(action.content, campaign.product, workspace);
    const note = inputText(action.note, 'Submission note', 2000, false);
    const { version: next, evidence, sourceEvents } = submitVersion(campaign, content, version.number + 1);
    if (diffVersions(version, next).length === 0) fail('unchanged-version', 'Change the copy or evidence before resubmitting.');
    return update({ ...campaign, status: 'in-review', versions: [...campaign.versions, next] }, next,
      'submitted', note || 'Revised creative submitted for review.', { evidence }, {}, sourceEvents);
  }
  if (campaign.status !== 'in-review' || version.decision) {
    fail('not-in-review', 'Only a version currently in review can receive a decision.');
  }
  const replaceCurrent = (next, status, type, note, extra) => update({
    ...campaign, status, versions: [...campaign.versions.slice(0, -1), next],
  }, next, type, note, {}, extra);
  if (action.type === 'annotate-claim') {
    const { field, outcome } = action;
    if (!FIELDS.slice(0, 3).includes(field) || !['supported', 'contradicted', 'needs-evidence'].includes(outcome)) {
      fail('invalid-input', 'Choose a valid claim field and outcome.');
    }
    const quote = inputExcerpt(action.quote, 'Claim quote', 1000);
    const note = inputText(action.note, 'Claim review note', 2000);
    const first = version[field].indexOf(quote);
    const offset = action.offset ?? first;
    if (!Number.isSafeInteger(offset) || offset < 0 || version[field].slice(offset, offset + quote.length) !== quote ||
      (action.offset == null && version[field].indexOf(quote, first + 1) !== -1)) {
      fail('invalid-claim', 'Select an exact occurrence of the claim in this version.');
    }
    let sourceId = null, locator = null, passage = null;
    if (outcome !== 'needs-evidence' || action.sourceId != null || action.locator != null || action.passage != null) {
      const source = workspace.evidence.find((doc) => doc.id === action.sourceId && version.evidenceIds.includes(doc.id));
      if (source?.kind !== 'provided') fail('invalid-evidence', 'Link an attached source with a supplied excerpt.');
      sourceId = source.id;
      locator = inputText(action.locator, 'Source page or section', 200);
      passage = inputExcerpt(action.passage, 'Source passage', 2000);
      if (!source.sourceText.includes(passage)) fail('invalid-evidence', 'The passage must appear verbatim in the source excerpt.');
      if (outcome === 'supported' && !isCurrentSource(source, campaign.product, at.slice(0, 10))) {
        fail('invalid-evidence', 'A supporting source must be current on the review date.');
      }
    }
    const resolvesAnnotationId = action.resolvesAnnotationId ?? null;
    if (resolvesAnnotationId !== null && (outcome !== 'supported' || !campaign.versions.slice(0, -1).some((prior) =>
      prior.annotations?.some((annotation) => annotation.id === resolvesAnnotationId && annotation.outcome !== 'supported')))) {
      fail('invalid-claim', 'Link a prior unresolved annotation in this campaign when recording its resolution.');
    }
    const annotation = { id: 'claim-' + revision, field, offset, quote, outcome, note, resolvesAnnotationId,
      sourceId, locator, passage, actor, at, ...attribution };
    const next = { ...version, annotations: [...(version.annotations ?? []), annotation] };
    next.findings = reviewFindings(workspace, campaign, next, at, []);
    return replaceCurrent(next, 'in-review', 'claim-annotated', note, { annotationId: annotation.id, resolvesAnnotationId });
  }
  const note = inputText(action.note, 'Decision note', 2000);
  const outcome = action.type === 'approve' ? 'approved' : 'changes-requested';
  const context = getPreflightContext(workspace, campaign, { now: at });
  let findings = reviewFindings(workspace, campaign, version, at, []);
  if (outcome === 'approved' && getApprovalBlockers({ findings }).length > 0) {
    fail('approval-blocked', 'Resolve the blocking preflight findings in a new submission before approving.');
  }
  const decision = { outcome, note, actor, at, ...attribution };
  if (outcome === 'approved' && version.creativeDocument) {
    if (action.creativeDocumentReviewed !== true) {
      fail('confirmation-required', 'Confirm that you reviewed the original creative attached to this exact version.');
    }
    decision.creativeDocumentReviewed = true;
  }
  if (outcome === 'approved' && context.sourceMode === 'live') {
    const required = workspace.evidence.filter((doc) => doc.kind === 'provided' && version.evidenceIds.includes(doc.id) &&
      isCurrentSource(doc, campaign.product, context.asOf)).map((doc) => doc.id);
    const confirmed = action.confirmedSourceIds;
    if (!Array.isArray(confirmed) || confirmed.length !== required.length ||
      new Set(confirmed).size !== confirmed.length || !required.every((id) => confirmed.includes(id))) {
      fail('confirmation-required', 'Confirm exactly the current sources attached to this version.');
    }
    decision.confirmedSourceIds = [...confirmed];
    decision.manualReviewNote = inputText(action.manualReviewNote, 'Manual review note', 2000);
    findings = reviewFindings(workspace, campaign, version, at, confirmed);
  }
  const decided = { ...version, findings, decision, decisionCheckedAsOf: context.asOf };
  return replaceCurrent(decided, outcome, outcome, note);
}
