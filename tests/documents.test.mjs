import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDocumentMetadata, handleDocumentRequest } from "../worker/documents/index.mjs";
import { documentChecksum, MAX_DOCUMENT_BYTES } from "../src/documents/formats.mjs";
import { extractDocument } from "../src/documents/extract.mjs";
import { generatedPng, generatedRatePdf } from "../test/document-fixtures.mjs";

const team = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const member = { teamId: team, userId: "member", tokenHash: "hash", role: "submitter" };
const origin = "https://proofdesk.example";
const endpoint = `${origin}/api/workspace/documents`;

function context() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/0003_auth.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../migrations/0004_workspace_documents.sql", import.meta.url), "utf8"));
  const insertTeam = sql.prepare("INSERT INTO auth_teams VALUES (?, ?, 1)");
  insertTeam.run(team, "First");
  insertTeam.run(other, "Other");
  sql.prepare("INSERT INTO auth_accounts VALUES (?, 'Reviewer role fixture', 1)").run(member.userId);
  sql.prepare("INSERT INTO auth_memberships (team_id, user_id, role) VALUES (?, ?, ?)").run(team, member.userId, member.role);
  sql.prepare("INSERT INTO auth_sessions VALUES (?, ?, 1, ?)").run(member.tokenHash, member.userId, Date.now() + 2 ** 20);
  const db = { prepare: (query) => ({
    bind: (...args) => ({
      first: async () => sql.prepare(query).get(...args) ?? null,
      run: async () => ({ meta: { changes: sql.prepare(query).run(...args).changes } }),
    }),
  }) };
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
  const env = { DB: db, DOCUMENTS: bucket };
  return {
    sql, env, originals, bucket,
    call: (request, id = team, options = {}) => handleDocumentRequest(request, env, id, { canUpload: true, member, ...options }),
  };
}

async function upload(bytes, mime = "application/pdf", headers = {}) {
  return new Request(`${endpoint}?teamId=${team}`, {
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
  const insert = sql.prepare("INSERT INTO team_documents VALUES (?, ?, 'first', 'text/plain', 1, ?, 1)");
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
