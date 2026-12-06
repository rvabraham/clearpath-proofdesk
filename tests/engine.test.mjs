import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAction, createDemoWorkspace, diffVersions, getApprovalBlockers, getCurrentVersion,
  getQueue, preflight, WorkflowError,
} from '../src/engine/index.mjs';

const now = '2026-05-14T15:30:00.000Z';
const byId = (w, id = 'harbor-mortgage') => w.campaigns.find((c) => c.id === id);
const submit = (w, type, values = {}, id) => {
  const campaign = byId(w, id);
  return applyAction(w, {
    type, campaignId: campaign.id, versionId: getCurrentVersion(campaign).id, actor: 'Maya Chen', ...values,
  }, { now });
};
const error = (code) => (e) => e instanceof WorkflowError && e.code === code;
const ws = createDemoWorkspace();
const source = ws.evidence.find((doc) => doc.id === 'harbor-rate-sheet');
const mortgage = { product: 'mortgage', asOf: ws.demoDate };
const contents = (headline, evidenceIds = [source.id]) => ({
  headline, body: 'Explore financing for a new home.', disclosure: 'Subject to eligibility.', evidenceIds,
});

// Hand-labeled controls and boundaries for the scoped preflight.
const evaluation = [
  ['flagship APR is mislabeled', '5.75% APR on a 30-year fixed-rate mortgage', [source], [source.id], ['mismatch:apr']],
  ['correct mortgage APR and note rate', '5.75% interest rate and 6.08% APR', [source], [source.id], []],
  ['interest rate without APR', '5.75% interest rate', [source], [source.id], ['missing-disclosure:apr']],
  ['labeled APR before the number', 'APR: 6.08%', [source], [source.id], []],
  ['spelled-out APR matches', '6.08% annual percentage rate', [source], [source.id], []],
  ['variable conflicts with fixed source', '6.08% APR on a variable-rate mortgage', [source], [source.id], ['mismatch:rateType']],
  ['advertised term differs', '6.08% APR on a 15-year mortgage', [source], [source.id], ['mismatch:termYears']],
  ['existing but unattached source does not count', '6.08% APR', [source], [], ['insufficient-evidence:apr']],
  ['source missing claimed fact', '6.08% APR', [{ ...source, facts: { interestRate: 5.75 } }], [source.id], ['insufficient-evidence:apr']],
  ['expired source with same price', '6.08% APR', [{ ...source, expiresOn: '2026-05-13' }], [source.id], ['insufficient-evidence:apr']],
  ['expiration date is inclusive', '6.08% APR', [{ ...source, expiresOn: ws.demoDate }], [source.id], []],
  ['future-effective source with same price', '6.08% APR', [{ ...source, effectiveOn: '2026-05-15' }], [source.id], ['insufficient-evidence:apr']],
  ['invalid calendar date does not count', '6.08% APR', [{ ...source, expiresOn: '2026-06-31' }], [source.id], ['insufficient-evidence:apr']],
  ['same number on wrong product does not count', '6.08% APR', [{ ...source, product: 'personal-loan' }], [source.id], ['insufficient-evidence:apr']],
  ['multiple active prices cannot be cherry-picked', '6.08% APR', [source, { ...source, id: 'other', facts: { apr: 7.08 } }], [source.id, 'other'], ['insufficient-evidence:apr']],
  ['concordant attachments support the claim', '6.08% APR', [source, { ...source, id: 'other' }], [source.id, 'other'], []],
  ['unknown percentage stays in the human lane', 'Put down 10%', [source], [source.id], []],
  ['missing packet remains a blocker even without a parsed rate', 'Make your next move', [source], [], ['insufficient-evidence:null']],
];

for (const [label, headline, docs, ids, expected] of evaluation) {
  test('evaluation: ' + label, () => {
    const findings = preflight(contents(headline, ids), docs, mortgage);
    const actual = getApprovalBlockers({ findings }).map((f) => f.status + ':' + f.key).sort();
    assert.deepEqual(actual, [...expected].sort());
    if (headline === 'Put down 10%') {
      assert.ok(findings.some((f) => f.quote === '10%' && f.status === 'manual-review'));
    }
  });
}

test('queue contains a mismatch, clean card range, and insufficient stale loan evidence', () => {
  const queue = getQueue(ws);
  assert.deepEqual(queue.map((c) => c.id), ['harbor-mortgage', 'northstar-card', 'cedar-loan']);
  const [mismatch] = getApprovalBlockers(getCurrentVersion(queue[0]));
  assert.deepEqual([mismatch.quote, mismatch.actual, mismatch.expected, mismatch.sourceId], ['5.75% APR', 5.75, 6.08, source.id]);
  const card = getCurrentVersion(queue[1]);
  assert.deepEqual(getApprovalBlockers(card), []);
  assert.deepEqual(card.findings.filter((f) => ['minApr', 'maxApr'].includes(f.key)).map((f) => f.actual), [19.99, 27.99]);
  const [stale] = getApprovalBlockers(getCurrentVersion(queue[2]));
  assert.equal(stale.status, 'insufficient-evidence');
  assert.equal(stale.sourceId, 'cedar-april-pricing');
  assert.match(stale.detail, /expired on 2026-04-30/);
});

test('card disclosure gaps and ongoing APR conflict are separate findings', () => {
  const card = byId(ws, 'northstar-card');
  const version = getCurrentVersion(card);
  const results = preflight({ ...version, headline: '0% intro APR on purchases', disclosure: '' }, ws.evidence,
    { product: card.product, asOf: ws.demoDate });
  assert.deepEqual(getApprovalBlockers({ findings: results }).map((f) => f.title), [
    'Intro period is missing', 'Ongoing APR is missing',
  ]);
  const mismatched = preflight({ ...version, disclosure: 'Then 19.99%–25.99% variable APR. No annual fee.' }, ws.evidence,
    { product: card.product, asOf: ws.demoDate });
  assert.deepEqual(getApprovalBlockers({ findings: mismatched }).map((f) => f.key), ['maxApr']);
});

test('request, revise, diff, approve exact v2, then edit to unapproved v3', () => {
  const baseline = JSON.stringify(ws);
  const v1 = getCurrentVersion(byId(ws));
  assert.throws(() => submit(ws, 'approve', { note: 'Reviewed.' }), error('approval-blocked'));
  assert.throws(() => submit(ws, 'request-changes', { note: '  ' }), error('invalid-input'));
  const requested = submit(ws, 'request-changes', { note: 'Change the advertised APR to 6.08%.' });
  assert.equal(byId(requested).status, 'changes-requested');
  assert.equal(getCurrentVersion(byId(requested)).decision.outcome, 'changes-requested');
  const fixed = submit(requested, 'submit-revision', {
    actor: 'Jordan Lee', content: { ...v1, headline: v1.headline.replace('5.75%', '6.08%') },
  });
  const v2 = getCurrentVersion(byId(fixed));
  assert.deepEqual(diffVersions(v1, v2), [{ field: 'headline', before: v1.headline, after: v2.headline }]);
  assert.equal(v2.number, 2);
  assert.equal(v2.decision, null);
  assert.equal(byId(fixed).status, 'in-review');
  assert.throws(() => submit(fixed, 'approve', { versionId: v1.id, note: 'Old tab.' }), error('stale-version'));
  const approved = submit(fixed, 'approve', { note: 'Checked the APR, disclosure and linked source.' });
  assert.equal(byId(approved).status, 'approved');
  assert.equal(getCurrentVersion(byId(approved)).decision.actor, 'Maya Chen');
  assert.equal(approved.audit.at(-1).versionId, v2.id);
  assert.throws(() => submit(approved, 'approve', { note: 'Duplicate approval.' }), error('not-in-review'));
  const edited = submit(approved, 'submit-revision', { content: { ...v2, body: v2.body + ' Learn more.' } });
  assert.equal(byId(edited).status, 'in-review');
  assert.deepEqual(byId(edited).versions.map((v) => v.decision?.outcome ?? null), ['changes-requested', 'approved', null]);
  assert.deepEqual(edited.audit.slice(-4).map((e) => [e.type, e.versionId]), [
    ['changes-requested', v1.id], ['submitted', v2.id], ['approved', v2.id], ['submitted', getCurrentVersion(byId(edited)).id],
  ]);
  assert.equal(edited.revision, 4);
  assert.equal(JSON.stringify(ws), baseline);
  assert.deepEqual(JSON.parse(JSON.stringify(edited)), edited);
});

test('new affiliate intake accepts missing evidence but cannot be approved', () => {
  const action = {
    type: 'create-campaign', actor: 'Taylor Lee', title: 'Affiliate home purchase', channel: 'Affiliate landing page',
    product: 'mortgage', content: contents('6.08% APR on a 30-year mortgage', []),
  };
  const opened = applyAction(ws, action, { now });
  const audit = opened.audit.at(-1);
  assert.equal(audit.type, 'submitted');
  const campaign = byId(opened, audit.campaignId);
  assert.equal(campaign.owner, 'Taylor Lee');
  assert.equal(campaign.reviewer, '');
  assert.equal(getQueue(opened)[0].id, campaign.id);
  assert.deepEqual(getApprovalBlockers(getCurrentVersion(campaign)).map((f) => f.status), ['insufficient-evidence', 'insufficient-evidence']);
  assert.throws(() => submit(opened, 'approve', { note: 'Attempted bypass.' }, campaign.id), error('approval-blocked'));
  const second = applyAction(opened, { ...action, content: contents('6.08% APR') }, { now });
  assert.notEqual(second.audit.at(-1).campaignId, campaign.id);
  assert.deepEqual(getApprovalBlockers(getCurrentVersion(byId(second, second.audit.at(-1).campaignId))).map((f) => f.status), ['insufficient-evidence']);
  assert.equal(createDemoWorkspace().campaigns.length, 3);
});

test('intake validates product, evidence scope, and creative lengths', () => {
  const action = {
    type: 'create-campaign', actor: 'Taylor Lee', title: 'Mortgage offer', channel: 'Email',
    product: 'mortgage', content: contents('6.08% APR'),
  };
  assert.throws(() => applyAction(ws, { ...action, product: 'cash-advance' }), error('invalid-input'));
  assert.throws(() => applyAction(ws, { ...action, title: '' }), error('invalid-input'));
  assert.throws(() => applyAction(ws, { ...action, content: contents('x'.repeat(201)) }), error('invalid-input'));
  assert.throws(() => applyAction(ws, { ...action, content: contents('6.08% APR', ['northstar-pricing']) }), error('invalid-evidence'));
  assert.throws(() => applyAction(ws, { ...action, content: contents('6.08% APR', ['invented']) }), error('invalid-evidence'));
});

test('new evidence is immutable, audited, and can only support a new submission', () => {
  const campaignId = 'cedar-loan';
  const prior = getCurrentVersion(byId(ws, campaignId));
  const evidence = {
    product: 'personal-loan', title: 'May partner pricing', reference: 'CG May supplement',
    issuedOn: '2026-05-01', effectiveOn: '2026-05-01', expiresOn: '2026-05-31',
    facts: { apr: 8.49, termMonths: 36 }, sourceText: 'APR: 8.49%\nLoan term: 36 months',
  };
  assert.throws(() => submit(ws, 'add-evidence', { evidence: { ...evidence, expiresOn: '2026-04-30' } }, campaignId), error('invalid-input'));
  assert.throws(() => submit(ws, 'add-evidence', { evidence: { ...evidence, facts: { apr: '8.49' } } }, campaignId), error('invalid-evidence'));
  const added = submit(ws, 'add-evidence', { evidence }, campaignId);
  const audit = added.audit.at(-1);
  const sourceId = audit.evidenceId;
  assert.equal(audit.type, 'evidence-added');
  assert.equal(audit.versionId, prior.id);
  assert.deepEqual(getCurrentVersion(byId(added, campaignId)), prior);
  assert.throws(() => submit(added, 'approve', { note: 'Still stale.' }, campaignId), error('approval-blocked'));
  assert.throws(() => submit(added, 'submit-revision', { content: { ...prior } }, campaignId), error('unchanged-version'));
  evidence.facts.apr = 99;
  const revised = submit(added, 'submit-revision', { content: { ...prior, evidenceIds: [sourceId] } }, campaignId);
  const current = getCurrentVersion(byId(revised, campaignId));
  assert.deepEqual(diffVersions(prior, current), [{ field: 'evidenceIds', before: prior.evidenceIds, after: [sourceId] }]);
  assert.deepEqual(getApprovalBlockers(current), []);
  assert.equal(submit(revised, 'approve', { note: 'Used current pricing and reviewed presentation.',
    confirmedSourceIds: [sourceId], manualReviewNote: 'Reviewed offer context and eligibility.' }, campaignId).audit.at(-1).versionId, current.id);
});
