# Proofdesk

Proofdesk is a shared workspace for reviewing financial marketing. It helps reviewers compare a claim with its source, request a correction, and approve the exact version they reviewed.

**The workspace is public. Anyone with the site URL can see and change the same campaigns, originals, and review history without an account.** Names typed into the workspace are unverified labels. Do not enter confidential information, consumer records, personal data, unpublished creative, or internal rate sheets.

## Run locally

Use Node.js 22 and npm. From the repository root:

```sh
npm ci
npm run build
npx --yes wrangler@4 d1 migrations apply DB --local
npx --yes wrangler@4 dev --local --infer-origin-from-routes false
```

Open `http://localhost:8787` directly. Run `npm test` for the unit tests. Never load test-only fixtures into the deployed D1 database.

## Shared review

Open the same URL from another browser to see the same workspace. There are no accounts, team invitations, permissions, or assigned roles in this mode. Opening the shared workspace does not give anyone access to legacy private records. Concurrent edits use revision checks so a stale write cannot silently replace a newer change.

Proofdesk parses selected terms from source excerpts. A candidate term is not a verified claim. The reviewer checks the original wording and applicability, cites the source passage, and confirms the exact version. Proofdesk does not retrieve source links, verify the issuer, assess layout or eligibility, or determine legal compliance.

## Deployment and data handling

- Use `WORKSPACE_MODE=single` and `DOCUMENT_STORAGE=d1` together. The Worker selects one dedicated shared record on the server, not by a team ID in the browser. D1 stores versions, source excerpts, metadata, and original-file bytes. No R2 subscription or binding is needed.
- The shared workspace supports up to 4 MiB per original, 30 originals, and 16 MiB of original bytes in total. The workspace snapshot has a separate 768 KiB limit. Cloudflare Free limits still apply; the app does not add storage capacity or automatically archive originals to keep the queue writable.
- Reloading or closing a browser does not erase what was entered. Review history is persisted, but unverified actor labels are not accountability or proof of identity. The shared app is not a suitable place for private or regulated records.

See [supported files and input examples](docs/input-examples.md), the [real-input contract](docs/real-input-contract.md), and the [API contract](docs/api-contract.md).
