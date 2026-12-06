import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import {
  AuthError, authJson, getSession, hashToken, invalid, nameInput, newSession, object, requestToken, requireId,
  sessionCookie, sessionPayload, sessionRequired,
} from "./session.mjs";

const CHALLENGE_LIFETIME = 5 * 60 * 1000;
const RECENT_SIGN_IN = 10 * 60 * 1000;
const encoder = new TextEncoder();
const transports = ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"];

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function invalidPasskey() {
  return new AuthError(401, "passkey_not_verified", "Couldn't verify that passkey. Try again.");
}

async function storeChallenge(db, purpose, options, { userId = null, displayName = null, tokenHash = null } = {}) {
  const challengeId = crypto.randomUUID();
  const now = Date.now();
  await db.batch([
    db.prepare(`DELETE FROM auth_challenges WHERE id IN (
      SELECT id FROM auth_challenges WHERE expires_at <= ? LIMIT 64
    )`).bind(now),
    db.prepare(`DELETE FROM auth_sessions WHERE token_hash IN (
      SELECT token_hash FROM auth_sessions WHERE expires_at <= ? LIMIT 64
    )`).bind(now),
    db.prepare(`INSERT INTO auth_challenges (id, purpose, challenge, user_id, display_name, session_hash, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(challengeId, purpose, options.challenge, userId, displayName, tokenHash, now + CHALLENGE_LIFETIME),
  ]);
  return authJson({ challengeId, options });
}

async function takeChallenge(db, body, purposes) {
  const id = requireId(body.challengeId, "passkey request ID");
  if (!object(body.response)) throw invalid("Send the passkey response.");
  const row = await db.prepare(`DELETE FROM auth_challenges
    WHERE id = ? AND expires_at > ? AND purpose IN (?, ?) RETURNING *`)
    .bind(id, Date.now(), purposes[0], purposes[1] ?? null).first();
  if (!row) throw new AuthError(400, "passkey_request_expired", "Start the passkey step again.");
  return row;
}

function recentSignIn(session) {
  if (session.signedInAt <= Date.now() - RECENT_SIGN_IN) {
    throw new AuthError(403, "recent_sign_in_required", "Sign in again to add a backup passkey.");
  }
}

export async function registrationOptions(request, db, config, body) {
  const session = await getSession(request, db);
  let identity;
  let excludeCredentials;
  if (session) {
    recentSignIn(session);
    if (body.displayName !== undefined) throw invalid("Sign out before creating another account.");
    identity = session;
    const { results } = await db.prepare("SELECT id FROM auth_credentials WHERE user_id = ? LIMIT 11").bind(session.userId).all();
    if (results.length >= 10) throw new AuthError(409, "passkey_limit", "This account already has ten passkeys.");
    excludeCredentials = results;
  } else {
    identity = { userId: crypto.randomUUID(), displayName: nameInput(body.displayName, "Display name") };
  }
  const options = await generateRegistrationOptions({
    rpName: "Proofdesk",
    rpID: config.rpID,
    userName: identity.userId,
    userDisplayName: identity.displayName,
    userID: encoder.encode(identity.userId),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials,
    timeout: CHALLENGE_LIFETIME,
  });
  return storeChallenge(db, session ? "backup" : "register", options, identity);
}

export async function verifyRegistration(request, db, config, body) {
  const challenge = await takeChallenge(db, body, ["register", "backup"]);
  const current = await getSession(request, db);
  const backup = challenge.purpose === "backup";
  if (backup) {
    if (!current || current.userId !== challenge.user_id || current.tokenHash !== challenge.session_hash) throw sessionRequired();
    recentSignIn(current);
  } else if (current) {
    throw invalid("Sign out before creating another account.");
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserVerification: true,
    });
  } catch {
    throw invalidPasskey();
  }
  if (!verification.verified) throw invalidPasskey();
  const { credential, fmt } = verification.registrationInfo;
  if (fmt !== "none") throw invalidPasskey();
  const details = [
    credential.id, challenge.user_id, btoa(String.fromCharCode(...credential.publicKey)), credential.counter,
    JSON.stringify(Array.isArray(credential.transports) ? transports.filter((type) => credential.transports.includes(type)) : []),
  ];

  if (backup) {
    const now = Date.now();
    const result = await db.prepare(`INSERT INTO auth_credentials (id, user_id, public_key, counter, transports)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (
        SELECT 1 FROM auth_sessions WHERE token_hash = ? AND expires_at > ? AND created_at > ?
      ) AND (SELECT COUNT(*) FROM auth_credentials WHERE user_id = ?) < 10
      ON CONFLICT(id) DO NOTHING`)
      .bind(...details, current.tokenHash, now, now - RECENT_SIGN_IN, current.userId).run();
    if (result.meta.changes !== 1) throw new AuthError(409, "passkey_not_added", "Couldn't add this passkey. Sign in and try again.");
    return authJson(await sessionPayload(db, current), 200,
      { "Set-Cookie": sessionCookie(request, requestToken(request), current.expiresAt) });
  }
  if (await db.prepare("SELECT id FROM auth_credentials WHERE id = ?").bind(credential.id).first()) {
    throw new AuthError(409, "passkey_already_registered", "That passkey is already registered. Sign in instead.");
  }
  const session = await newSession(db, challenge.user_id);
  await db.batch([
    db.prepare("INSERT INTO auth_accounts (id, display_name, created_at) VALUES (?, ?, ?)")
      .bind(challenge.user_id, challenge.display_name, Date.now()),
    db.prepare("INSERT INTO auth_credentials (id, user_id, public_key, counter, transports) VALUES (?, ?, ?, ?, ?)").bind(...details),
    session.insert,
  ]);
  return authJson(await sessionPayload(db, { userId: challenge.user_id, displayName: challenge.display_name }), 200,
    { "Set-Cookie": sessionCookie(request, session.token, session.expiresAt) });
}

export async function loginOptions(db, config) {
  const options = await generateAuthenticationOptions({
    rpID: config.rpID, userVerification: "required", timeout: CHALLENGE_LIFETIME,
  });
  return storeChallenge(db, "login", options);
}

export async function verifyLogin(request, db, config, body) {
  const challenge = await takeChallenge(db, body, ["login"]);
  const id = body.response.id;
  if (typeof id !== "string" || !/^[\w-]{1,1366}$/.test(id)) throw invalidPasskey();
  const saved = await db.prepare(
    `SELECT c.id, c.public_key, c.counter, c.transports, a.id AS userId, a.display_name AS displayName
     FROM auth_credentials c JOIN auth_accounts a ON a.id = c.user_id WHERE c.id = ?`,
  ).bind(id).first();
  if (!saved || body.response.response?.userHandle !== base64url(encoder.encode(saved.userId))) throw invalidPasskey();

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential: {
        id: saved.id, publicKey: Uint8Array.from(atob(saved.public_key), (unit) => unit.charCodeAt(0)),
        counter: saved.counter, transports: JSON.parse(saved.transports),
      },
      requireUserVerification: true,
    });
  } catch {
    throw invalidPasskey();
  }
  if (!verification.verified) throw invalidPasskey();
  const oldToken = requestToken(request);
  const oldHash = oldToken ? await hashToken(oldToken) : null;
  const result = await db.prepare("UPDATE auth_credentials SET counter = ? WHERE id = ? AND counter = ?")
    .bind(verification.authenticationInfo.newCounter, id, saved.counter).run();
  if (result.meta.changes !== 1) throw invalidPasskey();
  const session = await newSession(db, saved.userId);
  await db.batch([session.insert, db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(oldHash)]);
  return authJson(await sessionPayload(db, saved), 200, { "Set-Cookie": sessionCookie(request, session.token, session.expiresAt) });
}
