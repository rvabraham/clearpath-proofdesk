# Proofdesk API

Same-origin JSON at `/api/workspace`. The transport wraps, but does not duplicate, the shared domain contract in `docs/engine-contract.md`. All requests and persisted data are for synthetic demos only; the demo has no accounts or authenticated reviewer roles.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/workspace` | None | `200 {revision, workspace}`. Loads this browser's workspace or creates a fresh, isolated demo when the session is absent or expired. |
| `POST /api/workspace/actions` | `{revision, action}` | `200 {revision, workspace}` after applying one shared engine action. |
| `POST /api/workspace/share` | No body | `200 {token}`. Creates an explicit, reusable demo access grant and replaces the previous grant. Browsers that have already joined stay connected. |
| `POST /api/workspace/join` | `{token}` | `200 {revision, workspace}` and a fresh browser session for that demo. Does not need an existing demo session. If this browser already had a demo, this replaces its active session cookie. |

`workspace` is the complete engine workspace from `createDemoWorkspace()`, not an API-specific model. `action` is one engine action, including `create-campaign` for new synthetic intake. Send the reviewed version ID in actions that target a specific revision of a campaign. The server validates and applies the engine action to persisted state rather than accepting a replacement snapshot from the browser.

Bootstrapping starts at `revision: 0`. The revision is a workspace-wide concurrency token, independent of campaign version IDs. Each successful action increments it by one. A stale write returns `409 {error: {code: "revision_conflict", message}, revision, workspace}` with the current snapshot. Replace the displayed snapshot and ask the actor to review/retry; do not replay automatically. Do not send concurrent bootstrap GETs or silently replace a rejected action. For safe read-after-write, re-read when opening/focusing a shared demo; no push transport is provided.

For sharing, build a URL such as `${window.location.origin}/#join=${token}` and label it **Anyone with this link can view and edit this demo**. Keep the token in the fragment, never a query string. On arrival, remove the token from browser history using `replaceState`, then POST it to the join endpoint. If a token is present, attempt join before the normal bootstrap. Do not treat a demo link or cookie as user identity or assign it production authorization semantics. Grants stop working when that demo's seven-day lifetime ends.

Use same-origin `fetch` and `Content-Type: application/json` for actions/join. Sessions are held in opaque `HttpOnly`, `SameSite=Strict` cookies (also `Secure` on HTTPS); the client does not read or persist session secrets. POST requests reject a mismatched `Origin` when supplied. API responses are not cacheable.

Errors use `{error: {code, message}}` unless noted above. `400 invalid_request` indicates malformed input, `401 session_required` means bootstrap is required before actions/sharing, `404 invalid_share` means the grant does not exist, was replaced, or has expired, and `413 request_too_large` caps JSON bodies at 48 KiB. `422` means the engine rejected the action or the demo reached its 768 KiB storage limit. Server/storage failures return a generic `500 internal_error`.

## Local integration check

From the repository root, build the frontend and start Wrangler:

```sh
npm run build
npx --yes wrangler@4 d1 migrations apply DB --local
npx --yes wrangler@4 dev --local --infer-origin-from-routes false
```

Then run this in another terminal:

```sh
PROOFDESK_TEST_URL=http://127.0.0.1:8787 node --test worker/api.test.mjs
```

The test creates synthetic demos and sends real HTTP requests. The `--infer-origin-from-routes false` flag prevents Wrangler from substituting the production hostname for the local origin. No remote resources or AI services are used by the test. The demo uses the engine's deterministic findings and never approves an action automatically.
