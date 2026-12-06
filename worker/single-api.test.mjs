import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { accounts, legacySession, sampleGrant, teamA } from "./api-fixtures.mjs";

const base = process.env.PROOFDESK_SINGLE_TEST_URL;
if (base && new URL(base).hostname !== "localhost") throw new Error("Use isolated localhost fixtures.");
const skip = !base && "Run a local Worker with WORKSPACE_MODE=single and DOCUMENT_STORAGE=d1.";
const reserved = "00000000-0000-4000-8000-000000000001";
const oldCookies = "proofdesk_dev=" + legacySession + "; proofdesk_account_dev=" + accounts[0].token;

async function request(path = "", { body, raw, method = "GET", cookie, origin, digest, name } = {}) {
  const response = await fetch(new URL("/api/" + path, base), {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(raw === undefined ? {} : {
        "Content-Type": "text/plain",
        "X-Document-Name": name ?? "test.txt",
        "X-Document-SHA256": digest ?? createHash("sha256").update(raw).digest("hex"),
      }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method === "GET" ? {} : { Origin: origin ?? new URL(base).origin }),
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const value = response.headers.get("Content-Type")?.includes("json") ? await response.json() : await response.text();
  assert.match(response.headers.get("Cache-Control") ?? "", /\bno-store\b/);
  assert.equal(response.headers.get("Set-Cookie"), null);
  return { status: response.status, value };
}

const workspace = (options) => request("workspace", options);
const write = (revision, action, options) => request("workspace/actions", {
  method: "POST", body: { revision, action }, ...options,
});

test("one workspace without accounts, legacy access, or arbitrary workspace selectors", { skip }, async () => {
  const initial = await workspace();
  assert.equal(initial.status, 200);
  assert.equal(initial.value.deploymentMode, "single");
  assert.equal(initial.value.revision, 0);
  assert.deepEqual(initial.value.workspace.campaigns, []);
  assert.deepEqual(await workspace({ cookie: oldCookies }), initial);
  const sample = await request("workspace?mode=sample", { cookie: oldCookies });
  assert.equal(sample.value.revision, 0);
  assert.equal(sample.value.workspace.mode, "sample");
  assert.ok(sample.value.workspace.campaigns.some(({ id }) => id === "harbor-mortgage"));
  for (const id of [teamA, reserved]) {
    assert.equal((await request("workspace?teamId=" + id, { cookie: oldCookies })).status, 400);
    assert.equal((await request("workspace/documents?teamId=" + id, { method: "POST", raw: "test" })).status, 400);
  }
  assert.equal((await request("auth/session", { cookie: oldCookies })).status, 404);
  assert.equal((await request("workspace/join", { method: "POST", body: { token: sampleGrant } })).status, 404);
  assert.equal((await request("workspace/share", { method: "POST" })).status, 404);
  const teamDocumentId = process.env.PROOFDESK_TEAM_TEST_ORIGINAL_ID;
  if (teamDocumentId) {
    assert.equal((await request("workspace/documents/" + teamDocumentId, { cookie: oldCookies })).status, 404);
  }
  const action = { type: "create-campaign", title: "Fixture campaign", product: "mortgage", channel: "Web",
    content: { headline: "Test headline", body: "Test copy", evidenceIds: [] } };
  assert.equal((await request("workspace/actions?mode=sample", { method: "POST", body: { revision: 0, action } })).status, 400);
  assert.equal((await write(0, action, { origin: "https://example.invalid" })).status, 403);

  const today = new Date().toISOString().slice(0, 10);
  const sourceText = "Term,Value\nAPR,8.49%\nLoan term,36 months";
  const file = await request("workspace/documents", { method: "POST", raw: sourceText });
  assert.equal(file.status, 201, file.value.error?.message);
  assert.match(file.value.url, /^\/api\/workspace\/documents\/[a-f0-9-]+$/);
  assert.equal((await request(file.value.url.slice(5))).value, sourceText);
  const source = {
    type: "create-source", actorId: accounts[0].id,
    evidence: {
      title: "Test source", product: "personal-loan", reference: "Local test terms",
      issuedOn: today, effectiveOn: today, expiresOn: null, sourceText,
      documentId: file.value.document.id, checksum: file.value.document.sha256,
    },
  };
  const results = await Promise.all([write(0, source), write(0, source, { cookie: oldCookies })]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const saved = results.find(({ status }) => status === 200).value;
  const stale = results.find(({ status }) => status === 409).value;
  assert.deepEqual(stale.workspace, saved.workspace);
  assert.equal(stale.deploymentMode, "single");
  assert.equal(saved.workspace.audit[0].actor, "Team member");
  assert.equal("actorId" in saved.workspace.audit[0], false);
  const evidenceId = saved.workspace.evidence[0].id;
  const submitted = await write(1, {
    ...action, product: "personal-loan", actor: "Unverified fixture label",
    content: { ...action.content, headline: "8.49% APR for a 36-month term", evidenceIds: [evidenceId] },
  });
  assert.equal(submitted.status, 200, submitted.value.error?.message);
  assert.equal(submitted.value.workspace.audit.at(-1).actor, "Unverified fixture label");
  assert.equal("actorId" in submitted.value.workspace.audit.at(-1), false);
  const [campaign] = submitted.value.workspace.campaigns;
  const [version] = campaign.versions;
  const approval = {
    type: "approve", campaignId: campaign.id, versionId: "not-the-current-version",
    note: "Test exact-version decision", manualReviewNote: "Test manual review", confirmedSourceIds: [evidenceId],
  };
  assert.equal((await write(2, approval)).status, 422);
  const approved = await write(2, { ...approval, versionId: version.id });
  assert.equal(approved.status, 200, approved.value.error?.message);
  assert.deepEqual((await workspace()).value, approved.value);
  assert.deepEqual((await workspace({ cookie: oldCookies })).value, approved.value);
  assert.equal((await request("workspace?mode=sample", { cookie: oldCookies })).value.revision, 0);
});
