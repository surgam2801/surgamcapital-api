# BSE StAR MF: phased implementation plan

Status: **for review, nothing built yet.** Builds on [BSE_STAR_MF_INTEGRATION_MAP.md](./BSE_STAR_MF_INTEGRATION_MAP.md) (what maps to what) and the BSE field guide in `C:\Vishal\mf-apps\BSE_StAR_MF_API_Implementation_Guide.md`.

## 1. Rules every phase follows

**Architecture (two layers, one direction of dependency)**
- Layer 1 `server/api/*` (existing): routes, rules, OTP, audit, database. It never builds BSE strings and never holds BSE credentials.
- Layer 2 `server/bse/*` (new): knows only BSE formats. **It imports nothing from `server/api` or the database.** Its inputs and outputs are plain typed objects.
- The bridge is `server/api/providers/bse.ts`, which implements the provider interfaces in `providers/types.ts` and is registered in `providers/index.ts`. Layer 1 changes only through those interfaces.
- Results from BSE reach the database only through the existing apply functions (`applyAllotment`, `applyRejection`, `applyPaymentResult`, `applyMandateResult`). Holdings are still written only by `applyAllotment`.

**Structure of `server/bse/`** (one file per BSE service; none over ~300 lines)
```
config.ts      environment → typed config; production fails closed (503) if a value is missing
session.ts     getPassword per service, TTL cache, one login at a time, never retry a failed login in a loop
http.ts        one fetch wrapper: timeout, correlation id, redaction, outbox hook, no retry on unknown outcome
soap.ts        SOAP 1.2 + WS-Addressing envelopes (order entry, MFAPI, file upload)
codes.ts       code tables (tax status, account type, occupation, bank ids, states), versioned
errors.ts      BseError with kind: REJECTED | UNKNOWN_OUTCOME | AUTH | UNAVAILABLE | INVALID_INPUT
ucc.ts  nominee.ts  fatca.ts  mandate.ts  order.ts  sip.ts  payment.ts  twofa.ts  reports.ts  files.ts  schemeMaster.ts
types.ts       request/response types per API, zod schemas for every BSE response
index.ts       the only file layer 1 imports: createBseClient(config)
```

**Coding standards** (match the existing API)
- TypeScript strict; zod validates every request *and every BSE response*; nothing is trusted because it came from BSE.
- Money as decimal strings or integer paise, never floating point math on amounts.
- Pipe strings are built from typed objects by one encoder per API, and each has a parser. A round-trip test is mandatory (one missing `|` shifts every later field).
- Errors use the `ApiError` codes layer 1 already returns; BSE text is mapped through `errors.ts`, and unknown messages go to an "unmapped" bucket for operations, never treated as success.
- Idempotent by construction: every outgoing call has a stable reference stored **before** the call (outbox row). Re-running a job never duplicates anything.
- Secrets only from environment (`BSE_MEMBER_CODE`, `BSE_USER_ID`, `BSE_PASSWORD`, `BSE_API_KEY`, `BSE_BASE_URL`); never committed, logged or sent to the app. PAN and account numbers are decrypted only at the moment of building a request and never logged.
- Every BSE request/response is stored encrypted in `bse_requests` (INT-001), with sensitive fields redacted in logs.
- Tables: one new numbered migration per phase in `surgamcapital-db/postgres/migration`, then `drizzle/schema.ts` here; checked on a Postgres server, not only PGlite.
- Jobs follow the `jobs.ts` pattern: DB lock, safe to run twice, errors logged per item and never stop the loop.
- Config toggles, not code branches: `BSE_ENABLED`, UAT vs live by base URL. Mocks stay for tests only.

**Real data rule** (from the project memory): nothing ships working only on samples.
- Contract tests run against **BSE UAT** with real credentials (`BSE_CONTRACT_TESTS=1`); unit tests use recorded UAT responses saved as fixtures, labelled with date and source.
- Scheme data comes from the live BSE scheme master and AMFI, with the source and date shown; missing or stale values are shown as missing and never guessed.
- A phase is "done" only when its UAT run passes and the result is written in the phase report.

**Definition of done for every phase**
`pnpm check` (tsc) clean, `pnpm test` green, new tests for every rule, migration applied on Postgres, docs updated, UAT run recorded, nothing in `server/api` imports `server/bse` except `providers/bse.ts`.

## 2. Phases

### Phase 0: Prerequisites — BUILT as a sandbox (real credentials still needed)
Built: `BSE_MODE=sandbox` (a wire-accurate stand-in for BSE's network, dev-only), `pnpm bse:readiness`, `docs/BSE_DECISIONS.md` (assumed answers), and contract tests that run against the sandbox always and UAT on request. The table below is what Surgam still has to supply.
| Needed | Why |
|---|---|
| BSE UAT member code, user id, password, passkey, APIKEY | everything below |
| BSE scheme master + "File Structures" PDF | scheme codes, minimums, cut-offs, bank ids |
| Answers to the 7 decisions in the map (section 9) | XSIP vs own SIPs, UPI AutoPay, physical vs demat, 2FA, ARN structure |
| Surgam ARN/EUIN, sub-broker rule | order fields |
Exit: credentials in a local `.env`, decisions recorded as short ADR notes in `docs/`.

### Phase 1: Foundation (no user-visible change) — BUILT, awaiting UAT run
Built in `server/bse/` (config, errors, redact, soap, http, session, index), `server/api/providers/bse.ts` + `bseRecorder.ts`, table `bse_rqst` (in `surgamcapital-db`), a 30-minute `bse ping` job, and tests in `tests/bse/`. Order-entry and file-upload logins follow the spec samples; run `tests/bse/uat.contract.test.ts` with real UAT credentials to confirm.
- `server/bse/` config, session manager, http wrapper, SOAP builder, error model, outbox table `bse_requests`.
- `ping` job: login, get a token, log out of nothing, report success (proves credentials and clock).
- Tests: session cache and expiry, single-flight login, lockout protection, redaction, timeout = UNKNOWN_OUTCOME.
- Table `bse_rqst` in `surgamcapital-db`.
Exit: UAT login works from the running API; no order logic yet.

### Phase 2: Reference data and scheme master
- Fetch the BSE scheme master daily; add `schemes.bse_scheme_code`, minimums, cut-off, purchase/SIP flags; map to AMFI code/ISIN; unmatched schemes are flagged, not guessed.
- `codes.ts` tables loaded from BSE files; versioned.
- Existing fund screens keep working; purchase is blocked for a scheme with no BSE mapping.
Exit: a report of how many shelf schemes map to BSE codes, with the unmapped list.

### Phase 3: Investor registration (UCC, nominee, FATCA, AOF)
- Capture the missing profile data: occupation, income, birth place, structured address, tax-residency, CKYC no. (API fields + mobile "About you" step).
- `ucc.ts`, `nominee.ts`, `fatca.ts`, `files.ts`; table `bse_clients` (status NOT_REGISTERED → REGISTERED → ACTIVE | REJECTED); job to register or update.
- `ClientRegistrationProvider` interface; `requireExchangeClient` guard before orders and mandates.
Exit: a real UAT client registered end to end from the app, status visible, rejections shown in plain words.

### Phase 4: Lump-sum purchase and payment
- Order entry (SOAP) with `TransNo` per order, reconcile-before-resubmit on unknown outcome (a lump sum cannot be cancelled).
- Reorder the flow for BSE: **order first, payment second** (capability flag on the provider), Single Payment API (net banking / UPI), payment status poll.
- Order status + allotment polling feeding `applyAllotment` / `applyRejection`; scheme cut-off and NAV date.
- Mobile: payment page opened after the order, "payment pending" state.
Exit: a real UAT purchase placed from the app, paid, allotted and shown in the portfolio.

### Phase 5: Redemption
- Redemption entry with credit bank (`Param3`), redemption 2FA (`AWAITING_2FA` state, open BSE's page), redemption statement polling.
Exit: a UAT redemption confirmed and reflected in holdings.

### Phase 6: Mandates and SIPs
- Mandate registration, status polling, e-NACH auth URL, scan upload; status mapping (unknown status stays PENDING).
- Native XSIP register / cancel / pause (instalments only), child-order sync into `sip_instalments`; app screens hide step-up and resume if BSE cannot do them (per decisions).
Exit: a UAT mandate approved and an XSIP registered, with its child orders appearing in the app.

### Phase 7: Switch, STP, SWP and 2FA for subscriptions
Added when the INV-013 screens are built; reuses Phases 4-5 plumbing.

### Phase 8: Reconciliation and operations
- Daily reconciliation of BSE allotment and redemption statements against `transactions`; differences go to an ops list.
- Alerts: login failures, unmapped BSE messages, orders stuck beyond a threshold; status reaches investors within 1 hour of a BSE update (INT-001).
- Go-live checklist, switch from UAT to live base URL, runbook.

## 3. Order and dependencies

```
0 prerequisites → 1 foundation → 2 scheme master → 3 registration → 4 lump sum → 5 redemption
                                                          └────────→ 6 mandates + SIP
                                                  7 switch/STP/SWP, 8 reconciliation (after 4-6)
```
Phases 1 and 2 need only credentials and the scheme file. Phases 4-6 each need a registered UAT client from Phase 3.

## 4. Suggested starting point
**Phase 1** as soon as UAT credentials exist. Until then I can build Phase 1 against the documented formats and test the session, http and SOAP code with recorded responses, but nothing can be called "working on real data" until the UAT run passes.
