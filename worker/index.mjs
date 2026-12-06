import { applyAction, createDemoWorkspace, WorkflowError } from "../src/engine/index.mjs";

const DEMO_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const REQUEST_LIMIT = 48 * 1024;
const STATE_LIMIT = 768 * 1024;
const tokenPattern = /^[a-f0-9]{64}$/;
const secureCookie = "__Host-proofdesk";
const localCookie = "proofdesk_dev";
const encoder = new TextEncoder();

const paths = new Map([
  ["/api/workspace", "GET"],
  ["/api/workspace/actions", "POST"],
  ["/api/workspace/share", "POST"],
  ["/api/workspace/join", "POST"],
]);

function json(payload, status = 200, headers = {}) {
  return Response.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function makeToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

async function hash(token) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

function cookieName(url) {
  return url.protocol === "https:" ? secureCookie : localCookie;
}

function sessionToken(request, url) {
  const prefix = cookieName(url) + "=";
  const value = request.headers.get("Cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return tokenPattern.test(value ?? "") ? value : null;
}

function setCookie(url, token, expiresAt) {
  const maxAge = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  return cookieName(url) + "=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + maxAge
    + (url.protocol === "https:" ? "; Secure" : "");
}

function snapshot(row) {
  return { revision: row.revision, workspace: JSON.parse(row.state_json) };
}

async function getWorkspace(db, token) {
  if (!token) return null;
  return db.prepare(
    "SELECT w.id, w.revision, w.state_json, w.expires_at FROM demo_workspaces w "
      + "JOIN demo_sessions s ON s.workspace_id = w.id WHERE s.token_hash = ? AND w.expires_at > ?",
  ).bind(await hash(token), Date.now()).first();
}

async function createWorkspace(db, url) {
  const id = crypto.randomUUID();
  const token = makeToken();
  const expiresAt = Date.now() + DEMO_LIFETIME;
  const workspace = createDemoWorkspace();
  await db.batch([
    db.prepare("INSERT INTO demo_workspaces (id, revision, state_json, expires_at) VALUES (?, ?, ?, ?)")
      .bind(id, workspace.revision, JSON.stringify(workspace), expiresAt),
    db.prepare("INSERT INTO demo_sessions (token_hash, workspace_id) VALUES (?, ?)")
      .bind(await hash(token), id),
  ]);
  return json({ revision: workspace.revision, workspace }, 200, { "Set-Cookie": setCookie(url, token, expiresAt) });
}

function invalidRequest(message) {
  return new ApiError(400, "invalid_request", message);
}

function sessionRequired() {
  return new ApiError(401, "session_required", "Open the demo workspace before making changes.");
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readJson(request) {
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" || !request.body) {
    throw invalidRequest("Send a JSON object with Content-Type: application/json.");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > REQUEST_LIMIT) {
        await reader.cancel();
        throw new ApiError(413, "request_too_large", "The request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(text + decoder.decode());
    if (object(payload)) return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw invalidRequest("Send a valid JSON object.");
}

function conflict(row) {
  return json({
    error: { code: "revision_conflict", message: "The workspace changed. Review the latest version and retry." },
    ...snapshot(row),
  }, 409);
}

async function applyWorkspaceAction(request, db, token, row) {
  const { revision, action } = await readJson(request);
  if (!Number.isSafeInteger(revision) || revision < 0 || !object(action) || typeof action.type !== "string") {
    throw invalidRequest("Send the workspace revision and one action.");
  }
  if (revision !== row.revision) return conflict(row);

  const { workspace } = snapshot(row);
  const next = applyAction(workspace, action);
  if (next.revision !== revision + 1) throw new Error("Invalid engine revision");
  const state = JSON.stringify(next);
  if (encoder.encode(state).byteLength > STATE_LIMIT) {
    throw new ApiError(422, "workspace_full", "This demo workspace has reached its storage limit.");
  }
  const result = await db.prepare(
    "UPDATE demo_workspaces SET revision = ?, state_json = ? WHERE id = ? AND revision = ? AND expires_at > ?",
  ).bind(next.revision, state, row.id, revision, Date.now()).run();
  if (result.meta.changes === 1) return json({ revision: next.revision, workspace: next });

  const current = await getWorkspace(db, token);
  if (!current) throw sessionRequired();
  return conflict(current);
}

async function shareWorkspace(db, row) {
  const token = makeToken();
  const result = await db.prepare("UPDATE demo_workspaces SET share_token_hash = ? WHERE id = ? AND expires_at > ?")
    .bind(await hash(token), row.id, Date.now()).run();
  if (result.meta.changes !== 1) throw sessionRequired();
  return json({ token });
}

async function joinWorkspace(request, url, db) {
  const { token } = await readJson(request);
  const invalid = () => new ApiError(404, "invalid_share", "This demo link has expired or was replaced.");
  if (typeof token !== "string" || !tokenPattern.test(token)) throw invalid();

  const session = makeToken();
  const result = await db.prepare(
    "INSERT INTO demo_sessions (token_hash, workspace_id) "
      + "SELECT ?, id FROM demo_workspaces WHERE share_token_hash = ? AND expires_at > ?",
  ).bind(await hash(session), await hash(token), Date.now()).run();
  if (result.meta.changes !== 1) throw invalid();
  const row = await getWorkspace(db, session);
  if (!row) throw invalid();
  return json(snapshot(row), 200, { "Set-Cookie": setCookie(url, session, row.expires_at) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }

    const method = paths.get(url.pathname);
    if (!method) return json({ error: { code: "not_found", message: "API route not found." } }, 404);
    if (request.method !== method) {
      return json({ error: { code: "method_not_allowed", message: "Method not allowed." } }, 405, { Allow: method });
    }

    try {
      const origin = request.headers.get("Origin");
      if (method === "POST" && origin !== null && origin !== url.origin) {
        throw new ApiError(403, "origin_not_allowed", "Use the demo workspace from the same site.");
      }
      const db = env.DB.withSession("first-primary");
      if (url.pathname === "/api/workspace/join") return await joinWorkspace(request, url, db);

      const token = sessionToken(request, url);
      const row = await getWorkspace(db, token);
      if (url.pathname === "/api/workspace") return row ? json(snapshot(row)) : await createWorkspace(db, url);
      if (!row) throw sessionRequired();
      if (url.pathname === "/api/workspace/share") return await shareWorkspace(db, row);
      return await applyWorkspaceAction(request, db, token, row);
    } catch (error) {
      if (error instanceof ApiError) {
        return json({ error: { code: error.code, message: error.message } }, error.status);
      }
      if (error instanceof WorkflowError) {
        return json({ error: { code: error.code, message: error.message } }, 422);
      }
      console.error("Proofdesk API failed.");
      return json({ error: { code: "internal_error", message: "Could not load or save the demo workspace." } }, 500);
    }
  },
};
