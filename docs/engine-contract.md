# Proofdesk engine contract

For the current private-workspace input, attachment and approval contract, see [real-input-contract.md](real-input-contract.md). The notes below also describe the original fictional walkthrough and older schema-v1 snapshots.

`src/engine/index.mjs` is a dependency-free ES module shared by browser and Cloudflare. All data is JSON serializable. The engine never stores data or makes network requests. Persist one complete workspace per demo; mutations should be serialized or written using a compare-and-set against `workspace.revision`. Demo dates are fictional.

## State

- `Workspace`: `{ schemaVersion: 1, revision, demoDate, campaigns, evidence, audit }`. The seed packet operates as of `demoDate`; it does not become stale solely as the site ages.
- `Campaign`: `{ id, title, product, channel, owner, reviewer, status, versions }`. Products: `mortgage`, `credit-card`, `personal-loan`. Statuses: `in-review`, `changes-requested`, `approved`, `draft`. Versions are oldest first.
- `Version`: `{ id, number, headline, body, disclosure, evidenceIds, createdAt, createdBy, submittedAt, findings, decision }`. A decision is null or `{ outcome: 'changes-requested' | 'approved', note, actor, at }`. Submitting creates a new version; past versions (including their decisions and source pointers) are retained.
- `Evidence`: `{ id, title, product, reference, issuedOn, effectiveOn, expiresOn, facts, summary }`. Dates use ISO date-only format; `expiresOn` is inclusive. Facts are keyed by `interestRate`, `apr`, `introApr`, `introMonths`, `annualFee`, `termYears`, `termMonths`, `rateType`, `minApr`, `maxApr`; rates are numeric percentage points, fees are USD, and rate type is `fixed` or `variable`.
- `Finding`: `{ id, key, status, title, detail, quote, field, sourceId, sourceIds, expected, actual, reference }`. Status: `mismatch`, `insufficient-evidence`, `missing-disclosure`, `matched`, or `manual-review`. Nullable fields are explicit. `field` is `headline`, `body`, `disclosure`, or null. `key` is the compared fact where applicable; `sourceIds` identifies all sources considered for that finding. Findings are scoped preflight results, never a compliance verdict.
- `AuditEvent`: `{ id, type, campaignId, versionId, actor, at, note, evidenceId? }`. Oldest first in append order. Types: `submitted`, `changes-requested`, `approved`, `evidence-added`. Only evidence-add events include `evidenceId`.

## Reads

`createDemoWorkspace()` returns independent seed data. `getCurrentVersion(campaign)` returns the current version or null. `getQueue(workspace)` puts in-review campaigns first and sorts by latest submission within status. `preflight(version, evidenceDocs, { product, asOf })` returns findings, considering only attached documents. Always pass `campaign.product` and `workspace.demoDate` when previewing sandbox copy to match server submissions. `getApprovalBlockers(version)` selects unresolved deterministic findings. `diffVersions(previous, current)` returns changed fields as `{ field, before, after }` rows; compares headline, body, disclosure and source IDs.

## Writes

`applyAction(workspace, action, { now } = {})` returns a new workspace; invalid actions throw `WorkflowError` with `code` and human-readable `message`. `now` is an optional ISO timestamp for tests. Valid actions increment revision by one. Action types and inputs:

- `{ type: 'request-changes' | 'approve', campaignId, versionId, note, actor }`: current submitted version only. Note is required. Approval is a human action and cannot bypass unresolved deterministic findings. Manual-review prompts are nonblocking.
- `{ type: 'create-campaign', actor, title, product, channel, owner?, reviewer?, note?, content: { headline, body, disclosure, evidenceIds } }`: creates a uniquely identified campaign with a submitted v1 and runs preflight. `owner` defaults to `actor` and `reviewer` defaults to `Maya Chen`. The action can submit without an attachment so the queue can explicitly surface missing evidence. The last audit event gives the new `campaignId` and `versionId`. Same content validation as resubmission.
- `{ type: 'submit-revision', campaignId, versionId, actor, note?, content: { headline, body, disclosure, evidenceIds } }`: uses the current version as its base, creates a numbered immutable submission, records fresh findings, and returns to review. Also works from an approved version without carrying approval over.
- `{ type: 'add-evidence', campaignId, versionId, actor, evidence: { title, product, reference, issuedOn, effectiveOn, expiresOn, facts, summary? } }`: adds an immutable structured source, not attached until a new version is submitted with its ID. Look at the last event or last evidence item for the generated ID.

Creative input requires a headline (200 characters max), body (4,000), optional disclosure (2,500), and an explicit `evidenceIds` array (up to eight). Unknown or wrong-product attachments are rejected. An empty list, expired attachment, missing source fact, or conflicting current facts can enter review but cannot be approved. A revision must change copy or attachments.

## Evaluation and limits

Run `node --test tests/engine.test.mjs`. The suite gives separate labeled outcomes for mismatches, disclosure gaps, missing/unusable evidence, supported controls, and an unclassified claim routed to human review. It also exercises exact-version approval, stale-version rejection, approval invalidation on revision, append-only history, new affiliate intake and evidence intake. This is a small synthetic evaluation, not real-world accuracy or a legal completeness measure. Covered claims are limited to the supported wording patterns; visual hierarchy, overall meaning, unrecognized language, offer eligibility, and applicable rules remain with the human reviewer.

Mortgage seed ID: `harbor-mortgage`. Secondary seed IDs: `northstar-card` and `cedar-loan`. See the seed data for exact creative and evidence copy. This is a sandbox: no authentication, shared production data, or legal determination is implied by these demo actor labels and records.
