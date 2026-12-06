import { createDemoWorkspace, WorkflowError } from "../src/engine/index.mjs";
import { ApiError, invalidRequest, json, readJson } from "./http.mjs";
import { handleTeamWorkspace } from "./team-workspace.mjs";
import { handleSingleWorkspace, SINGLE_WORKSPACE_ID } from "./single-workspace.mjs";
import { handleAuth } from "./auth/index.mjs";
import { AuthError, requireTeamMember, teamMembershipPredicate, teamMembershipParams } from "./auth/session.mjs";
import { documentRoute, handleDocumentRequest, getDocumentMetadata } from "./documents/index.mjs";

const tokenPattern = /^[a-f0-9]{64}$/;
const teamPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const encoder = new TextEncoder();
const methods = new Map([
  ["/api/workspace", "GET"],
  ["/api/workspace/actions", "POST"],
  ["/api/workspace/share", "POST"],
  ["/api/workspace/join", "POST"],
]);

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hash(token) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

function cookieName(url) {
  return url.protocol === "https:" ? "__Host-proofdesk" : "proofdesk_dev";
}

function sampleSession(request, url) {
  const prefix = cookieName(url) + "=";
  const token = request.headers.get("Cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return tokenPattern.test(token ?? "") ? token : null;
}

async function getSample(db, token) {
  if (!token) return null;
  return db.prepare(
    "SELECT w.revision, w.state_json, w.expires_at FROM demo_workspaces w "
      + "JOIN demo_sessions s ON s.workspace_id = w.id WHERE s.token_hash = ? AND w.expires_at > ?",
  ).bind(await hash(token), Date.now()).first();
}

function sampleSnapshot(row) {
  return row
    ? { revision: row.revision, workspace: { ...JSON.parse(row.state_json), mode: "sample" } }
    : { revision: 0, workspace: { ...createDemoWorkspace(), mode: "sample" } };
}

async function joinSample(request, url, db) {
  const { token } = await readJson(request);
  const invalid = () => new ApiError(404, "invalid_share", "This example link has expired or was replaced.");
  if (typeof token !== "string" || !tokenPattern.test(token)) throw invalid();
  const session = hex(crypto.getRandomValues(new Uint8Array(32)));
  const result = await db.prepare(
    "INSERT INTO demo_sessions (token_hash, workspace_id) "
      + "SELECT ?, id FROM demo_workspaces WHERE share_token_hash = ? AND expires_at > ?",
  ).bind(await hash(session), await hash(token), Date.now()).run();
  if (result.meta.changes !== 1) throw invalid();
  const row = await getSample(db, session);
  if (!row) throw invalid();
  const maxAge = Math.max(0, Math.ceil((row.expires_at - Date.now()) / 1000));
  const cookie = cookieName(url) + "=" + session + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + maxAge
    + (url.protocol === "https:" ? "; Secure" : "");
  return json(sampleSnapshot(row), 200, { "Set-Cookie": cookie });
}

function selection(url) {
  const ids = url.searchParams.getAll("teamId");
  const modes = url.searchParams.getAll("mode");
  if (ids.length > 1 || modes.length > 1 || (ids.length && modes.length)) {
    throw invalidRequest("Select one team, or the public example.");
  }
  if (ids.length && (!teamPattern.test(ids[0]) || ids[0] === SINGLE_WORKSPACE_ID)) {
    throw invalidRequest("Provide a valid team ID.");
  }
  if (modes.length && modes[0] !== "sample") throw invalidRequest("Public workspace mode must be sample.");
  return ids[0];
}

async function singleWorkspaceRequest(request, env, url, documents) {
  switch (url.pathname) {
    case "/api/workspace/share":
    case "/api/workspace/join":
      throw new ApiError(404, "not_found", "This deployment does not use workspace links.");
  }
  const previews = url.searchParams.getAll("preview");
  const modes = url.searchParams.getAll("mode");
  const sample = request.method === "GET" && url.pathname === "/api/workspace"
    && modes.length === 1 && modes[0] === "sample" && url.searchParams.size === 1;
  const preview = documents && request.method === "GET" && previews.length === 1
    && previews[0] === "1" && url.searchParams.size === 1;
  if (sample) return json({ deploymentMode: "single", ...sampleSnapshot(null) });
  if (url.searchParams.size && !preview) throw invalidRequest("This deployment uses one fixed shared workspace.");

  const db = env.DB.withSession("first-primary");
  if (documents) return await handleDocumentRequest(request, env, SINGLE_WORKSPACE_ID, { db, canUpload: true });
  return await handleSingleWorkspace(request, db,
    (id) => getDocumentMetadata({ DB: db, WORKSPACE_MODE: "single" }, SINGLE_WORKSPACE_ID, id));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }
    const auth = url.pathname.startsWith("/api/auth/");
    const documents = documentRoute(url.pathname);
    if (!auth && !documents) {
      const method = methods.get(url.pathname);
      if (!method) return json({ error: { code: "not_found", message: "API route not found." } }, 404);
      if (request.method !== method) {
        return json({ error: { code: "method_not_allowed", message: "Method not allowed." } }, 405, { Allow: method });
      }
    }
    try {
      const deploymentMode = env.WORKSPACE_MODE ?? "team";
      if (deploymentMode !== "single" && deploymentMode !== "team") {
        throw new ApiError(503, "workspace_mode_invalid", "Workspace deployment mode is not configured.");
      }
      if (deploymentMode === "single" && auth) throw new ApiError(404, "not_found", "This deployment does not use accounts.");
      const origin = request.headers.get("Origin");
      if (request.method !== "GET" && request.method !== "HEAD" && origin !== url.origin) {
        throw new ApiError(403, "origin_not_allowed", "Use the workspace from the same site.");
      }
      if (deploymentMode === "single") return await singleWorkspaceRequest(request, env, url, documents);
      if (auth) return await handleAuth(request, env);

      const teamId = selection(url);
      const db = env.DB.withSession("first-primary");
      if (documents) {
        if (!teamId) throw invalidRequest("Select a team to access originals.");
        const member = await requireTeamMember(request, db, teamId);
        return await handleDocumentRequest(request, env, teamId, {
          db,
          member,
          canUpload: member.role === "admin" || member.role === "submitter",
        });
      }
      if (url.pathname === "/api/workspace/join" || url.pathname === "/api/workspace/share") {
        if (teamId) throw invalidRequest("Team workspaces do not use anonymous share links.");
        if (url.pathname.endsWith("/join")) return await joinSample(request, url, db);
        throw new ApiError(403, "sample_read_only", "The public example is read-only.");
      }
      if (teamId) {
        const member = await requireTeamMember(request, db, teamId);
        return await handleTeamWorkspace(request, db, member, {
          requireTeamMember, membershipPredicate: teamMembershipPredicate,
          membershipParams: teamMembershipParams, getDocumentMetadata,
        });
      }
      if (request.method === "GET") return json(sampleSnapshot(await getSample(db, sampleSession(request, url))));
      throw new ApiError(403, "sample_read_only", "Sign in to submit or review team campaigns.");
    } catch (error) {
      if (error instanceof ApiError || error instanceof AuthError) {
        return json({ error: { code: error.code, message: error.message } }, error.status);
      }
      if (error instanceof WorkflowError) {
        return json({ error: { code: error.code, message: error.message } }, 422);
      }
      console.error("Proofdesk API failed.");
      return json({ error: { code: "internal_error", message: "Could not load or save the workspace." } }, 500);
    }
  },
};
