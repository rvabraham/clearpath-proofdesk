import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDocumentMetadata, handleDocumentRequest } from "../worker/documents/index.mjs";
import { D1_DOCUMENT_CHUNK_BYTES, MAX_D1_DOCUMENT_BYTES } from "../worker/documents/d1.mjs";
import { documentChecksum, MAX_DOCUMENT_BYTES } from "../src/documents/formats.mjs";
import { extractDocument } from "../src/documents/extract.mjs";
import { documentUrl } from "../src/documents/client.mjs";
import { generatedPng, generatedRatePdf } from "../test/document-fixtures.mjs";

const team = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const shared = "00000000-0000-4000-8000-000000000001";
const member = { teamId: team, userId: "member", tokenHash: "hash", role: "submitter" };
const origin = "https://proofdesk.example";
const endpoint = `${origin}/api/workspace/documents`;

function context(storage = "r2") {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/0003_auth.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../migrations/0004_workspace_documents.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../migrations/0005_document_storage_d1.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../migrations/0006_single_workspace.sql", import.meta.url), "utf8"));
  const insertTeam = sql.prepare("INSERT INTO auth_teams VALUES (?, ?, 1)");
  insertTeam.run(team, "First");
  insertTeam.run(other, "Other");
  sql.prepare("INSERT INTO auth_accounts VALUES (?, 'Reviewer role fixture', 1)").run(member.userId);
  sql.prepare("INSERT INTO auth_memberships (team_id, user_id, role) VALUES (?, ?, ?)").run(team, member.userId, member.role);
  sql.prepare("INSERT INTO auth_memberships (team_id, user_id, role) VALUES (?, ?, ?)").run(other, member.userId, member.role);
  sql.prepare("INSERT INTO auth_sessions VALUES (?, ?, 1, ?)").run(member.tokenHash, member.userId, Date.now() + 2 ** 20);
  const db = { prepare: (query) => ({
    bind: (...args) => ({
      first: async () => sql.prepare(query).get(...args) ?? null,
      all: async () => ({ results: sql.prepare(query).all(...args) }),
      run: async () => ({ meta: { changes: sql.prepare(query).run(...args).changes } }),
      query,
      args,
    }),
  }) };
  db.batch = async (statements) => {
    sql.exec("BEGIN IMMEDIATE");
    try {
      const result = statements.map(({ query, args }) => ({ meta: { changes: sql.prepare(query).run(...args).changes } }));
      sql.exec("COMMIT");
      return result;
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  };
  const originals = new Map();
  const bucket = {
    put: async (key, bytes, { sha256, onlyIf }) => {
      assert.equal(sha256, await documentChecksum(bytes));
      assert.deepEqual(onlyIf, { etagDoesNotMatch: "*" });
      assert.equal(originals.has(key), false);
      originals.set(key, bytes.slice());
      return {};
    },
    get: async (key) => {
      const bytes = originals.get(key);
      return bytes ? { size: bytes.length, body: new Blob([bytes]).stream() } : null;
    },
    delete: async (key) => originals.delete(key),
  };
  const env = { DB: db, DOCUMENTS: bucket, DOCUMENT_STORAGE: storage };
  return {
    sql, env, originals, bucket,
    call: (request, id = team, options = {}) =>
      handleDocumentRequest(request, env, id, { canUpload: true, member: id && { ...member, teamId: id }, ...options }),
  };
}

async function upload(bytes, mime = "application/pdf", headers = {}, scope = team) {
  return new Request(`${endpoint}${scope ? `?teamId=${scope}` : ""}`, {
    method: "POST",
    headers: {
      "Content-Type": mime,
      Origin: origin,
      "X-Document-Name": encodeURIComponent("Quartz’s original"),
      "X-Document-SHA256": await documentChecksum(bytes),
      ...headers,
    },
    body: bytes,
  });
}

test("stores exact original, scopes metadata and bytes, and never renders PDF inline", async () => {
  const { env, call } = context();
  const bytes = generatedRatePdf();
  const response = await call(await upload(bytes));
  assert.equal(response.status, 201);
  const { document, url } = await response.json();
  assert.equal(document.sha256, await documentChecksum(bytes));
  assert.deepEqual({ ...await getDocumentMetadata(env, team, document.id) }, document);
  assert.equal(await getDocumentMetadata(env, other, document.id), null);
  const request = new Request(origin + url);
  assert.equal((await call(request, other)).status, 404);
  assert.equal((await call(request, null)).status, 401);
  assert.equal((await call(new Request(`${origin}${url}&preview=1`))).status, 415);
  const original = await call(request);
  assert.equal(original.status, 200);
  assert.match(original.headers.get("content-disposition"), /^attachment; filename\*=UTF-8''Quartz%E2%80%99s/);
  assert.equal(original.headers.get("cache-control"), "private, no-store");
  assert.equal(original.headers.get("content-security-policy"), "sandbox; default-src 'none'");
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), bytes);
  const revision = await (await call(await upload(bytes))).json();
  assert.notEqual(revision.document.id, document.id);
});

test("validates content before storage and permits inline preview only for raster", async () => {
  const { call, originals } = context();
  const bytes = generatedPng();
  const spoof = new TextEncoder().encode("<svg><text>Not PNG</text></svg>");
  assert.equal((await call(await upload(spoof, "image/png"))).status, 415);
  assert.equal((await call(await upload(spoof, "image/svg+xml"))).status, 415);
  assert.equal((await call(await upload(bytes, "image/png", { "X-Document-SHA256": "0".repeat(64) }))).status, 422);
  assert.equal((await call(await upload(bytes, "image/png", { "Content-Length": String(MAX_DOCUMENT_BYTES + 1) }))).status, 413);
  assert.equal((await call(await upload(new Uint8Array(MAX_DOCUMENT_BYTES + 1), "image/png"))).status, 413);
  assert.equal((await call(await upload(bytes, "image/png", { Origin: "https://other.example" }))).status, 403);
  assert.equal((await call(await upload(bytes, "image/png"), team, { canUpload: false })).status, 403);
  assert.equal(originals.size, 0);
  const response = await call(await upload(bytes, "image/png"));
  const { url } = await response.json();
  const preview = await call(new Request(`${origin}${url}&preview=1`));
  assert.equal(preview.headers.get("content-type"), "image/png");
  assert.match(preview.headers.get("content-disposition"), /^inline/);
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), bytes);
});

test("denies an upload if membership is revoked before metadata commits", async () => {
  const { call, sql, bucket, originals } = context();
  const put = bucket.put;
  bucket.put = async (...args) => {
    const result = await put(...args);
    sql.prepare("UPDATE auth_memberships SET revoked_at = 1 WHERE team_id = ? AND user_id = ?").run(team, member.userId);
    return result;
  };
  assert.equal((await call(await upload(generatedRatePdf()))).status, 403);
  assert.equal(originals.size, 0);
});

test("a team that hits its original-file limit keeps no unregistered duplicate", async () => {
  const { call, sql, originals } = context();
  const insert = sql.prepare("INSERT INTO team_documents (id, team_id, name, mime, size, sha256, created_at) VALUES (?, ?, 'first', 'text/plain', 1, ?, 1)");
  for (let i = 0; i < 30; i += 1) insert.run(`stored-${i}`, team, "0".repeat(64));
  const result = await call(await upload(generatedRatePdf()));
  assert.equal(result.status, 422);
  assert.equal((await result.json()).error.code, "document_quota_reached");
  assert.equal(originals.size, 0);
});

test("UTF-8 text exposes anchored candidates and images require manual transcription", async () => {
  const text = await extractDocument(new Blob(["New customers only\r\nAPR: 8.37%"], { type: "text/plain; charset=utf-8" }));
  assert.equal(text.status, "candidate");
  assert.deepEqual(text.pages[0].lines[1], { line: 2, text: "APR: 8.37%", cells: ["APR: 8.37%"] });
  assert.equal((await extractDocument(new Blob([generatedPng()], { type: "image/png" }))).status, "manual");
});

test("D1 stores byte-exact multi-chunk PDF and PNG, serves only raster inline, and isolates teams", async () => {
  const { env, sql, call, originals } = context("d1");
  delete env.DOCUMENTS;
  for (const [bytes, mime] of [[generatedRatePdf(D1_DOCUMENT_CHUNK_BYTES * 2), "application/pdf"], [generatedPng(D1_DOCUMENT_CHUNK_BYTES), "image/png"]]) {
    const created = await call(await upload(bytes, mime));
    assert.equal(created.status, 201);
    const { document, url } = await created.json();
    assert.equal(document.sha256, await documentChecksum(bytes));
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM team_document_chunks WHERE document_id = ?").get(document.id).n,
      Math.ceil(bytes.length / D1_DOCUMENT_CHUNK_BYTES));
    assert.equal((await call(new Request(origin + url), other)).status, 404);
    assert.equal((await call(new Request(origin + url), team, { member: undefined })).status, 401);
    const preview = await call(new Request(`${origin}${url}&preview=1`));
    assert.equal(preview.status, mime === "image/png" ? 200 : 415);
    if (preview.ok) assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), bytes);
    const download = await call(new Request(origin + url));
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
  }
  assert.equal(originals.size, 0);
});

test("D1 corruption or missing chunks returns 503 without bytes or a storage fallback", async () => {
  const { env, sql, call, bucket } = context("d1");
  bucket.get = () => assert.fail("D1 must not fall back to R2");
  const { document, url } = await (await call(await upload(generatedPng(), "image/png"))).json();
  const request = new Request(origin + url);
  sql.prepare("UPDATE team_document_chunks SET bytes = zeroblob(length(bytes)) WHERE document_id = ?").run(document.id);
  assert.equal((await call(request)).status, 503);
  sql.prepare("DELETE FROM team_document_chunks WHERE document_id = ?").run(document.id);
  assert.equal((await call(request)).status, 503);
  for (const mode of [undefined, "invalid", "r2"]) {
    env.DOCUMENT_STORAGE = mode;
    delete env.DOCUMENTS;
    assert.equal((await call(request)).status, 503);
  }
});

test("all D1 upload statements roll back on chunk failure or lost authorization", async () => {
  const { env, sql, call } = context("d1");
  sql.exec(`CREATE TRIGGER fixture_fail BEFORE INSERT ON team_document_chunks WHEN NEW.ordinal = 1
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
  await assert.rejects(call(await upload(generatedRatePdf(D1_DOCUMENT_CHUNK_BYTES))), /fixture failure/);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM team_documents").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM team_document_chunks").get().n, 0);

  const batch = env.DB.batch;
  env.DB.batch = (statements) => {
    sql.prepare("UPDATE auth_memberships SET revoked_at = 1 WHERE team_id = ?").run(team);
    return batch(statements);
  };
  assert.equal((await call(await upload(generatedRatePdf()))).status, 403);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM team_documents").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM team_document_chunks").get().n, 0);
});

function seedMetadata(sql, teamId, count, size, offset = 0) {
  const insert = sql.prepare(`INSERT INTO team_documents (id, team_id, name, mime, size, sha256, created_at, storage)
    VALUES (?, ?, 'quota fixture', 'text/plain', ?, ?, 1, 'd1')`);
  for (let i = 0; i < count; i += 1) insert.run(`${teamId}-${offset + i}`, teamId, size, "0".repeat(64));
}

test("parallel requests cannot exceed D1 team bytes or global bytes across teams", async () => {
  const contextTeam = context("d1");
  seedMetadata(contextTeam.sql, team, 3, MAX_D1_DOCUMENT_BYTES);
  seedMetadata(contextTeam.sql, team, 1, MAX_D1_DOCUMENT_BYTES - 150, 3);
  const bytes = new TextEncoder().encode("x".repeat(100));
  const teamRequests = await Promise.all([upload(bytes, "text/plain"), upload(bytes, "text/plain")]);
  const teamResponses = await Promise.all(teamRequests.map((request) => contextTeam.call(request)));
  assert.deepEqual(teamResponses.map((response) => response.status).sort(), [201, 422]);

  const global = context("d1");
  for (let i = 0; i < 4; i += 1) {
    const seededTeam = `existing-${i}`;
    global.sql.prepare("INSERT INTO auth_teams VALUES (?, 'Fixture team', 1)").run(seededTeam);
    seedMetadata(global.sql, seededTeam, 4, MAX_D1_DOCUMENT_BYTES);
  }
  seedMetadata(global.sql, team, 2, MAX_D1_DOCUMENT_BYTES);
  seedMetadata(global.sql, other, 1, MAX_D1_DOCUMENT_BYTES);
  seedMetadata(global.sql, other, 1, MAX_D1_DOCUMENT_BYTES - 150, 1);
  const first = await upload(bytes, "text/plain"), second = await upload(bytes, "text/plain", {}, other);
  const results = await Promise.all([global.call(first), global.call(second, other)]);
  assert.deepEqual(results.map((response) => response.status).sort(), [201, 422]);
  assert.equal((await results.find((response) => response.status === 422).json()).error.code, "document_global_quota_reached");
});

test("single deployment permits only the reserved namespace, with strict origin and file/count caps", async () => {
  const { env, sql, call } = context("d1");
  const bytes = generatedPng();
  const privateOriginal = await (await call(await upload(bytes, "image/png"))).json();
  env.WORKSPACE_MODE = "single";
  assert.equal((await call(new Request(origin + privateOriginal.url), team)).status, 404);
  assert.equal((await call(new Request(`${endpoint}/${privateOriginal.document.id}`), shared)).status, 404);
  assert.equal((await call(await upload(bytes, "image/png"), shared)).status, 404);
  assert.equal((await call(await upload(bytes, "image/png", { Origin: "https://other.example" }, null), shared)).status, 403);
  assert.equal((await call(await upload(bytes, "image/png", { "Content-Length": String(MAX_D1_DOCUMENT_BYTES + 1) }, null), shared)).status, 413);
  const created = await call(await upload(bytes, "image/png", {}, null), shared, { member: undefined });
  assert.equal(created.status, 201);
  const saved = await created.json();
  assert.equal(saved.url, documentUrl(saved.document.id));
  const preview = await call(new Request(origin + documentUrl(saved.document.id, { preview: true })), shared, { member: undefined });
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), bytes);
  seedMetadata(sql, shared, 29, 1);
  assert.equal((await call(await upload(bytes, "image/png", {}, null), shared)).status, 422);
  delete env.WORKSPACE_MODE;
  assert.equal((await call(new Request(origin + saved.url), shared)).status, 401);
});
