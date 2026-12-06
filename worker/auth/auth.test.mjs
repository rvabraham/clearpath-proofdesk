import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { test } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const testUrl = process.env.PROOFDESK_AUTH_TEST_URL;
const origin = testUrl && new URL(testUrl).origin;
if (origin && new URL(origin).hostname !== "localhost") {
  throw new Error("Run authentication integration tests on localhost only.");
}
const sha = (input) => createHash("sha256").update(input).digest();
const encode = (bytes) => Buffer.from(bytes).toString("base64url");

async function api(path, { cookie, body, from = origin, want = 200, error } = {}) {
  const endpoint = path.startsWith("/api/") ? path : "/api/auth" + path;
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    if (from) headers.Origin = from;
  }
  const result = await fetch(new URL(endpoint, origin), {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await result.json();
  if (want !== null) assert.equal(result.status, want, `${endpoint}: ${JSON.stringify(payload)}`);
  if (error) assert.equal(payload.error?.code, error);
  assert.equal(result.headers.get("cache-control"), "no-store");
  return {
    ...payload,
    status: result.status,
    setCookie: result.headers.get("set-cookie"),
    cookie: result.headers.get("set-cookie")?.split(";")[0],
  };
}

// A resident test authenticator that emits real ES256 assertions. No verifier or D1 mocks.
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const coseKey = isoCBOR.encode(new Map([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")],
  ]));
  const idBytes = randomBytes(32);
  const id = encode(idBytes);
  let userHandle;
  let counter = 0;
  const clientData = (type, challenge, clientOrigin) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: clientOrigin, crossOrigin: false }));
  return {
    register(options, { clientOrigin = origin, flags = 0x45 } = {}) {
      userHandle = options.user.id;
      const authData = Buffer.concat([
        sha(options.rp.id), Buffer.from([flags]), Buffer.alloc(20), Buffer.from([0, idBytes.length]), idBytes, coseKey,
      ]);
      const attestation = isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: encode(clientData("webauthn.create", options.challenge, clientOrigin)),
        attestationObject: encode(attestation), transports: ["internal"],
      } };
    },
    login(options, { clientOrigin = origin, rpID = options.rpId, flags = 0x05, signed = true } = {}) {
      const count = Buffer.alloc(4);
      count.writeUInt32BE(++counter);
      const authData = Buffer.concat([sha(rpID), Buffer.from([flags]), count]);
      const client = clientData("webauthn.get", options.challenge, clientOrigin);
      const signature = sign("sha256", Buffer.concat([authData, sha(client)]), privateKey);
      if (!signed) signature[signature.length - 1] ^= 1;
      return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: encode(client), authenticatorData: encode(authData), signature: encode(signature), userHandle,
      } };
    },
  };
}

async function register(passkey, displayName) {
  const { challengeId, options } = await api("/register/options", { body: { displayName } });
  assert.equal(options.authenticatorSelection.residentKey, "required");
  assert.equal(options.authenticatorSelection.userVerification, "required");
  const body = { challengeId, response: passkey.register(options) };
  const result = await api("/register/verify", { body });
  await api("/register/verify", { body, want: 400, error: "passkey_request_expired" });
  assert.deepEqual(result.teams, []);
  assert.match(result.setCookie, /Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+/);
  return result;
}

async function logIn(passkey, optionsOverride, cookie) {
  const { challengeId, options } = await api("/login/options", { body: {}, cookie });
  const body = { challengeId, response: passkey.login(options, optionsOverride) };
  if (optionsOverride) {
    await api("/login/verify", { body, cookie, want: 401, error: "passkey_not_verified" });
    await api("/login/verify", { body, cookie, want: 400, error: "passkey_request_expired" });
  } else {
    const session = await api("/login/verify", { body, cookie });
    await api("/login/verify", { body, cookie, want: 400, error: "passkey_request_expired" });
    return session;
  }
}

test("passkeys verify origin, RP, user verification and signatures; logout revokes only its browser session", {
  skip: !testUrl && "Set PROOFDESK_AUTH_TEST_URL to a local Worker with migrated D1.",
}, async () => {
  const passkey = authenticator();
  assert.equal((await api("/session")).account, null);
  for (const from of [null, "https://elsewhere.invalid"]) {
    await api("/login/options", { body: {}, from, want: 403, error: "origin_not_allowed" });
  }
  const first = await register(passkey, "Session check");
  const overrideCases = [{ clientOrigin: "https://elsewhere.invalid" }, { rpID: "elsewhere.invalid" },
    { flags: 0x01 }, { signed: false }];
  for (const override of overrideCases) await logIn(passkey, override);
  const second = await logIn(passkey);
  assert.deepEqual(first.account, second.account);
  assert.notEqual(first.cookie, second.cookie);
  const backup = authenticator();
  const { challengeId, options } = await api("/register/options", { body: {}, cookie: second.cookie });
  const backupBody = { challengeId, response: backup.register(options) };
  await api("/register/verify", { body: backupBody, cookie: second.cookie });
  const viaBackup = await logIn(backup);
  assert.deepEqual(viaBackup.account, first.account);
  const rotated = await logIn(passkey, undefined, second.cookie);
  assert.equal((await api("/session", { cookie: second.cookie })).account, null);
  assert.match((await api("/logout", { cookie: rotated.cookie, body: {} })).setCookie, /Max-Age=0/);
  assert.equal((await api("/session", { cookie: rotated.cookie })).account, null);
  assert.deepEqual((await api("/session", { cookie: first.cookie })).account, first.account);
});

test("team invites isolate members and roles, revoke immediately and never remove the final admin", {
  skip: !testUrl && "Set PROOFDESK_AUTH_TEST_URL to a local Worker with migrated D1.",
}, async () => {
  const [owner, reviewer, outsider] = await Promise.all([
    register(authenticator(), "Manager"), register(authenticator(), "Reviewer"), register(authenticator(), "Outsider"),
  ]);
  const { team } = await api("/teams", { cookie: owner.cookie, body: { name: "Isolated team" } });
  const path = `/teams/${team.id}`;
  const workspace = `/api/workspace?teamId=${team.id}`;
  assert.equal(team.role, "admin");
  assert.equal((await api(workspace, { cookie: owner.cookie })).workspace.campaigns.length, 0);
  await api(workspace, { want: 401, error: "account_required" });
  await api(workspace, { cookie: outsider.cookie, want: 403, error: "team_access_denied" });
  const join = (token, cookie, want) => api("/invites/accept", {
    body: { token }, cookie, want, ...(want === 404 && { error: "invite_unavailable" }),
  });
  const inviteAs = (role, cookie = owner.cookie) => api(path + "/invites", { cookie, body: { role } });
  const invite = await inviteAs("reviewer");
  const { invites } = await api(path + "/members", { cookie: owner.cookie });
  assert.deepEqual(invites, [{ id: invite.id, role: "reviewer", expiresAt: invite.expiresAt }]);
  await join(invite.token, undefined, 401);
  assert.equal((await join(invite.token, reviewer.cookie)).team.role, "reviewer");
  await join(invite.token, outsider.cookie, 404);
  await api(workspace, { cookie: reviewer.cookie });
  await api(path + "/members", { cookie: reviewer.cookie, want: 403, error: "admin_required" });
  await api(`/api/workspace/actions?teamId=${team.id}`, {
    cookie: reviewer.cookie, body: { revision: 0, action: { type: "create-campaign", actor: "Forged" } }, want: 403,
  });

  const oldInvite = await inviteAs("admin");
  assert.equal((await join(oldInvite.token, reviewer.cookie)).team.role, "reviewer");
  await api(`${path}/members/${owner.account.id}/revoke`, {
    cookie: owner.cookie, body: {}, want: 409, error: "last_admin",
  });
  await api(`${path}/members/${reviewer.account.id}/revoke`, { cookie: owner.cookie, body: {} });
  await api(workspace, { cookie: reviewer.cookie, want: 403, error: "team_access_denied" });
  assert.deepEqual((await api("/session", { cookie: reviewer.cookie })).teams, []);
  await join(oldInvite.token, reviewer.cookie, 404);

  const revoked = await inviteAs("submitter");
  await api(`${path}/invites/${revoked.id}/revoke`, { cookie: owner.cookie, body: {} });
  await join(revoked.token, outsider.cookie, 404);

  const newInvite = await inviteAs("admin");
  assert.equal((await join(newInvite.token, reviewer.cookie)).team.role, "admin");
  const issuedByRemoved = await inviteAs("submitter", reviewer.cookie);
  await api(`${path}/members/${reviewer.account.id}/revoke`, { cookie: owner.cookie, body: {} });
  await join(issuedByRemoved.token, outsider.cookie, 404);

  const contested = await inviteAs("submitter");
  const results = await Promise.all([reviewer, outsider].map(({ cookie }) => join(contested.token, cookie, null)));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 404]);
  assert.equal(results.find(({ status }) => status === 200).team.role, "submitter");
  assert.equal((await api("/api/workspace?mode=sample")).workspace.mode, "sample");
  await api(`${workspace}&mode=sample`, { cookie: owner.cookie, want: 400 });
});
