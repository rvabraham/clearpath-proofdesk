# Proofdesk

Proofdesk is a team workspace for reviewing financial marketing. It helps reviewers compare a claim with its source, request a correction, and approve the exact version they reviewed. Teams start empty. A separate, read-only public example uses fictional campaigns and does not grant team access.

## Run locally

Use Node.js 22 and npm. From the repository root:

```sh
npm ci
npm run build
npx --yes wrangler@4 d1 migrations apply DB --local
npx --yes wrangler@4 dev --local --infer-origin-from-routes false
```

Open `http://localhost:8787` directly. Use this same Worker origin for local passkeys, not the Vite port. A passkey registered on localhost cannot sign in on the production hostname.

Run `npm test` for the unit tests. With the local Worker running, run the passkey HTTP tests:

```sh
PROOFDESK_AUTH_TEST_URL=http://localhost:8787 node --test worker/auth/auth.test.mjs
```

See [local workspace and file integration tests](docs/api-contract.md#local-verification) for the temporary local R2 binding and test-only fixtures. Never load those fixtures into shared or production D1.

## Team access and review

Sign in with a passkey to create a blank team or redeem a team admin's single-use invitation. Creating an account alone grants no access to an existing team. Submitters add campaigns, sources, and revisions; reviewers record findings, request changes, and approve; admins can do both and manage membership. Invite links carry a team role and expire after 48 hours. The server checks current membership and role for team actions and records the authenticated actor in the audit trail.

Proofdesk parses selected terms from source excerpts. A candidate term is not a verified claim. The reviewer checks the original wording and applicability, cites the source passage, and confirms the exact version. Proofdesk does not retrieve source links, verify the issuer, assess layout or eligibility, or determine legal compliance.

## Deployment and data handling

- D1 stores team records, versions, source excerpts, and document metadata. A private R2 `DOCUMENTS` binding retains original files and serves them through authenticated team endpoints. The checked-in Wrangler config leaves this binding off until a bucket is provisioned; original upload/download returns `503` without it. Pasted excerpt intake does not need R2.
- Account sessions expire after seven days; this does **not** delete team records or files. The app has no team-data purge schedule or self-service account, document or workspace deletion. Before use with regulated data, establish retention, deletion, backup/restore, access oversight, and incident procedures. Do not upload consumer records, personal information, or confidential material to an unapproved deployment.
- There is no email reset, enterprise SSO, or in-app recovery if all admins lose their passkeys. Set up a backup passkey and a second admin. See the [passkey operations guide](worker/auth/README.md#runtime-and-recovery).

See [supported files and input examples](docs/input-examples.md), the [real-input contract](docs/real-input-contract.md), and the [API contract](docs/api-contract.md).
