import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.PROOFDESK_TEST_URL;

async function api(path = "", { method = "GET", cookie, body, origin } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (origin) headers.Origin = origin;
  const response = await fetch(new URL("/api/workspace" + path, base), {
    method,
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  return {
    status: response.status,
    body: await response.json(),
    setCookie: response.headers.get("Set-Cookie"),
  };
}

function cookieHeader(response) {
  const cookie = response.setCookie;
  assert.ok(cookie);
  assert.match(cookie, /; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+/);
  if (new URL(base).protocol === "https:") {
    assert.match(cookie, /^__Host-proofdesk=[a-f0-9]{64};/);
    assert.match(cookie, /; Secure$/);
  } else {
    assert.match(cookie, /^proofdesk_dev=[a-f0-9]{64};/);
  }
  return cookie.split(";")[0];
}

test("isolated demos, explicit sharing, atomic version-bound writes and session reload", {
  skip: !base && "Start Wrangler with local D1 and set PROOFDESK_TEST_URL.",
}, async () => {
  const missing = await api("/share", { method: "POST" });
  assert.equal(missing.status, 401);
  const [initial, isolated] = await Promise.all([api(), api()]);
  assert.equal(initial.status, 200);
  assert.equal(initial.body.revision, 0);
  const author = cookieHeader(initial);
  const stranger = cookieHeader(isolated);
  assert.notEqual(author, stranger);

  const badOrigin = await api("/share", { method: "POST", cookie: author, origin: "https://example.invalid" });
  assert.equal(badOrigin.status, 403);
  const grant = await api("/share", { method: "POST", cookie: author, origin: new URL(base).origin });
  assert.equal(grant.status, 200);
  assert.match(grant.body.token, /^[a-f0-9]{64}$/);
  const opened = await api("/join", { method: "POST", body: { token: grant.body.token } });
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body, initial.body);
  const reviewer = cookieHeader(opened);
  assert.notEqual(author, reviewer);

  const campaign = initial.body.workspace.campaigns.find(({ id }) => id === "harbor-mortgage");
  assert.ok(campaign);
  const versionId = campaign.versions.at(-1).id;
  const action = {
    type: "request-changes", actor: "Demo reviewer", campaignId: campaign.id, versionId,
    note: "Label the interest rate and APR separately.",
  };
  const write = (cookie, revision, input) => api("/actions", {
    method: "POST", cookie, body: { revision, action: input },
  });
  const staleVersion = await write(reviewer, 0, { ...action, versionId: "wrong-version" });
  assert.equal(staleVersion.status, 422);
  const blockedApproval = await write(reviewer, 0, { ...action, type: "approve" });
  assert.equal(blockedApproval.status, 422);
  const malformed = await api("/actions", { method: "POST", cookie: reviewer, body: "{" });
  assert.equal(malformed.status, 400);
  const large = await write(reviewer, 0, { ...action, note: "x".repeat(48 * 1024) });
  assert.equal(large.status, 413);
  assert.equal((await api("", { cookie: reviewer })).body.revision, 0);

  const twoWriters = await Promise.all([
    write(author, 0, action),
    write(reviewer, 0, { ...action, note: "Use the dated evidence for the exact rate and APR." }),
  ]);
  assert.deepEqual(twoWriters.map(({ status }) => status).sort(), [200, 409]);
  const saved = twoWriters.find(({ status }) => status === 200).body;
  const conflict = twoWriters.find(({ status }) => status === 409).body;
  assert.equal(saved.revision, 1);
  assert.equal(saved.workspace.revision, 1);
  assert.equal(conflict.error.code, "revision_conflict");
  assert.equal(conflict.revision, 1);
  assert.deepEqual(conflict.workspace, saved.workspace);
  assert.equal(saved.workspace.campaigns.find(({ id }) => id === campaign.id).status, "changes-requested");

  const reloaded = await api("", { cookie: author });
  assert.deepEqual(reloaded.body, saved);
  assert.equal(reloaded.setCookie, null);
  assert.deepEqual((await api("", { cookie: reviewer })).body, saved);
  assert.deepEqual((await api("", { cookie: stranger })).body, initial.body);
  assert.deepEqual((await api()).body, initial.body);

  const replacement = await api("/share", { method: "POST", cookie: author });
  assert.equal(replacement.status, 200);
  const discarded = await api("/join", { method: "POST", body: { token: grant.body.token } });
  assert.equal(discarded.status, 404);
  assert.equal(discarded.body.error.code, "invalid_share");
  const laterReader = await api("/join", { method: "POST", body: { token: replacement.body.token } });
  assert.deepEqual(laterReader.body, saved);

  const intake = {
    type: "create-campaign", actor: "Demo affiliate", title: "Example affiliate landing page",
    product: "personal-loan", channel: "Affiliate landing page",
    content: {
      headline: "8.49% APR with a 36-month term", body: "Example installment loan for a planned expense.",
      disclosure: "Example rate for qualified borrowers. Terms and availability vary.", evidenceIds: [],
    },
  };
  const invalidIntake = await write(author, 1, { ...intake, product: "unsupported" });
  assert.equal(invalidIntake.status, 422);
  const submitted = await write(author, 1, intake);
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.revision, 2);
  const event = submitted.body.workspace.audit.at(-1);
  const newCampaign = submitted.body.workspace.campaigns.find(({ id }) => id === event.campaignId);
  assert.equal(newCampaign.title, intake.title);
  assert.equal(newCampaign.status, "in-review");
  assert.ok(newCampaign.versions[0].findings.some(({ status }) => status === "insufficient-evidence"));
  assert.equal((await write(reviewer, 2, { ...action, type: "approve", campaignId: newCampaign.id, versionId: event.versionId })).status, 422);

  const fixed = await write(author, 2, {
    type: "submit-revision", campaignId: campaign.id, versionId, actor: "Demo author",
    content: {
      headline: "5.75% interest rate and 6.08% APR on a 30-year fixed-rate mortgage",
      body: "Explore this fictional fixed-rate mortgage.",
      disclosure: "For eligible borrowers. Rates may change before lock. Subject to credit approval.",
      evidenceIds: ["harbor-rate-sheet"],
    },
  });
  assert.equal(fixed.status, 200);
  const revised = fixed.body.workspace.campaigns.find(({ id }) => id === campaign.id).versions.at(-1);
  assert.notEqual(revised.id, versionId);
  const approve = { ...action, type: "approve", note: "Verified the revised creative against the dated source." };
  assert.equal((await write(reviewer, 3, approve)).status, 422);
  const approved = await write(reviewer, 3, { ...approve, versionId: revised.id });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.revision, 4);
  const [old, current] = approved.body.workspace.campaigns.find(({ id }) => id === campaign.id).versions;
  assert.equal(old.decision.outcome, "changes-requested");
  assert.equal(current.decision.outcome, "approved");
  assert.deepEqual((await api("", { cookie: author })).body, approved.body);
});
