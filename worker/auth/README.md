# Proofdesk team identity contract

Use discoverable, user-verified WebAuthn passkeys via SimpleWebAuthn and D1. No identity provider, email or paid service is needed. Accounts have a stable opaque ID and a self-chosen display name, not an email or a verified real name. Public registration leaves a new account with no existing team access. It can create a blank team or redeem an administrator-issued invite. No anonymous or sample data is migrated.

## Worker integration

From `worker/index.mjs`, send `/api/auth/*` to `handleAuth(request, env)` in `worker/auth/index.mjs` before looking up existing routes. The workspace API should use a primary D1 session and call `requireTeamMember(request, db, teamId)` for every private read and write. Returned actor: `{teamId,userId,displayName,role,tokenHash}`. The error is `AuthError` (`status`, `code`, `message`). Never expose `tokenHash` in a response. Derive the actor from this result, never the input, and retain the stable user ID with decision history. Gate workspace writes by action role; send `teamMembershipPredicate` and `...teamMembershipParams(member, allowedRoles)` to the final D1 mutation to prevent stale authorization during concurrent access revocation. The predicate is a bare `EXISTS (...)` clause. It supports multiple roles.

The auth migration creates `auth_teams` and `auth_memberships`. Key the separate private workspace record by `auth_teams.id`, starting blank. Public sample routes must not consult or mutate any auth team data. `requireTeamMember` obtains the team ID from its caller; use the selected team's ID, not a share cookie or an actor field.

## Same-origin HTTP

Routes below are relative to `/api/auth`. POST requires an exact `Origin` and `Content-Type: application/json`; send `{}` for no arguments. Error responses use `{error:{code,message}}`. All responses are `no-store`. The browser passes `options` as `optionsJSON` to the relevant `@simplewebauthn/browser` function, then returns the result verbatim as `response`.

| Method and path | Input | Success |
|---|---|---|
| GET `/session` | — | `{account:null\|{id,displayName},teams:[{id,name,role}]}` |
| POST `/register/options` | `{displayName}` on sign-up, `{}` while recently authenticated to add a backup passkey | `{challengeId,options}` |
| POST `/register/verify` | `{challengeId,response}` | Session payload, sets cookie |
| POST `/login/options` | `{}` | `{challengeId,options}` |
| POST `/login/verify` | `{challengeId,response}` | Session payload, sets cookie |
| POST `/logout` | `{}` | `{account:null,teams:[]}`, clears cookie |
| POST `/teams` | `{name}` | `{team:{id,name,role}}`, creator is `admin` |
| GET `/teams/:teamId/members` | — | `{members:[{userId,displayName,role}],invites:[{id,role,expiresAt}]}`, admin only |
| POST `/teams/:teamId/invites` | `{role:"submitter"\|"reviewer"\|"admin"}` | `{id,token,expiresAt}`, admin only |
| POST `/teams/:teamId/invites/:inviteId/revoke` | `{}` | `{ok:true}`, admin only |
| POST `/invites/accept` | `{token}` | `{team:{id,name,role}}`, authenticated recipient |
| POST `/teams/:teamId/members/:userId/revoke` | `{}` | `{ok:true}`, admin only; the last admin cannot be removed |

Invites are single-use, bearer secrets, expire in 48 hours and confer only the specified team's specified role. Share via a trusted channel (prefer fragment `#invite=<token>` rather than a query string; remove the fragment after consuming it). If the recipient already belongs to the team, their role stays unchanged and the invite is not spent. The recipient has to register or sign in before redemption. Revoke unused misplaced invites. Revoked members cannot read or write team resources, use a pre-revocation invite to regain membership, or have their outstanding invites redeemed. Their account and memberships in other teams remain intact. A new invite can restore access.

## Runtime and recovery

- Production origin and RP ID default to `https://proofdesk.wysdm.ai` and `proofdesk.wysdm.ai`; optional `AUTH_ORIGIN` / `AUTH_RP_ID` must be set together to an exact HTTPS host. Using the Worker directly on `http://localhost:<port>` enables local passkeys with RP ID `localhost` unless production settings are explicitly supplied. Invoke the browser from the same Worker origin, not a different Vite origin.
- A session lasts seven days and can be revoked by logout. Adding a backup passkey requires a sign-in within ten minutes. No email reset, admin impersonation, enterprise SSO or automatic recovery. Use a synced passkey or register a second passkey, and appoint another admin. If a member loses all passkeys, another team admin can revoke them and invite a new account; past audit identity is unchanged. If all admins lose all passkeys, there is no in-app recovery.
- Production passkey accounts are origin-bound and cannot be signed into using a credential registered on localhost. Cross-browser use requires the existing passkey to be available (synced provider, hardware key or supported cross-device authentication).

### Local verification

```sh
npm install
npm run build
npx wrangler d1 migrations apply clearpath-proofdesk --local
npx wrangler dev --local --infer-origin-from-routes=false --ip localhost --port 8787
```

`--infer-origin-from-routes=false` is required with the production custom route in `wrangler.jsonc`, so Wrangler uses the browser's localhost origin rather than rewriting it to the production host. Use Wrangler 4.171.0 or another version that supports this option. In a second shell:

```sh
PROOFDESK_AUTH_TEST_URL=http://localhost:8787 node --test worker/auth/auth.test.mjs
```

The integration tests use a real ES256 WebAuthn challenge and signature against Wrangler and local D1. They do not require a physical authenticator or create any production users. Before a public rollout, apply migration `0003_auth.sql` and consider HTTP rate limits on anonymous options and verification routes. Credential verification does not use passwords, emails or an external identity service. The API has no self-service account or device removal; team-level revocation is available to admins.
