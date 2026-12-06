# Reviewing new campaign inputs

Proofdesk compares submitted marketing text with supported terms parsed from a source excerpt the reviewer can identify. The examples below are original, fictional training data. They are not offers, current market rates, copies of lender materials, or evidence about any lender. The public references explain why the fixtures use these fields, not where the numbers came from.

## What to enter

1. Sign in with a passkey and open your team. Enter the headline, body and disclosure as text. Choose the financial product and channel. If available, upload the creative original alongside its transcribed copy.
2. Give the evidence a title and a precise pointer, such as a document code, page, section, or permitted public URL. Supply a short source excerpt and its issue and effective dates. Enter an expiry date only if the source states one. Review the candidate terms and their quotes. Do not add an APR you inferred from an interest rate.
3. Attach the source to the submitted version. Compare the findings against the original source. A reviewer can record a finding with an exact claim quote, source passage, and location. Request any correction, then confirm the source and approve only the version actually reviewed. If the version has a creative original, the reviewer must confirm they examined it.

Proofdesk does not retrieve the referenced page, validate the source's authenticity, or check every wording pattern, eligibility rule, or legal requirement. A link or note alone is not evidence that a claim is supported. The reviewer remains responsible for context, prominence, disclaimers, and eligibility.

## Supported files and limits

| Input | What Proofdesk does |
| --- | --- |
| Pasted source text, `.txt` or two-column `Term,Value` `.csv` | Imports text locally (files up to 64 KiB); saves the relevant excerpt up to 6,000 characters. A local import does not retain the file as an original. |
| Text-based PDF source | Previews the original and attempts to extract candidate lines from the text layer in the browser. Extraction stops at 40 pages or 120,000 characters, with a per-page text-item limit. Review candidate text against the original before copying the excerpt. |
| Scanned PDF, PNG, JPEG, or WebP | Shows the original for manual reading. No OCR runs. Transcribe the relevant passage and include the page or region. If a PDF is locked, unreadable, or has no reliable text layer, use an accessible copy or transcribe the passage after inspecting the original. |
| Creative PDF, PNG, JPEG, or WebP | A retained creative file is linked to the exact version. The reviewer checks it against the transcribed ad. The app does not score layout or automatically validate the creative. |

Originals require authenticated team access and an active private file-storage binding. The archive permits up to 10 MiB per original, 30 originals per team, and 50 MiB total per team. Uploading an original does not make extracted text authoritative. Proofdesk does not import Word or Excel documents or guarantee full table extraction or layout fidelity.

When creating a new test, use real UTC calendar dates for the surrounding evidence window: issue two days before the test, effective one day before, and expire 30 days afterward. These dates make the fictional source current for the test; they are not effective dates of real offers. Enter dates as `YYYY-MM-DD`.

## Three fictional cases

| Product | Structured source to enter | Submitted version | Corrected version |
| --- | --- | --- | --- |
| Juniper Ridge Fixed 25 mortgage, paid social | `JR-F25 §2`, fixed rate, 25-year term, 5.62% interest rate and 5.97% APR | Headline: `5.62% APR on a fixed mortgage`. Body: `25-year fixed-rate mortgage. Interest rate: 5.62%.` | Headline: `5.97% APR on a fixed mortgage`. Keep the interest rate distinct in the body. |
| Mesa Lantern Card, email | `ML-P §1`, 1.50% introductory purchase APR for 10 months, then 17.45% to 26.45% variable APR, $29 annual fee | Headline: `1.50% intro APR for 12 months`. Body: `For purchases from account opening.` Disclosure: `$29 annual fee.` | Headline: `1.50% intro APR for 10 months`. Body: `For purchases from account opening. Then 17.45% to 26.45% variable APR.` Keep the annual fee. |
| Rainfield Personal Loan, affiliate landing page | `RF-PL §3`, APR range 8.73% to 23.61%, 36-month term | Headline: `8.13% to 23.61% APR`. Body: `36-month personal loan. Your APR depends on credit and eligibility.` | Headline: `8.73% to 23.61% APR`. Keep the qualifying language and verify it against the source. |

These fixtures target a rate mismatch, an introductory-duration mismatch plus missing ongoing pricing, and an APR range mismatch. Correcting those differences isn't a determination that the full ad is ready or lawful.

For the mortgage example, paste this fictional excerpt as separate lines. It preserves the two different rate labels:

```text
Interest rate: 5.62%
APR: 5.97%
Loan term: 25 years
Rate type: Fixed
```

## Primary public references

- The [CFPB Loan Estimate explainer](https://www.consumerfinance.gov/owning-a-home/loan-estimate/) distinguishes the interest rate from APR and shows where product and term appear. The [Bank of America fixed-rate mortgage page](https://www.bankofamerica.com/mortgage/fixed-rate-mortgage-loans/) illustrates separating the interest rate, APR, and assumptions. Do not use a consumer's Loan Estimate as a sample.
- The [Chase introductory APR comparison](https://creditcards.chase.com/0-intro-apr-credit-cards) illustrates intro APR, duration, applicability, later variable APR, and annual fees as separate facts. [CFPB Regulation Z § 1026.16](https://www.consumerfinance.gov/rules-policy/regulations/1026/16/) provides the broader open-end advertising context.
- The [Wells Fargo personal-loan rate page](https://www.wellsfargo.com/personal-loans/rates/) illustrates why a range, loan term and discount conditions matter. [CFPB Regulation Z § 1026.24](https://www.consumerfinance.gov/rules-policy/regulations/1026/24/) provides the broader closed-end advertising context.

## Data safety

The public example is read-only and separate from signed-in team data. Team access is controlled by membership, not by a public workspace link. A passkey identifies the account, not the person's verified real-world identity. Signing out or removing a member does not erase the team's sources, originals, or audit history.

Use these fictional cases or nonsensitive public material you are authorized to use for testing. Do not enter consumer records, signed disclosures, customer-identifying details, application documents, or other sensitive material into an unapproved deployment.
