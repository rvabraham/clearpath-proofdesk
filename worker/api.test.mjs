import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { accounts, sampleGrant, teamA, teamB } from "./api-fixtures.mjs";

const base = process.env.PROOFDESK_TEST_URL;
if (base && new URL(base).hostname !== "localhost") throw new Error("Use http://localhost:<port> with isolated test fixtures.");
const skip = !base && "Run Wrangler with the local test fixtures.";
const [submitter, reviewer, outsider, admin] = accounts;

function accountCookie(account) {
  return (new URL(base).protocol === "https:" ? "__Host-proofdesk-account" : "proofdesk_account_dev") + "=" + account.token;
}

async function request(path, { method = "GET", account, body, raw, headers = {}, cookie, origin } = {}) {
  const response = await fetch(new URL("/api/" + path, base), {
    method,
    headers: {
      ...(account ? { Cookie: accountCookie(account) } : cookie ? { Cookie: cookie } : {}),
      ...(method === "GET" ? {} : { Origin: origin ?? new URL(base).origin }),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: raw ?? JSON.stringify(body),
  });
  assert.ok(response.headers.get("Cache-Control")?.split(",").some((directive) => directive.trim() === "no-store"));
  const data = response.headers.get("Content-Type")?.includes("application/json")
    ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}

const query = (team) => "?teamId=" + team;
const get = (team, account) => request("workspace" + query(team), { account });
const write = (account, revision, action, team = teamA) => request("workspace/actions" + query(team), {
  method: "POST", account, body: { revision, action },
});

test("anonymous example is read-only; legacy links cannot select a team", { skip }, async () => {
  const sample = await request("workspace?mode=sample");
  assert.equal(sample.status, 200);
  assert.equal(sample.data.workspace.mode, "sample");
  assert.ok(sample.data.workspace.campaigns.some(({ id }) => id === "harbor-mortgage"));
  const malicious = { revision: 0, action: { type: "create-source", evidence: { sourceText: "not an example" } } };
  assert.equal((await request("workspace/actions", { method: "POST", body: malicious })).status, 403);
  assert.equal((await request("workspace/share", { method: "POST" })).status, 403);
  assert.equal((await get(teamA)).status, 401);
  assert.equal((await request("workspace?mode=sample&teamId=" + teamA, { account: reviewer })).status, 400);
  assert.equal((await request("workspace/join" + query(teamA), { method: "POST", body: { token: sampleGrant } })).status, 400);
  const joined = await request("workspace/join", { method: "POST", body: { token: sampleGrant } });
  assert.equal(joined.status, 200);
  assert.equal(joined.data.revision, 3);
  assert.match(joined.headers.get("Set-Cookie"), /; Path=\/; HttpOnly; SameSite=Strict;/);
  const cookie = joined.headers.get("Set-Cookie").split(";")[0];
  assert.equal((await request("workspace?mode=sample", { cookie })).data.revision, 3);
  assert.equal((await request("workspace" + query(teamA), { cookie })).status, 401);
});

test("team roles, optimistic writes, grounded originals, and exact version review", { skip }, async () => {
  const start = await get(teamA, submitter);
  assert.equal(start.status, 200);
  assert.equal(start.data.revision, 0);
  assert.equal(start.data.team.role, "submitter");
  for (const key of ["campaigns", "evidence", "audit"]) assert.deepEqual(start.data.workspace[key], []);
  assert.equal((await get(teamA, outsider)).status, 403);
  assert.equal((await get(teamB, submitter)).status, 403);
  assert.equal((await request("workspace/actions" + query(teamA), {
    method: "POST", account: submitter, origin: "https://example.invalid", body: { revision: 0, action: {} },
  })).status, 403);

  const today = new Date().toISOString().slice(0, 10);
  const excerpt = "Term,Value\nAPR,8.49%\nLoan term,36 months";
  const evidence = {
    title: "Local test pricing", product: "personal-loan", reference: "Fixture §2",
    issuedOn: today, effectiveOn: today, expiresOn: null, sourceText: excerpt,
  };
  const upload = (team, account, raw) => request("workspace/documents" + query(team), {
    method: "POST", account, raw, headers: {
      "Content-Type": "text/plain", "X-Document-Name": "fixture.txt",
      "X-Document-SHA256": createHash("sha256").update(raw).digest("hex"),
    },
  });
  const foreign = await upload(teamB, outsider, excerpt);
  assert.equal(foreign.status, 201, foreign.data.error?.message);
  assert.equal((await upload(teamA, reviewer, excerpt)).status, 403);
  const original = await upload(teamA, submitter, excerpt);
  const creative = await upload(teamA, submitter, "Fictional test creative");
  const correction = await upload(teamA, submitter, "Corrected fictional test creative");
  for (const item of [original, creative, correction]) assert.equal(item.status, 201, item.data.error?.message);
  const getFile = (team, account, record) => request("workspace/documents/" + record.data.document.id + query(team), { account });
  assert.equal((await getFile(teamA, outsider, original)).status, 403);
  assert.equal((await getFile(teamB, outsider, original)).status, 404);
  const downloaded = await getFile(teamA, reviewer, original);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.data, excerpt);
  assert.match(downloaded.headers.get("Content-Disposition"), /^attachment/);
  const tuple = ({ data: { document } }) => ({ documentId: document.id, checksum: document.sha256 });
  const source = { type: "create-source", actor: "Forged actor", evidence: { ...evidence, ...tuple(original) } };
  assert.equal((await write(reviewer, 0, source)).status, 403);
  assert.equal((await write(submitter, 0, { ...source, evidence: { ...evidence, ...tuple(foreign) } })).status, 422);
  assert.equal((await write(submitter, 0, { ...source, evidence: { ...source.evidence, checksum: "0".repeat(64) } })).status, 422);
  assert.equal((await write(submitter, 0, { ...source, evidence: { ...source.evidence, facts: { apr: 9 } } })).status, 422);
  const simultaneous = await Promise.all([write(submitter, 0, source), write(submitter, 0, source)]);
  assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [200, 409]);
  const saved = simultaneous.find(({ status }) => status === 200).data;
  const conflict = simultaneous.find(({ status }) => status === 409).data;
  assert.deepEqual(conflict.workspace, saved.workspace);
  const sourceEvent = saved.workspace.audit.at(-1);
  assert.equal(sourceEvent.campaignId, null);
  assert.equal(sourceEvent.actor, submitter.label);
  assert.equal(sourceEvent.actorId, submitter.id);
  assert.equal(saved.workspace.evidence[0].facts.apr, 8.49);

  const content = {
    headline: "8.49% APR with a 36-month term", body: "A fixture loan offer.",
    disclosure: "Terms and eligibility apply.", evidenceIds: [sourceEvent.evidenceId], creativeDocument: tuple(creative),
  };
  const intake = { type: "create-campaign", title: "Fixture seasonal offer", product: "personal-loan", channel: "Web", content };
  assert.equal((await write(submitter, 1, { ...intake, sources: [{ ...evidence, ...tuple(foreign) }] })).status, 422);
  assert.equal((await write(submitter, 1, { ...intake, content: { ...content, creativeDocument: tuple(foreign) } })).status, 422);
  const submitted = await write(submitter, 1, intake);
  assert.equal(submitted.status, 200, submitted.data.error?.message);
  const [campaign] = submitted.data.workspace.campaigns;
  const [v1] = campaign.versions;
  assert.deepEqual(v1.creativeDocument, tuple(creative));
  assert.equal(v1.createdById, submitter.id);
  assert.ok(v1.findings.some((finding) => finding.requiresSourceConfirmation));
  const correctionRequest = {
    type: "request-changes", campaignId: campaign.id, versionId: v1.id, note: "Replace the submitted original.",
  };
  assert.equal((await write(submitter, 2, correctionRequest)).status, 403);
  assert.equal((await write(reviewer, 2, correctionRequest)).status, 200);
  const resubmitted = await write(submitter, 3, {
    type: "submit-revision", campaignId: campaign.id, versionId: v1.id,
    content: { ...content, creativeDocument: tuple(correction) },
  });
  assert.equal(resubmitted.status, 200, resubmitted.data.error?.message);
  const [retained, v2] = resubmitted.data.workspace.campaigns[0].versions;
  assert.deepEqual(retained.creativeDocument, tuple(creative));
  assert.deepEqual(v2.creativeDocument, tuple(correction));
  assert.notEqual(v1.id, v2.id);
  const approve = {
    ...correctionRequest, type: "approve", note: "Reviewed the exact version and source.",
    confirmedSourceIds: [sourceEvent.evidenceId], manualReviewNote: "Checked the copy and original.",
  };
  assert.equal((await write(reviewer, 4, { ...approve, creativeDocumentReviewed: true })).status, 422);
  assert.equal((await write(reviewer, 4, { ...approve, versionId: v2.id })).status, 422);
  const approved = await write(reviewer, 4, { ...approve, versionId: v2.id, creativeDocumentReviewed: true });
  assert.equal(approved.status, 200, approved.data.error?.message);
  assert.equal(approved.data.workspace.campaigns[0].versions[1].decision.actorId, reviewer.id);
  assert.deepEqual((await get(teamA, submitter)).data.workspace, approved.data.workspace);
  assert.equal((await get(teamB, outsider)).data.revision, 0);
  const revoked = await request("auth/teams/" + teamA + "/members/" + submitter.id + "/revoke", {
    method: "POST", account: admin, body: {},
  });
  assert.equal(revoked.status, 200, revoked.data.error?.message);
  assert.equal((await get(teamA, submitter)).status, 403);
  assert.equal((await write(submitter, 5, source)).status, 403);
  assert.equal((await upload(teamA, submitter, excerpt)).status, 403);
  assert.deepEqual((await get(teamA, reviewer)).data.workspace, approved.data.workspace);
});
