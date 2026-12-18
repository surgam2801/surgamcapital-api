# BSE StAR MF: decisions

The seven open questions from `BSE_STAR_MF_INTEGRATION_MAP.md` section 9. Until Surgam answers, the code
follows the **assumed** answer below. Each one is a single setting in `server/api/capabilities.ts` or a
provider, so changing an answer is a small edit, not a rewrite.

| # | Question | Assumed answer (status: ASSUMED, confirm with Surgam) | Where it lives | If the answer changes |
|---|---|---|---|---|
| 1 | Native XSIP or our own SIPs | **Native XSIP.** No yearly increase, pause by instalment count only, no resume. | `BSE_CAPABILITIES.sip` | Own SIPs: set `sip` back to all true and place lump-sum orders on the due date. |
| 2 | Keep UPI AutoPay | **No.** The spec has no UPI AutoPay mandate (types X, I, N, E only). eNACH only. | `BSE_CAPABILITIES.mandateTypes` | Add `UPI_AUTOPAY` once BSE confirms a mandate API for it. |
| 3 | Physical or demat clients | **Physical (`P`).** | to be set in Phase 3 (`server/bse/ucc.ts` holding mode) | Demat needs DP id and client id in the UCC record. |
| 4 | AMC/2FA OTP | **Take it when BSE asks** (redemption and subscription 2FA). | Phase 4/5 order adapter | Exemption: skip the confirmation page; `authUrl` stays empty. |
| 5 | Member MFD and sub-brokers | **Surgam is the member MFD; partners are sub-brokers** (their ARN goes in `Param1`). | Phase 4 order fields | Different structure changes only which ARN/EUIN fields are filled. |
| 6 | NRI, minor, joint holders | **Not in the first release.** Single resident individuals only. | Phase 3 eligibility check | Each needs extra UCC fields and documents. |
| 7 | Who owns BSE credentials and UAT-to-live approvals | **Open: needs a named person at Surgam.** | n/a | n/a |

## What BSE capability the app follows

`BSE_CAPABILITIES` (profile required, pay after order, eNACH only, SIP rules above) is what the BSE provider
declares. The mock exchange declares the defaults. Screens and rules read capabilities, never the exchange name.

## What is needed from BSE and Surgam

Run `pnpm bse:readiness` for the live checklist. In words:

1. UAT address, member code, user id, password and APIKEY (set in a local `.env`, never committed).
2. The BSE scheme master file and the "File Structures" document (income-slab and source-of-wealth code lists
   are not in the web services PDF).
3. Surgam's ARN and EUIN, and the sub-broker rule.
4. Answers to the table above.

## Working without credentials

`BSE_ENABLED=true BSE_MODE=sandbox` runs the same code path as live, with a local stand-in for BSE's network
that answers in the formats printed in the spec. It is refused outside development. To go live: change
`BSE_MODE` to `live` and set the five credentials. No code changes.

Known limits of the stand-in: it implements only what the spec prints (the two logins so far). Each later
phase adds its own replies, in the spec's format, and a contract test that runs against both the sandbox and UAT.
