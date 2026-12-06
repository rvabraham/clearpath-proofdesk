import { loginOptions, registrationOptions, verifyLogin, verifyRegistration } from "./passkeys.mjs";
import {
  AuthError, authConfig, authJson, getSession, hashToken, readBody, requestToken, requireSession, sessionCookie, sessionPayload,
} from "./session.mjs";
import { acceptInvite, createTeam, manageTeam } from "./teams.mjs";

export { AuthError, requireTeamMember, teamMembershipParams, teamMembershipPredicate } from "./session.mjs";

const simpleRoutes = new Map([
  ["/session", "GET"],
  ["/register/options", "POST"],
  ["/register/verify", "POST"],
  ["/login/options", "POST"],
  ["/login/verify", "POST"],
  ["/logout", "POST"],
  ["/teams", "POST"],
  ["/invites/accept", "POST"],
]);

function teamRoute(path) {
  const parts = path.split("/");
  if (parts[1] !== "teams" || !parts[2]) return null;
  const [, , teamId, resource, resourceId, action] = parts;
  if (parts.length === 4) {
    if (resource === "members") return { teamId, apply: "members", method: "GET" };
    if (resource === "invites") return { teamId, apply: "invite", method: "POST" };
  }
  if (parts.length === 6 && resourceId && action === "revoke") {
    if (resource === "members") return { teamId, memberId: resourceId, apply: "revokeMember", method: "POST" };
    if (resource === "invites") return { teamId, inviteId: resourceId, apply: "revokeInvite", method: "POST" };
  }
  return null;
}

export async function handleAuth(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/auth".length);
  const team = teamRoute(path);
  const method = team?.method ?? simpleRoutes.get(path);
  if (!method) return authJson({ error: { code: "not_found", message: "API route not found." } }, 404);
  if (method !== request.method) {
    return authJson({ error: { code: "method_not_allowed", message: "Method not allowed." } }, 405, { Allow: method });
  }
  try {
    const config = authConfig(url, env);
    if (method === "POST" && request.headers.get("Origin") !== config.origin) {
      throw new AuthError(403, "origin_not_allowed", "Use the account from the same site.");
    }
    const body = method === "POST" ? await readBody(request) : null;
    const db = env.DB.withSession("first-primary");
    if (team) return await manageTeam(request, db, team, body);
    switch (path) {
      case "/session": return authJson(await sessionPayload(db, await getSession(request, db)));
      case "/register/options": return await registrationOptions(request, db, config, body);
      case "/register/verify": return await verifyRegistration(request, db, config, body);
      case "/login/options": return await loginOptions(db, config);
      case "/login/verify": return await verifyLogin(request, db, config, body);
      case "/logout": {
        const token = requestToken(request);
        if (token) await db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
        return authJson({ account: null, teams: [] }, 200, { "Set-Cookie": sessionCookie(request) });
      }
      case "/teams": return await createTeam(db, await requireSession(request, db), body);
      case "/invites/accept": return await acceptInvite(db, await requireSession(request, db), body);
    }
  } catch (error) {
    if (error instanceof AuthError) return authJson({ error: { code: error.code, message: error.message } }, error.status);
    console.error("Proofdesk authentication request failed.");
    return authJson({ error: { code: "internal_error", message: "Could not complete the account request." } }, 500);
  }
}
