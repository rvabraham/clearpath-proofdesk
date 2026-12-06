# Proofdesk

Proofdesk is a synthetic demo of a campaign review workspace. It helps reviewers compare a marketing claim with its source, request a specific correction, and approve the exact version they reviewed. The queue and audit trail show what changed and what needs attention. Proofdesk does not generate compliance scores or replace an approval policy.

## Run locally

Use Node.js 22 and npm. From the repository root:

```sh
npm ci
npm run build
npx --yes wrangler@4 d1 migrations apply DB --local
npx --yes wrangler@4 dev --local --infer-origin-from-routes false
```

Open `http://127.0.0.1:8787`. For frontend development, leave Wrangler running for the API and run `npm run dev` in another terminal. Vite proxies API requests to Wrangler.

To run the HTTP integration tests against the local Worker:

```sh
PROOFDESK_TEST_URL=http://127.0.0.1:8787 node --test worker/api.test.mjs
```

## Demo boundaries

- Use only the supplied synthetic campaigns. Do not enter confidential material or real customer data.
- A fresh browser session creates an isolated workspace. An explicit share link lets anyone who has the link view and edit that demo; it does not authenticate their identity or enforce production reviewer roles.
- Demo state expires after seven days.

The [domain contract](docs/engine-contract.md) and [API contract](docs/api-contract.md) describe the version binding, persistence, and sharing behavior.
