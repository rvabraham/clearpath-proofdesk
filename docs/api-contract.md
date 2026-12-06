# Proofdesk API

## Single-workspace deployment

`WORKSPACE_MODE=single` serves a new shared workspace to every browser. It does not load or copy existing team or legacy workspace records. There are no accounts, invites, intended reviewer roles, or private workspaces in this deployment. **Anyone who can reach the deployment can read and edit its shared content and download its originals.** A same-origin request check is not authentication. Do not store confidential information or personal data in a publicly reachable deployment.

| Method and path | Behavior |
| --- | --- |
| `GET /api/workspace` | `{deploymentMode: "single", revision, workspace}`. Starts blank, with no browser cookie or workspace selector. |
| `GET /api/workspace?mode=sample` | Isolated, read-only example. Returns `deploymentMode: "single"` and `workspace.mode: "sample"`. Does not honor legacy cookies. |
| `POST /api/workspace/actions` | `{revision, action}` with no selector. Returns the new snapshot, or a `409` with the current snapshot. |
| `POST /api/workspace/documents` and `GET /api/workspace/documents/<id>` | Same document transport as below; omit `teamId`. GET `?preview=1` is allowed for raster originals. D1 limits each file to 4 MiB and the workspace to 30 originals or 16 MiB total. |

The Worker rejects client selectors such as `teamId` even if they name the server-reserved namespace. Auth, join, and share routes are disabled. The live engine uses `workspace.mode: "private"` internally for live checks, not as a privacy claim; use `deploymentMode` for routing and user-facing wording. Actions accept an optional `actor` display label (max 80 characters), which defaults to “Team member” and is **unverified**. No stable actor ID or signature is assigned. Use the shared engine action shapes, review blockers and exact-version confirmation rules below. Team mode is a separate deployment choice.

## Team-workspace deployment

The public example is read-only. Team workspaces start empty, are not listed publicly, and require an authorized passkey account session. Account and team membership are checked on each request. An actor name is a display label; the audit trail also stores the account's stable ID.

## Workspace routes

| Method and path | Input and result |
| --- | --- |
| `GET /api/workspace?mode=sample` | Returns `{revision, workspace}` with fictional data. If a valid legacy sample cookie is present, its existing snapshot is returned. |
| `GET /api/workspace?teamId=<uuid>` | Returns `{revision, workspace, team: {id, role}}` to a team member. Starts empty at revision 0. |
| `POST /api/workspace/actions?teamId=<uuid>` | Sends `{revision, action}` and returns the next snapshot on success. |
| `POST /api/workspace/join` | Sends a previously issued legacy `{token}`; returns the existing read-only example and legacy cookie. Does not authenticate or grant team membership. |

With neither selector, a GET loads the public sample for older clients. Never send both selectors. Public actions and creation of new anonymous share links are disabled. Team workspaces are shared only through membership controls in `/api/auth/*`, never through sample links. Use `GET /api/auth/session` for the signed-in account and its teams.

`submitter` and `admin` can create campaigns, submit revisions, create sources, attach sources, and upload documents. `reviewer` and `admin` can add reviewer-authored annotations, request changes, and approve. All roles can read their team's workspace and documents. The server ignores any action-supplied actor and derives the display name, ID, role, and time. Workspace revisions are independent of campaign versions. A stale write returns `409` with `{error: {code: "revision_conflict", message}, revision, workspace, team}`; refresh and ask the user to check the latest version instead of automatically replaying. Requests use same-origin cookies and mutations require a matching `Origin`. Responses are not cacheable.

## Sources, originals, and exact versions

The [real-input engine contract](real-input-contract.md) documents full action arguments. Use `create-source` before a campaign, `add-evidence` to add from an open campaign (it does not alter its current version), or optional atomic `sources` when creating or revising a campaign. Send provenance, dates and plain source text after local paste/import preview. `expiresOn: null` means no stated expiry. Omitted `facts` uses parsed candidates; when provided, the server verifies it is an exact subset. The new source ID is in `audit[].evidenceId`.

| Method and path | Input and result |
| --- | --- |
| `POST /api/workspace/documents?teamId=<uuid>` | Raw supported MIME bytes, URI-encoded file name in `X-Document-Name` and lowercase hex SHA-256 in `X-Document-SHA256`. Returns `201 {document: {id,name,mime,size,sha256},url}`. |
| `GET /api/workspace/documents/<id>?teamId=<uuid>` | Original attachment; optional `preview=1` only for raster images. Does not issue a public URL. |

For a source original, send `evidence.documentId` and `evidence.checksum` (including source entries in optional atomic `sources`). For a creative original, send `content.creativeDocument: {documentId, checksum}` with new campaign or revision. The Worker verifies each tuple against canonical team-owned metadata. Omit `creativeDocument` on revision to remove the original; retain the same tuple to keep it. Previous versions retain their originals. Approval binds to the current exact version ID, including source confirmations, manual-review note and, if applicable, `creativeDocumentReviewed: true`. Match/diff UI should read the persisted version, not substitute a newly selected file.

With `DOCUMENT_STORAGE=d1`, originals are stored in D1 with a 4 MiB per-file limit and per-workspace and deployment-wide quotas. With `DOCUMENT_STORAGE=r2`, originals require a bucket binding and can be up to 10 MiB. New uploads are unavailable if the configured backend is missing; users can still paste a source excerpt. Do not suggest originals were stored unless the upload completed. The engine performs limited deterministic checks and human review, not a legal clearance.

## Errors and limits

- `400`: invalid selector, malformed JSON, or invalid attachment tuple.
- `401`: missing or expired account session for team access.
- `403`: account lacks membership or the role, action targets the read-only sample, or mutation origin is wrong.
- `404`: invalid legacy share or inaccessible document.
- `409`: stale workspace revision.
- `413`: JSON exceeds 48 KiB or a file exceeds the selected storage backend's limit.
- `422`: rejected engine action, foreign or nonmatching original tuple, document quota, or workspace snapshot exceeds 768 KiB.
- `503`: private file storage is unavailable.

## Local verification

Use the Worker directly at `http://localhost:<port>`, not its production origin. Use a fresh local state directory. Replace `$STATE` and `$FIXTURES` with scratch paths. Run from the repository root after a frontend build:

```sh
npx --yes wrangler@4 d1 migrations apply DB --local --persist-to "$STATE"
node worker/api-fixtures.mjs > "$FIXTURES"
npx --yes wrangler@4 d1 execute DB --local --persist-to "$STATE" --file "$FIXTURES"
npx --yes wrangler@4 dev --local --persist-to "$STATE" --infer-origin-from-routes false --var WORKSPACE_MODE:single --var DOCUMENT_STORAGE:d1
```

Run `PROOFDESK_SINGLE_TEST_URL=http://localhost:8787 node --test worker/single-api.test.mjs`. For the team regression, start Wrangler with `--var WORKSPACE_MODE:team` and run `PROOFDESK_TEST_URL=http://localhost:8787 node --test worker/api.test.mjs`. Stop a runtime before starting another on the same local state. Fixtures contain known test-only sessions. Never apply them to a shared or remote D1 database.
