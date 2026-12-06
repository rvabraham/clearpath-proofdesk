import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAction, createBlankWorkspace, createDemoWorkspace, diffVersions, getApprovalBlockers, getCurrentVersion,
  getPreflightContext, getReviewFindings, parseSourceTerms,
} from '../src/engine/index.mjs';

const now = '2026-12-06T17:00:00.000Z';
const tomorrow = '2026-12-07T00:00:00.000Z';
const apply = (workspace, action, time = now) => applyAction(workspace, { actor: 'Test reviewer', ...action },
  { now: time, actorId: 'tester-id' });
const juniper = {
  title: 'Juniper Ridge Fixed 25', product: 'mortgage', reference: 'JR-F25 §2',
  issuedOn: '2026-11-28', effectiveOn: '2026-12-01', expiresOn: '2026-12-06',
  sourceText: 'Interest rate: 5.62%\nAPR: 5.97%\nLoan term: 25 years\nRate type: Fixed',
  documentId: 'original-evidence-a', checksum: 'a'.repeat(64),
};
const fresh = (workspace) => JSON.parse(JSON.stringify(workspace));
const change = (workspace, action, when = now) => {
  const campaign = workspace.campaigns.at(-1);
  return apply(workspace, { campaignId: campaign.id, versionId: getCurrentVersion(campaign).id, ...action }, when);
};
const approve = (workspace, evidenceIds, extra = {}, when = now) => change(workspace, {
  type: 'approve', note: 'Compared exact creative against attached sources.',
  manualReviewNote: 'Checked copy, transcription, restrictions, and all unsupported language.',
  confirmedSourceIds: evidenceIds, ...extra,
}, when);
const throwsCode = (code) => ({ code });

test('blank mode contains no fixture data; prior schema-v1 fictional workspaces load', () => {
  const blank = createBlankWorkspace();
  assert.deepEqual([blank.mode, blank.campaigns, blank.evidence, blank.audit], ['private', [], [], []]);
  const legacy = fresh(createDemoWorkspace());
  delete legacy.mode;
  legacy.evidence.forEach((doc) => delete doc.kind);
  const card = legacy.campaigns.find((c) => c.product === 'credit-card');
  assert.equal(getPreflightContext(legacy, card, { now }).asOf, legacy.demoDate);
  const live = apply(legacy, { type: 'create-campaign', title: 'New outside offer', channel: 'Direct mail', product: 'credit-card',
    content: { headline: '0% intro APR', body: 'Apply online.', evidenceIds: ['northstar-pricing'] } });
  const version = getCurrentVersion(live.campaigns.at(-1));
  assert.equal(version.checkedAsOf, '2026-12-06');
  assert.ok(getApprovalBlockers(version).some((f) => f.status === 'insufficient-evidence'));
});

test('unseen fixed mortgage: source intake, mismatch, correction, original review, exact approval and expiry', () => {
  const workspace = apply(createBlankWorkspace(), { type: 'create-source', evidence: juniper });
  const source = workspace.evidence[0];
  assert.deepEqual(source.facts, { interestRate: 5.62, apr: 5.97, termYears: 25, rateType: 'fixed' });
  assert.deepEqual(workspace.audit[0], {
    id: 'event-1', type: 'evidence-added', campaignId: null, versionId: null, actor: 'Test reviewer',
    actorId: 'tester-id', at: now, note: 'Added source JR-F25 §2 to the evidence library.', evidenceId: source.id,
  });
  const original = { documentId: 'juniper-creative-v1', checksum: 'b'.repeat(64) };
  const submitted = apply(workspace, { type: 'create-campaign', title: 'Early December direct mailer',
    product: 'mortgage', channel: 'Direct mail envelope insert', owner: 'Avery D', reviewer: 'Robin P',
    content: { headline: '5.62% APR on a 25-year fixed-rate mortgage', body: 'See if a new home is right for you.',
      evidenceIds: [source.id], creativeDocument: original } });
  const v1 = getCurrentVersion(submitted.campaigns.at(-1));
  assert.equal(v1.checkedAsOf, '2026-12-06');
  const [mismatch] = getApprovalBlockers(v1);
  assert.deepEqual([mismatch.quote, mismatch.actual, mismatch.expected, mismatch.sourceTerms[0].line], ['5.62% APR', 5.62, 5.97, 2]);
  assert.throws(() => approve(submitted, [source.id]), throwsCode('approval-blocked'));
  const returned = change(submitted, { type: 'request-changes', note: 'Use the APR from line two.' });
  const newOriginal = { ...original, documentId: 'juniper-creative-v2', checksum: 'c'.repeat(64) };
  const fixed = change(returned, { type: 'submit-revision', content: { ...v1,
    headline: v1.headline.replace('5.62%', '5.97%'), creativeDocument: newOriginal } });
  const v2 = getCurrentVersion(fixed.campaigns.at(-1));
  assert.deepEqual(diffVersions(v1, v2).map((row) => row.field), ['headline', 'creativeDocument']);
  assert.deepEqual(v2.attachments, [{ sourceId: source.id, documentId: juniper.documentId, checksum: juniper.checksum }]);
  assert.equal(v2.findings.find((f) => f.key === 'apr').status, 'manual-review');
  assert.equal(v2.findings.find((f) => f.key === 'apr').requiresSourceConfirmation, true);
  assert.throws(() => approve(fixed, [source.id]), throwsCode('confirmation-required'));
  assert.throws(() => approve(fixed, [], { creativeDocumentReviewed: true }), throwsCode('confirmation-required'));
  assert.throws(() => approve(fixed, [source.id], { creativeDocumentReviewed: true, manualReviewNote: '' }), throwsCode('invalid-input'));
  assert.throws(() => approve(fixed, [source.id], { versionId: v1.id, creativeDocumentReviewed: true }), throwsCode('stale-version'));
  assert.throws(() => approve(fixed, [source.id], { creativeDocumentReviewed: true }, tomorrow), throwsCode('approval-blocked'));
  const approved = approve(fresh(fixed), [source.id], { creativeDocumentReviewed: true });
  const signed = getCurrentVersion(approved.campaigns.at(-1));
  assert.equal(signed.findings.find((f) => f.key === 'apr').status, 'matched');
  assert.equal(signed.decision.actorId, 'tester-id');
  assert.deepEqual(signed.creativeDocument, newOriginal);
  assert.equal(signed.decision.creativeDocumentReviewed, true);
  assert.equal(signed.decisionCheckedAsOf, '2026-12-06');
  assert.equal(getReviewFindings(approved, approved.campaigns.at(-1), signed, { now: tomorrow }).find((f) => f.key === 'apr').status, 'matched');
});

test('new card CSV parses candidate values, detects an unfamiliar APR range mismatch and leaves unknown wording unverified', () => {
  const text = 'Term,Value\n"Intro Purchase APR","2.9%"\nIntro period,9 months\nOngoing APR,"18.65% to 28.15% variable"\nAnnual Fee,$45\nPurchase window,"Select categories, terms apply"';
  const parsed = parseSourceTerms(text, 'credit-card');
  assert.deepEqual(parsed.facts, { introApr: 2.9, introMonths: 9, minApr: 18.65, maxApr: 28.15, rateType: 'variable', annualFee: 45 });
  assert.equal(parsed.terms.find((t) => t.key === 'maxApr').line, 4);
  assert.deepEqual(parsed.unknowns.map((row) => row.line), [6]);
  const offer = { title: 'Aurora Terms', product: 'credit-card', reference: 'Aurora price table p. 3',
    issuedOn: '2026-11-18', effectiveOn: '2026-12-01', expiresOn: null, sourceText: text };
  const campaign = apply(createBlankWorkspace(), { type: 'create-campaign', title: 'Aurora store card', product: 'credit-card',
    channel: 'Register receipt', sources: [offer], content: { headline: '2.9% intro APR for the first 9 months',
      body: 'Get 11% back in select stores.', disclosure: 'Then 18.65%–27.15% variable APR with a $45 annual fee.', evidenceIds: [] } });
  const version = getCurrentVersion(campaign.campaigns[0]);
  assert.equal(campaign.evidence[0].expiresOn, null);
  assert.equal(campaign.audit[0].evidenceId, version.evidenceIds[0]);
  assert.deepEqual(getApprovalBlockers(version).map((f) => f.key), ['maxApr']);
  assert.ok(version.findings.some((f) => f.quote === '11%' && f.status === 'manual-review'));
});

test('fabricated facts, contradictory lines, future evidence, and unsupported terms do not verify', () => {
  const workspace = createBlankWorkspace();
  assert.throws(() => apply(workspace, { type: 'create-source', evidence: { ...juniper, facts: { apr: 5.62 } } }), throwsCode('invalid-evidence'));
  assert.deepEqual(parseSourceTerms('APR: 3.44%\nAPR: 6.99%', 'mortgage').facts, {});
  assert.deepEqual(parseSourceTerms('APR: pending approval\nAPR: 6.99%', 'mortgage').facts, {});
  assert.deepEqual(parseSourceTerms('APR range: 7.25%\nRepayment term: by arrangement', 'personal-loan').facts, {});
  assert.deepEqual(parseSourceTerms('Intro period: 9 billing cycles', 'credit-card').facts, {});
  const submitted = apply(workspace, { type: 'create-campaign', title: 'Future personal loan', product: 'personal-loan',
    channel: 'Print flyer', sources: [{ ...juniper, product: 'personal-loan', issuedOn: '2026-12-07',
      sourceText: 'APR: 9.81%', expiresOn: null }], content: { headline: 'APR: 9.81%', body: 'Borrow for moving.', evidenceIds: [] } });
  assert.equal(getApprovalBlockers(getCurrentVersion(submitted.campaigns[0]))[0].status, 'insufficient-evidence');
  const ambiguous = apply(workspace, { type: 'create-campaign', title: 'Qualified personal loan offer', product: 'personal-loan',
    channel: 'Print flyer', sources: [{ ...juniper, product: 'personal-loan', sourceText: 'APR: 9.81%', expiresOn: null }],
    content: { headline: 'Starting at 9.81% APR', body: 'Borrow for moving.', evidenceIds: [] } });
  assert.ok(!getCurrentVersion(ambiguous.campaigns[0]).findings.some((f) => f.key === 'apr'));
});

test('unfamiliar prose: multi-source claims, exact citations, versioned corrections and server-attributed approval', () => {
  const main = { title: 'Windward repayment guide', product: 'personal-loan', reference: 'WG Oct edition, p. 4',
    issuedOn: '2026-11-01', effectiveOn: '2026-11-01', expiresOn: null,
    sourceText: 'Borrowers may change their due day once per calendar year.\nPaper applications may be mailed.' };
  const supplement = { ...main, title: 'Windward delivery terms', reference: 'WL-18 §5',
    sourceText: 'We mail application packets without charge.\nWe do not deliver loan proceeds by courier.' };
  const content = { headline: 'Request a fee-free mailed application packet',
    body: 'Change your due day each month. Request a packet by mail.', evidenceIds: [] };
  const submitted = apply(createBlankWorkspace(), { type: 'create-campaign', title: 'Windward response mailer', product: 'personal-loan',
    channel: 'Reply card', sources: [main, supplement], content });
  const v1 = getCurrentVersion(submitted.campaigns[0]);
  const [mainId, supplementId] = v1.evidenceIds;
  assert.ok(v1.findings.some((f) => f.title === 'No supported terms recognized'));
  assert.ok(!v1.findings.some((f) => f.status === 'matched'));
  assert.throws(() => change(submitted, { type: 'annotate-claim', field: 'body', quote: 'guaranteed delivery',
    outcome: 'needs-evidence', note: 'Find an authoritative source.' }), throwsCode('invalid-claim'));
  assert.throws(() => change(submitted, { type: 'annotate-claim', field: 'headline', quote: content.headline,
    outcome: 'supported', note: 'Delivery wording', sourceId: supplementId, locator: '§5', passage: 'This sentence is invented.' }), throwsCode('invalid-evidence'));
  const contradicted = change(submitted, { type: 'annotate-claim', field: 'body', quote: 'Change your due day each month',
    outcome: 'contradicted', note: 'The guide allows one change per calendar year, not monthly.', sourceId: mainId,
    locator: 'Page 4', passage: 'Borrowers may change their due day once per calendar year.' });
  assert.throws(() => approve(contradicted, v1.evidenceIds), throwsCode('approval-blocked'));
  const issue = contradicted.audit.at(-1).annotationId;
  const returned = change(contradicted, { type: 'request-changes', note: 'Update the stated frequency.' });
  const corrected = change(returned, { type: 'submit-revision', content: { ...v1,
    body: 'Change your due day once per calendar year. Request a packet by mail.' } });
  const annotated = change(corrected, { type: 'annotate-claim', field: 'body', quote: 'Change your due day once per calendar year',
    outcome: 'supported', note: 'Matches permitted frequency.', sourceId: mainId, locator: 'Page 4',
    passage: 'Borrowers may change their due day once per calendar year.', resolvesAnnotationId: issue });
  const completed = change(annotated, { type: 'annotate-claim', field: 'headline', quote: content.headline,
    outcome: 'supported', note: 'Supported by the delivery supplement.', sourceId: supplementId,
    locator: '§5', passage: 'We mail application packets without charge.' });
  const approved = approve(completed, v1.evidenceIds);
  const exact = getCurrentVersion(approved.campaigns[0]);
  assert.equal(exact.annotations[0].resolvesAnnotationId, issue);
  assert.equal(exact.annotations[1].actorId, 'tester-id');
  assert.deepEqual(exact.findings.filter((f) => f.status === 'matched').map((f) => [f.origin, f.sourceId]), [
    ['human', mainId], ['human', supplementId],
  ]);
  assert.equal(approved.campaigns[0].versions[0].annotations[0].outcome, 'contradicted');
});
