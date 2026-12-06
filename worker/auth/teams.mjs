import {
  AuthError, authJson, hashToken, invalid, makeToken, nameInput, requireId, requireTeamMember,
  roles, sessionRequired, teamMembershipParams, teamMembershipPredicate, tokenPattern,
} from "./session.mjs";

const INVITE_LIFETIME = 48 * 60 * 60 * 1000;
const activeSession = "EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?)";

function adminRequired() {
  return new AuthError(403, "admin_required", "Only a team admin can manage access.");
}

function unavailableInvite() {
  return new AuthError(404, "invite_unavailable", "This invite is invalid, expired, revoked or already used.");
}

async function requireAdmin(request, db, teamId) {
  const member = await requireTeamMember(request, db, teamId);
  if (member.role !== "admin") throw adminRequired();
  return member;
}

function adminParams(member) {
  return teamMembershipParams(member, ["admin"]);
}

export async function createTeam(db, session, body) {
  const id = crypto.randomUUID();
  const name = nameInput(body.name, "Team name");
  const now = Date.now();
  const [result] = await db.batch([
    db.prepare(`INSERT INTO auth_teams (id, name, created_at) SELECT ?, ?, ? WHERE ${activeSession}`)
      .bind(id, name, now, session.tokenHash, session.userId, now),
    db.prepare("INSERT INTO auth_memberships (team_id, user_id, role) SELECT id, ?, 'admin' FROM auth_teams WHERE id = ?")
      .bind(session.userId, id),
  ]);
  if (result.meta.changes !== 1) throw sessionRequired();
  return authJson({ team: { id, name, role: "admin" } });
}

export async function manageTeam(request, db, route, body) {
  const { teamId, memberId, inviteId, apply } = route;
  const admin = await requireAdmin(request, db, teamId);
  if (apply === "members") {
    const [{ results: members }, { results: invites }] = await db.batch([
      db.prepare(`SELECT a.id AS userId, a.display_name AS displayName, m.role
        FROM auth_memberships m JOIN auth_accounts a ON a.id = m.user_id WHERE m.team_id = ? AND m.revoked_at IS NULL
        ORDER BY a.display_name, a.id`).bind(teamId),
      db.prepare(`SELECT id, role, expires_at AS expiresAt FROM auth_invites
        WHERE team_id = ? AND expires_at > ? AND revoked_at IS NULL AND redeemed_by IS NULL
        ORDER BY expires_at, id`).bind(teamId, Date.now()),
    ]);
    return authJson({ members, invites });
  }
  if (apply === "invite") {
    if (!roles.includes(body.role)) throw invalid("Choose submitter, reviewer or admin.");
    const id = crypto.randomUUID();
    const token = makeToken();
    const tokenHash = await hashToken(token);
    const now = Date.now();
    const expiresAt = now + INVITE_LIFETIME;
    const result = await db.prepare(
      `INSERT INTO auth_invites (id, token_hash, team_id, role, invited_by, created_at, expires_at)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${teamMembershipPredicate}`,
    ).bind(id, tokenHash, teamId, body.role, admin.userId, now, expiresAt, ...adminParams(admin)).run();
    if (result.meta.changes !== 1) throw adminRequired();
    return authJson({ id, token, expiresAt });
  }
  if (apply === "revokeInvite") {
    const now = Date.now();
    const result = await db.prepare(
      `UPDATE auth_invites SET revoked_at = ? WHERE id = ? AND team_id = ? AND expires_at > ?
       AND redeemed_by IS NULL AND revoked_at IS NULL AND ${teamMembershipPredicate}`,
    ).bind(now, requireId(inviteId, "invite ID"), teamId, now, ...adminParams(admin)).run();
    if (result.meta.changes !== 1) {
      await requireAdmin(request, db, teamId);
      throw unavailableInvite();
    }
    return authJson({ ok: true });
  }

  const revoked = await db.prepare(
    `UPDATE auth_memberships SET revoked_at = ? WHERE team_id = ? AND user_id = ? AND revoked_at IS NULL
      AND ${teamMembershipPredicate}
      AND (role <> 'admin' OR EXISTS (
        SELECT 1 FROM auth_memberships other WHERE other.team_id = ? AND other.role = 'admin'
          AND other.user_id <> ? AND other.revoked_at IS NULL
      )) RETURNING user_id`,
  ).bind(Date.now(), teamId, requireId(memberId, "account ID"), ...adminParams(admin), teamId, memberId).first();
  if (!revoked) {
    await requireAdmin(request, db, teamId);
    const row = await db.prepare("SELECT role FROM auth_memberships WHERE team_id = ? AND user_id = ? AND revoked_at IS NULL")
      .bind(teamId, memberId).first();
    if (!row) throw new AuthError(404, "member_not_found", "This account is not on the team.");
    throw new AuthError(409, "last_admin", "A team needs at least one admin.");
  }
  return authJson({ ok: true });
}

export async function acceptInvite(db, session, body) {
  if (typeof body.token !== "string" || !tokenPattern.test(body.token)) throw unavailableInvite();
  const redemptionId = crypto.randomUUID();
  const tokenHash = await hashToken(body.token);
  const now = Date.now();
  const [result] = await db.batch([
    db.prepare(`UPDATE auth_invites SET redeemed_by = ?, redemption_id = ?
      WHERE token_hash = ? AND expires_at > ? AND redeemed_by IS NULL AND revoked_at IS NULL
      AND ${activeSession}
      AND NOT EXISTS (SELECT 1 FROM auth_memberships WHERE team_id = auth_invites.team_id AND user_id = ?
        AND (revoked_at IS NULL OR revoked_at >= auth_invites.created_at))`)
      .bind(session.userId, redemptionId, tokenHash, now, session.tokenHash, session.userId, now, session.userId),
    db.prepare(`INSERT INTO auth_memberships (team_id, user_id, role)
      SELECT team_id, redeemed_by, role FROM auth_invites WHERE token_hash = ? AND redemption_id = ?
      ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role, revoked_at = NULL`)
      .bind(tokenHash, redemptionId),
  ]);
  if (result.meta.changes !== 1) {
    const existing = await db.prepare(`SELECT t.id, t.name, m.role
      FROM auth_invites i JOIN auth_teams t ON t.id = i.team_id
      JOIN auth_memberships m ON m.team_id = t.id AND m.user_id = ? AND m.revoked_at IS NULL
      WHERE i.token_hash = ? AND i.expires_at > ? AND i.revoked_at IS NULL AND i.redeemed_by IS NULL
      AND ${activeSession}`).bind(session.userId, tokenHash, Date.now(), session.tokenHash, session.userId, Date.now()).first();
    if (existing) return authJson({ team: existing });
    throw unavailableInvite();
  }
  const team = await db.prepare(
    `SELECT t.id, t.name, i.role FROM auth_invites i JOIN auth_teams t ON t.id = i.team_id
     WHERE i.token_hash = ? AND i.redemption_id = ?`,
  ).bind(tokenHash, redemptionId).first();
  return authJson({ team });
}
