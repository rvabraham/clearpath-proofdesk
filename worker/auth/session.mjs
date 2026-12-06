const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;
export const tokenPattern = /^[\da-f]{64}$/;
export const roles = ["submitter", "reviewer", "admin"];
const encoder = new TextEncoder();

export class AuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function authJson(payload, status = 200, headers = {}) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}

export function invalid(message) {
  return new AuthError(400, "invalid_request", message);
}

export function requireId(id, label) {
  if (typeof id !== "string" || !UUID.test(id)) throw invalid(`Invalid ${label}.`);
  return id;
}

export function nameInput(value, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalid(`${label} must be 1 to 80 characters.`);
  }
  return value.trim();
}

export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function readBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !request.body) {
    throw invalid("Send a JSON object with Content-Type: application/json.");
  }
  const reader = request.body.getReader();
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32 * 1024) {
        await reader.cancel();
        throw new AuthError(413, "request_too_large", "The request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    if (object(body)) return body;
  } catch (error) {
    if (error instanceof AuthError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw invalid("Send a valid JSON object.");
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function makeToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashToken(token) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

export function authConfig(url, env) {
  if (!env.AUTH_ORIGIN && !env.AUTH_RP_ID && url.protocol === "http:" && url.hostname === "localhost") {
    return { origin: url.origin, rpID: "localhost" };
  }
  const origin = env.AUTH_ORIGIN || "https://proofdesk.wysdm.ai";
  const rpID = env.AUTH_RP_ID || "proofdesk.wysdm.ai";
  if (Boolean(env.AUTH_ORIGIN) !== Boolean(env.AUTH_RP_ID) || !origin.startsWith("https://")
    || origin !== url.origin || rpID !== url.hostname) {
    throw new AuthError(403, "origin_not_allowed", "Use the configured Proofdesk site.");
  }
  return { origin, rpID };
}

function cookieName(url) {
  return url.protocol === "https:" ? "__Host-proofdesk-account" : "proofdesk_account_dev";
}

export function requestToken(request) {
  const prefix = cookieName(new URL(request.url)) + "=";
  const candidates = request.headers.get("Cookie")?.split(";").map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  const token = candidates?.length === 1 ? candidates[0].slice(prefix.length) : null;
  return tokenPattern.test(token ?? "") ? token : null;
}

export function sessionCookie(request, token = "", expiresAt = 0) {
  const url = new URL(request.url);
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`
    + (url.protocol === "https:" ? "; Secure" : "");
}

export async function getSession(request, db) {
  const token = requestToken(request);
  if (!token) return null;
  return db.prepare(
    `SELECT a.id AS userId, a.display_name AS displayName, s.token_hash AS tokenHash,
            s.created_at AS signedInAt, s.expires_at AS expiresAt
     FROM auth_sessions s JOIN auth_accounts a ON a.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(await hashToken(token), Date.now()).first();
}

export function sessionRequired() {
  return new AuthError(401, "account_required", "Sign in to use a team workspace.");
}

export async function requireSession(request, db) {
  const session = await getSession(request, db);
  if (!session) throw sessionRequired();
  return session;
}

export async function sessionPayload(db, session) {
  if (!session) return { account: null, teams: [] };
  const { results: teams } = await db.prepare(
    `SELECT t.id, t.name, m.role
     FROM auth_memberships m JOIN auth_teams t ON t.id = m.team_id
     WHERE m.user_id = ? AND m.revoked_at IS NULL ORDER BY t.name, t.id`,
  ).bind(session.userId).all();
  return { account: { id: session.userId, displayName: session.displayName }, teams };
}

export async function newSession(db, userId) {
  const token = makeToken();
  const tokenHash = await hashToken(token);
  const now = Date.now();
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
  const insert = db.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).bind(tokenHash, userId, now, expiresAt);
  return { token, expiresAt, insert };
}

export async function requireTeamMember(request, db, teamId) {
  requireId(teamId, "team ID");
  const token = requestToken(request);
  if (!token) throw sessionRequired();
  const identity = await db.prepare(
    `SELECT a.id AS userId, a.display_name AS displayName, s.token_hash AS tokenHash, m.role
     FROM auth_sessions s JOIN auth_accounts a ON a.id = s.user_id
     LEFT JOIN auth_memberships m ON m.user_id = s.user_id AND m.team_id = ? AND m.revoked_at IS NULL
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(teamId, await hashToken(token), Date.now()).first();
  if (!identity) throw sessionRequired();
  if (!identity.role) throw new AuthError(403, "team_access_denied", "You do not have access to this team.");
  return { teamId, ...identity };
}

export const teamMembershipPredicate = `EXISTS (
  SELECT 1 FROM auth_memberships am
  JOIN auth_sessions au ON au.user_id = am.user_id
  WHERE am.team_id = ? AND am.user_id = ? AND au.token_hash = ? AND au.expires_at > ?
    AND am.revoked_at IS NULL AND am.role IN (?, ?, ?)
)`;

export function teamMembershipParams(member, allowedRoles) {
  if (!Array.isArray(allowedRoles) || allowedRoles.length > 3 || !allowedRoles.every((role) => roles.includes(role))) {
    throw new TypeError("Invalid team role guard");
  }
  return [member.teamId, member.userId, member.tokenHash, Date.now(),
    allowedRoles[0] ?? null, allowedRoles[1] ?? null, allowedRoles[2] ?? null];
}
