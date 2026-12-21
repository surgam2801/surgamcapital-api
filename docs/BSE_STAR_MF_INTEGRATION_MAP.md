# BSE StAR MF: integration map for `surgamcapital-api` and `surgamcapital-mobile`

Status: **for review, nothing implemented.**
Sources: `APIFileStructure.pdf` (BSE StAR MF web services v3.5, Aug 2023); this repo at its current working tree; the mobile repo `surgamcapital-mobile`; the Surgam user stories (INT-001/002/003, INV-007, INV-012, INV-013, SVC-005).
Companion document: `C:\Vishal\mf-apps\BSE_StAR_MF_API_Implementation_Guide.md` (field-level detail of the BSE APIs).

Marks used below: **[fact]** read in the PDF or the code. **[inferred]** my reading, to confirm. **[gap]** something the app or API lacks today. **[ask BSE]** the PDF does not answer it.

---

## 1. Summary

1. The API already has the right seams: `ExchangeProvider`, `MandateProvider`, `PaymentProvider`, an order/payment/allotment state machine (`settlement.ts`), idempotent orders, background jobs with a lock, and a rule that **only `applyAllotment` changes holdings**. BSE plugs in behind those seams. [fact]
2. **The BSE flow differs from the flow the API assumes in four places.** These are the main design decisions to review:
   - **Client registration first.** BSE needs a registered client (UCC) before any order. The API has no UCC step. [fact]
   - **Order before payment.** The API collects money, then sends the order (`applyPaymentResult` → `submitQueued`). BSE takes the order first and the payment is made against the BSE order numbers afterwards. [fact]
   - **SIPs.** The API runs SIPs itself (`runDueSips` debits a mandate, then buys as a lump sum). BSE has native SIP/XSIP registration and creates the instalment orders itself. [fact]
   - **No callbacks.** BSE has no webhooks. Every status comes by polling. [fact: none appear in the PDF]
3. The mobile app needs **no new routes for the core flow**; it calls `/api/v1` only. It needs new input (occupation, income, address, FATCA), and web-view screens for the BSE pages (payment, e-NACH, 2FA). [fact + gap]
4. Biggest data gaps: structured address, FATCA fields, nominee PAN, BSE scheme codes (and the BSE scheme master), per-partner EUIN use, a BSE order reference generator.
5. **UPI AutoPay is not in the PDF.** BSE mandate types are `X` (XSIP), `I` (ISIP), `N` (net banking), `E` (e-mandate). UPI appears only as a payment mode for lump sums. The app offers "UPI AutoPay" for SIPs. [fact] Ask BSE before keeping that option.

Recommendation: keep it in this repo, as `server/bse/` (BSE client, no knowledge of our tables) plus `server/api/providers/bse.ts` (adapter to our interfaces). Reasons are in the earlier answer; short version: secrets, jobs, audit and the order state machine are all here.

---

## 2. Target architecture

```
mobile app ──HTTPS──▶ /api/v1/*  (unchanged routes)
                         │
              orders.ts / sips.ts / investors.ts / kyc.ts / portfolio.ts   (business rules, OTP, audit)
                         │ Providers interface (server/api/providers/types.ts)
              providers/bse.ts   ← adapter: our types ⇄ BSE types
                         │
                    server/bse/                       ← no imports from server/api
                      ├─ config.ts        base URLs (UAT/live), member/user/password/passkey, APIKEY
                      ├─ session.ts       getPassword per service, TTL cache, single-flight login
                      ├─ soap.ts          SOAP 1.2 + WS-Addressing envelopes (order entry, MFAPI, file upload)
                      ├─ json.ts          JSON calls (UCC, nominee, SIP/XSIP, STP, payment, 2FA, reports)
                      ├─ ucc.ts           131-field pipe encoder/validator + code tables
                      ├─ orders.ts, sip.ts, mandate.ts, payment.ts, reports.ts, twofa.ts, files.ts
                      ├─ codes.ts         tax status, account type, occupation, bank ids, error strings
                      └─ errors.ts        BSE message → our error/status mapping
```

- **Sessions:** order-entry token lives 1 hour, every other service 5 minutes. Cache per service, refresh at 80% of the lifetime, one login at a time (a new login invalidates the previous token). More than 5 wrong passwords locks the user, so **never retry a failed login in a loop**. [fact]
- **Credentials:** `BSE_MEMBER_CODE`, `BSE_USER_ID`, `BSE_PASSWORD`, `BSE_API_KEY`, `BSE_BASE_URL` in the environment. In production a missing value makes the provider answer 503, the same pattern `config.ts` already uses. The `APIKEY` printed in the PDF must not be committed.
- **Raw calls:** every request and response goes into an encrypted outbox table (see section 5) with a correlation id. This matches INT-001 ("requests and replies stored encrypted with a reference ID").
- **Unknown outcome:** if a call times out, record it as unknown, never resend with a new reference. `settlement.ts` already does this for orders (it re-queues under the same `orderNumber`); the BSE adapter must make that safe (see 3.4).

---

## 3. Mapping by journey

### 3.1 Sign-up, KYC and client registration (UCC)

| Step | Mobile | API today | BSE |
|---|---|---|---|
| PAN/Aadhaar/selfie | `onboarding_screen.dart` → `/onboarding/*` | `kyc.ts`, tables `kyc_applications`, `investor_profiles` | None. KYC stays with the KYC provider. BSE only records the KYC type and CKYC no. |
| **Register client** | none | **none** [gap] | `POST /StarMFCommonAPI/ClientMaster/Registration` (`RegnType=NEW`), pipe string of 131 fields |
| Update client | none | none | same endpoint, `MOD` |
| AOF image | none | selfie only | `UploadFile` (flag `UCC`), `<member><ucc><DDMMYYYY>.tiff`, before 4:30 pm on T |

**UCC field sourcing** (position numbers from the PDF):

| UCC field | Source today | Status |
|---|---|---|
| 1 Client code | **new**: generate and store (suggest `S` + zero-padded investor id, max 10 chars) | [gap] |
| 2-4 Name | `users.name` is one string. Split needed. | [gap] |
| 5 Tax status | `investor_profiles.tax_status` (`RESIDENT_INDIVIDUAL` → `01`, `MINOR` → `02`, `HUF` → `03`, `NRI` → NRE/NRO/other codes) | map; NRI needs more input |
| 6 Gender, 7 DOB | `investor_profiles.gender`, `date_of_birth` | OK |
| 8 Occupation | none | [gap] |
| 9 Holding | `folios.holding_mode` exists but nothing sets it for the investor. App is single-holder only | default `SI` |
| 22-29 PAN, exempt flags | `pan_number_encrypted` (decrypt at send time) | OK; exempt = N |
| 34 Client type | Physical (`P`) unless Surgam decides to use demat | **decision** |
| 42-46 Bank 1 | `bank_accounts`: account no. (encrypted), IFSC, type (`SAVINGS`→`SB`, `CURRENT`→`CB`, `NRE`→`NE`, `NRO`→`NO`), primary flag | OK; MICR optional. BSE allows up to 5 banks |
| 67 Cheque name | `users.name` | OK |
| 68 Dividend mode | constant (`02` direct credit) | choose |
| 69-75 Address | `IdentityDetails.address` is **one string** | [gap] need address lines, city, state code, pincode, country |
| 80 Email, 93 Mobile | `users.email`, `users.mobile` | email may be empty |
| 81 Communication mode | constant `E` | choose |
| 94-111 Nominees | `nominees` (name, relationship, DOB, %, minor flag, guardian name) | OK for name/%/DOB; **no nominee PAN** |
| 112-119 KYC type, CKYC no. | `kra_status` plus provider result; **CKYC number not stored** | [gap] |
| 126 Paperless | `Z` | constant |
| 129-130 Mobile/email declaration | `SE` (self) | constant |

New `investor_profiles` data (or a 1:1 table): occupation code, income slab, structured address (lines 1-3, city, state code, pincode, country), place and country of birth, tax-residency country, PEP flag (exists), source of wealth, CKYC number.

Rules to encode in a typed validator, never in string concatenation:
- Positions are fixed, so one missing `|` shifts everything after it. Build from a typed object, with a round-trip test that parses the pipe string back.
- Nominee 1 orders `minor flag` before `DOB`; nominees 2 and 3 order `DOB` before `minor flag`. Check this in UAT [inferred from the field table].
- IFSC mandatory when MICR is absent; account type must match tax status (see table in the guide).
- `Status` **0 = success**, 1 = failure. Keep `Remarks` verbatim for ops.

Nominee API (`/BSEMFWEBAPI/api/mfupload/Registation/w`): carries only opt-in/out (`Y`/`N`), authentication mode (`W` wet, `E` eSign, `O` OTP), nominee PANs (optional), and second/third holder contact declarations. Our single-holder app needs: `NominationOpt` from `nominee_opt_out_at`, `NominationAuthMode=O` [ask BSE whether OTP mode is available to Surgam and whether BSE's own nominee 2FA is mandatory; the PDF says members may take an exemption and use their own].
The **combined UCC + nominee** endpoint (`/BSEMFWEBAPI/api/ClientRegistration/Registration`) sends both in one call, so a new investor needs one registration call. Preferred.

FATCA: SOAP-pipe via `MFAPI` flag `01`, 75 fields. Needed before a client can transact [inferred from SEBI practice; the PDF only gives the upload format]. Needs the new data above plus source of wealth and tax-residency details.

**Where it plugs in:**
- New provider interface `ClientRegistrationProvider { register(investor), update(investor), registerNominee(...), uploadAof(...) }` (not in `types.ts` today).
- New state: `bse_clients.status`: `NOT_REGISTERED → REGISTERED → ACTIVE` (after FATCA/AOF ok) `| REJECTED`.
- Hook: KYC `complete()` in `kyc.ts` stays as is. A new step after KYC and after bank + nominee + FATCA answers are present calls `register`. `requireKyc` gains a sibling `requireExchangeClient` used by `preparePurchase`/`prepareRedemption` and mandate creation.
- Mobile: onboarding needs an extra "About you" step (occupation, income, birth place/country, tax-residency declaration, address confirmation). Today the screens stop after KYC details ([fact]: `onboarding_screen.dart` shows name, DOB, address only).

---

### 3.2 Bank accounts

| | Today | With BSE |
|---|---|---|
| Verify account | `BankProvider.verifyAccount` (penny drop, name match) | **Stays.** BSE has no penny drop. |
| Store | `bank_accounts` with encrypted number | Number is decrypted only to build the UCC bank slot and for redemption `Param3` |
| Add second bank after UCC exists | `POST /investors/me/bank-accounts` | `MOD` UCC call with the extra bank slot (up to 5), then mark `bse_synced_at` |
| Default bank | `is_primary` | UCC "default bank flag" |

Rule: BSE refuses payment from an account that is not registered on the UCC (`INVALID CLIENT ACCOUNT NUMBER`), which matches the user story on third-party payments (INT-002). So an account must be on the UCC before it can pay. [fact]

NRI and minor clients need a **cheque image** upload (`ImageUploadBase64`). The app has no flow for it. Defer NRI/minor (user stories already mark them Step 2).

---

### 3.3 Mandates (SIP auto-debit)

| | Today | BSE |
|---|---|---|
| Create | `POST /investors/me/mandates` → `MandateProvider.create` → row `PENDING/ACTIVE`, optional `authorisationUrl` | `MFAPI` flag `06` (SOAP): client, amount, type `X`/`I`/`N`/`E`, account no., type, IFSC, MICR, start/end date. Response holds the **BSE mandate id** |
| Authenticate | `authorisationUrl` | e-NACH: `EMandateAuthURL` returns the URL |
| Status | webhook `mandate.active/rejected/cancelled` | **poll** `MandateDetailsRequest` (UMRN, status, approval date) |
| Paper/scan | none | `UploadMandateScanFile` (TIFF b/w 200 DPI < 30 KB, or JPEG grey 100 DPI < 30 KB). File name = mandate id |
| Move SIP to another mandate | none | `MandateShift` |

Mapping:
- `mandates.provider_ref` ← BSE mandate id (`XSIP` ids are under 15 digits; `ISIP` ids start `BSE`).
- `mandates.umrn` ← `UMRNNo` from status.
- BSE status strings → ours: `APPROVED`, `APPROVED BY SPONSOR BANK` → `ACTIVE`; `REJECTED`, `INITIAL REJECTION`, `REJECTED BY SPONSOR BANK`, `REJECTION AT NPCI PRIOR TO DESTINATION BANK`, `RETURNED BY EXCHANGE` → `REJECTED`; `CANCELLED BY INVESTOR` → `CANCELLED`; others stay `PENDING`. Anything unknown stays `PENDING` and is logged for ops, never promoted to `ACTIVE` (same rule as the user stories).
- `mandates.mandate_type`: `E_NACH` → BSE `E`. `UPI_AUTOPAY` has **no BSE equivalent in this PDF**. [ask BSE]
- The mandate amount limit check in `preparePurchase` stays; the NPCI caps in `investors.ts` (₹1 lakh / ₹1 crore) should be confirmed against BSE/bank limits.

---

### 3.4 Orders: lump sum and redemption

**Current:** `POST /orders` (OTP confirmed) → `order_baskets` + `orders` (+ `payments` for a purchase) → `startPayment` → on success `applyPaymentResult` → `submitQueued` → `ExchangeProvider.submit` → `pollOrders` → `applyAllotment`.

**With BSE:** `orderEntryParam` (SOAP) must come first and returns a BSE order number; payment then runs against the order numbers.

| Our field | BSE field |
|---|---|
| (new) per-order `bse_trans_no` | `TransNo`: 19 chars, `YYYYMMDD<usercode>000001`, **unique per day even if rejected** [fact] |
| `orders.order_number` (`SC-ORD-…-1`) | not sent; we map `order_number ⇄ bse_trans_no` in the outbox |
| `schemes.bse_scheme_code` (**new**) | `SchemeCd` |
| `PURCHASE` / `REDEMPTION` | `BuySell` `P` / `R` |
| first purchase in this AMC / existing folio | `BuySellType` `FRESH` / `ADDITIONAL` (decide from `folios`) |
| `amount` or `units` | `OrderVal` or `Qty` (only one) ; `AllRedeem=Y` clears both |
| folio number | `FolioNo` (mandatory for physical redemption and physical ADDITIONAL purchase) |
| `bank_accounts` number | `Param3` for **redemption** (credit account); **mandatory** |
| KYC flag | `KYCStatus=Y` |
| partner `euin` / declaration | `EUIN`, `EUINVal` (Y when no EUIN, per SEBI; confirm) |
| partner `arn` | `Param1` (sub-broker ARN) [inferred] |
| `DPC` | `Y` for purchases |
| payment reference | `Param2` (PG reference) [inferred] |
| result `0` flag | success; `orders.exchange_ref_id` ← BSE order number |

Changes needed in `settlement.ts` (design, not code yet):
1. **Order of operations.** For BSE: `submitQueued` runs when the basket is placed (not after payment). Order status becomes `ACCEPTED` with `payment pending`. Then `startPayment` calls BSE Single Payment with the BSE order numbers of the basket. `applyPaymentResult` no longer triggers `submitQueued` for BSE purchases. Suggest a provider capability flag: `exchange.paysBeforeOrder: boolean`.
2. **Payment batching.** Single Payment takes many orders and **one total that must equal the sum of the order values**. Our `payments` row is per basket, which matches.
3. **Redemptions:** unchanged order (no payment). Physical redemptions need the **redemption 2FA** (OTP sent by the AMC to the mobile/email on record). Add order state `AWAITING_2FA` between `ACCEPTED` and allotment, with a screen that opens the returned `ReturnUrl`. [fact] Whether this is also needed for demat is n/a.
4. **Idempotency on unknown outcome.** If `orderEntryParam` times out, the order may exist at BSE. The adapter must reconcile before resubmitting: look up by date range / client in the Order Status report for the stored `TransNo`/internal ref, and only submit again if absent. Lump sum has **no modify/cancel**, so a duplicate cannot be undone. This is the highest-risk area.
5. **Cut-off and NAV date** come from the BSE scheme master and holiday calendar (SVC-005). Not in the PDF.

**Status polling → allotment:**
- `pollOrders` calls `exchange.status(order)`. For BSE use the Order Status report (per order via `OrderNo`, or a day range for all open orders, which is cheaper) for `VALID`/`INVALID` and the **Allotment Statement** for units/NAV/amount.
- Map to our `Allotment`: `folioNumber`←`Foliono`, `units`←`Allotted unit`, `nav`←`Allotted nav`, `amount`←`Allotment amt`, `tradeDate`←`Orderdate` [inferred, confirm which date is the NAV date], `sourceRef`←`Rtatransno` (fallback `Orderno`). `applyAllotment` is unchanged and still the only writer of `holdings`.
- `Order status = INVALID` + `Order remark` → `applyRejection`.
- Redemption statement for sells.
- Because BSE has no callbacks, the existing `webhooks.ts` is **not used for BSE** (it stays for the payment, KYC and SMS providers).

---

### 3.5 SIPs

| App action (`sips.ts`, mobile `sip_details_sheet.dart`) | Today | BSE option |
|---|---|---|
| Start | `recurring_plans` + local instalments + mandate debit through `PaymentProvider.collect(method=MANDATE)` | `POST /StarMFAPI/api/XSIP/XSIPRegistration` (mandate id required) → `XSIPRegId` |
| Run each month | `runDueSips` job | BSE generates the instalment orders; we read them with **Child Order** (`ChildOrderDetails`, by `RegnNo` and date) and by Order Status |
| Pause | `POST /sips/:id/pause` with `until` or `instalments` | `POST .../Pause/PauseSIP` — **by number of instalments only**; the `until` date option has no equivalent [fact] |
| Resume | `POST /sips/:id/resume` | **No resume call in the PDF** [gap/ask BSE] |
| Stop | `POST /sips/:id/stop` | `XSIPCancellation` |
| Annual step-up | `stepUpPct` | **No step-up field** in XSIP registration [fact]. Options: drop it for BSE, or cancel and re-register a larger XSIP each year (needs mandate headroom) |
| Frequency | `MONTHLY`, `QUARTERLY` | `MONTHLY`, `QUARTERLY`, `WEEKLY`, daily with end date |
| "Runs until stopped" (`totalInstalments: null`) | yes | `NoOfInstallment` is **mandatory** (int, up to 4 digits). Use a large number, or ask BSE for a permanent-SIP convention |
| First instalment | mandate debit on first date | `FirstOrderFlag` Y/N; if Y and SIP authentication is off, BSE returns a first-order number |
| SIP type | none | `SIPType/XSIPType` `01` regular (use this) |

**Decision:** use BSE's native XSIP (recommended) or keep our own scheduler and send each instalment as a lump sum.
- Native XSIP: BSE debits the mandate and schedules orders; we mirror them. Fewer moving parts and no custody of the debit timing. Loses step-up and resume-until-date; needs `sip_instalments` fed from child orders.
- Own scheduler: keeps step-up and pause-until, but each instalment is a lump sum buy that needs payment through BSE (mandate debit is not available for lump sums via the Single Payment API except as "OTM", `MandateID` marked "future use"). Not practical.

Changes: `recurring_plans` gains `bse_regn_no`, `bse_mandate_id`; a new job syncs child orders into `sip_instalments` (unique on `plan_id, due_on` already makes repeats safe); `runDueSips` is skipped for BSE-registered plans.

---

### 3.6 Switch, STP, SWP, redemption variants (INV-013 — no mobile screens yet)

- **Switch:** `switchOrderEntryParam` (SOAP): `FromSchemeCd`, `ToSchemeCd`, amount/units/all-units, folio. Response gives the switch-out order number (and switch-in id). Our `orders.order_type=SWITCH` and `transactions` types `SWITCH_IN/OUT` already exist.
- **STP:** JSON `starmfapi/api/stp/stpregistration` (`EXCH` or `AMC`, `NEW`/`CXL`). `recurring_plans.plan_type=STP` and `target_scheme_id` already exist.
- **SWP:** only the older `MFAPI` flags 08 (register) and 10 (cancel) [fact: not listed as deprecated]. `plan_type=SWP` exists.
- **Spread order:** `spreadOrderEntryParam` (purchase + scheduled redemption). No user story; skip.

---

### 3.7 Payments

- **API:** `PaymentProvider.collect({reference, amount, method: UPI | NET_BANKING | MANDATE, umrn})`, `status(reference)`; `payments.method`, `payment_url`.
- **BSE Single Payment API:** `DIRECT` (7 banks incl. HDFC, ICICI, SBI, Axis, Kotak, Yes, IndusInd) or `NODAL` (net banking, many banks), `UPI` (VPA id + bank id), `NEFT` (UTR). Needs the order numbers, the bank id, account number, IFSC, total, and a loopback URL.
- For `DIRECT/NODAL` the response is an **HTML page** from the bank, not a URL. The API must keep it and serve it to the app through a short-lived link (the mobile payment view already expects `payment.url`) [gap].
- **Status:** `MFAPI` flag 11 (`ClientCode|OrderNo|Segment=BSEMF`): "AWAITING FOR FUNDS CONFIRMATION", "APPROVED", "REJECTED", "PAYMENT NOT INITIATED". Map to `PENDING/SUCCESS/FAILED`; `pollPayments` already retries pending payments.
- `UPI`/`NET_BANKING` map directly. `MANDATE` is only for SIP instalments, which BSE debits by itself, so our `MandateProvider`-based collection goes away for BSE SIPs.
- Safety rule from the code ("amount must match") stays: the order total sent to BSE equals `payments.amount`.

---

### 3.8 Reports, holdings and statements

- Holdings stay computed from `transactions` (source `BSE`, `source_ref` = RTA transaction number). No change to `portfolio.ts`.
- Daily reconciliation job (new): pull Allotment and Redemption statements for the day and compare with our `transactions`; differences go to ops. Also catches orders placed outside the app (the schema allows `basket_id` null).
- Child-order sync for SIPs (3.5).
- Mandate status sync (3.3).

---

### 3.9 Two-factor authentication

| BSE | When | App |
|---|---|---|
| Subscription 2FA | purchase confirmation by the investor (OTP from the AMC/BSE page) | Webview/redirect with the returned page; result is a server-to-server post to our loopback URL (`status` digits `111`, `100`… per holder) |
| Redemption 2FA | every non-demat redemption | Same pattern; `PendingAuthOrder` count |
| Nominee 2FA | nominee registration | Optional if exempted |

Our own SMS OTP (`orders.ts`, `otp.ts`) is a consent to place the order; it does **not** replace BSE's AMC OTP. [ask BSE which are mandatory for Surgam]. If mandatory, both happen, and the order stays `AWAITING_2FA` until BSE posts back.

---

## 4. Mobile app impact

| Screen / area | Today | Change |
|---|---|---|
| Onboarding (`onboarding_screen.dart`) | PAN → Aadhaar OTP → selfie → submit | add "About you" (occupation, income, birthplace, tax-residency declaration, structured address) |
| Bank accounts (`bank_accounts_screen.dart`) | add + verify | none, plus status "registered with exchange" |
| Mandates (`mandates_screen.dart`) | UPI AutoPay / eNACH, `authorisationUrl` | remove UPI AutoPay unless BSE confirms; e-NACH opens the BSE URL; status refresh |
| Nominees (`nominees_screen.dart`) | name, relation, DOB, share, guardian | optional nominee PAN; auth mode wording |
| Invest (`invest_screen.dart`) | OTP → order → payment | payment step moves **after** order placement; webview for bank page; "payment pending" state |
| SIP details (`sip_details_sheet.dart`) | pause by date or count, resume, stop, step-up | pause by count only; resume hidden unless BSE confirms; step-up hidden for BSE plans |
| Redeem (`redeem_sheet.dart`) | amount / units / all | pick credit bank account (sent as `Param3`); open the AMC OTP page |
| Orders and portfolio | statuses `QUEUED…ALLOTTED` | add display states: "Awaiting payment", "Awaiting OTP from fund house" |
| New later | — | switch, STP, SWP screens (INV-013) |

The `/api/v1` response shapes (`views()` in `orders.ts`, `view()` in `sips.ts`) can keep their fields; the new states are new enum values, so the app's parsing of unknown statuses must be checked first (the app currently crashes on some empty lists, per the comment in `orders.ts`).

---

## 5. Data model changes (new migration in `surgamcapital-db`)

| Table | Change |
|---|---|
| `schemes` | `bse_scheme_code`, `bse_isin_map_checked_at`; fill `min_lumpsum_amount`, `min_sip_amount`, `cutoff_time`, `purchase_allowed`, `sip_allowed` from the **BSE scheme master** (live source, replaces the empty columns) |
| `investor_profiles` | occupation, income slab, place/country of birth, tax-residency country, source of wealth, CKYC number, address lines/city/state/pincode/country |
| new `bse_clients` | investor id, UCC, status, last registration payload hash, registered at, bank slots synced, FATCA done, AOF uploaded |
| `bank_accounts` | `bse_synced_at`, `bse_slot` |
| `mandates` | use `provider_ref` for BSE mandate id; add `bse_status_text`, `bse_checked_at` |
| `orders` | `bse_trans_no` (unique), `bse_order_no`, `payment_state` or a new `AWAITING_2FA` value in `exchange_status` |
| `recurring_plans` | `bse_regn_no`, `bse_mandate_id`, `bse_regn_type` |
| new `bse_requests` (outbox/audit) | id, kind, correlation id (`TransNo`/`IntRefNo`/`UniqueId`), request/response encrypted, status `SENT/OK/FAILED/UNKNOWN`, attempts, timestamps |
| new `bse_reference_data` (or files) | tax status, bank ids, state codes (versioned) |

Keep `transactions.source = 'BSE'`.

---

## 6. Jobs to add (in `jobs.ts` `runJobs`, same lock pattern)

| Job | Frequency | What |
|---|---|---|
| BSE client sync | on demand + every few minutes | register or update pending clients; upload AOF |
| Send orders | existing `submitQueued` | uses the BSE adapter; reconciles unknown outcomes first |
| Order status and allotment | every minute or two in market hours, then hourly | Order Status + Allotment for open orders |
| Payment status | existing `pollPayments` | flag 11 |
| Mandate status | every 15 minutes while any is pending | status API |
| Child orders | daily after the SIP date | sync instalments |
| Redemption 2FA pending | with order polling | `PendingAuthOrder` |
| Daily reconciliation | once after close | statements vs `transactions` |
| Scheme master refresh | daily | BSE scheme master → `schemes` |

Status must reach the investor within 1 hour of an exchange update (INT-001), so the allotment poll interval needs to stay well under that.

---

## 7. Provider interface changes (`providers/types.ts`)

- **New:** `ClientRegistrationProvider` (register/update client, nominee, AOF).
- **`ExchangeProvider`:** keep `submit/status`; add `placeSip/cancelSip/pauseSip`, `statusBatch(date range)`, `allotments(date range)`, `place2fa(order)`, and a `paysBeforeOrder` capability.
- **`MandateProvider`:** add `status(providerRef)`, `authUrl(providerRef)`, `cancel`, `shift`.
- **`PaymentProvider`:** `collect` must accept the BSE order numbers; add support for returning HTML or URL; keep `status(reference)`.
- The mock providers stay for development/test and must model the new order (order first, then payment) so tests exercise it. Per the project rule: mocks are for tests only; production must use live BSE (UAT first), never samples.

---

## 8. Suggested implementation phases

0. **Prerequisites:** BSE UAT credentials and member/user ids; get the **BSE scheme master**, the BSE file-structure PDF, mandate options (UPI AutoPay?), cut-off times, rate limits, and whether subscription/redemption 2FA is mandatory.
1. **Foundation:** `server/bse/` (config, sessions, SOAP/JSON clients), `bse_requests` outbox, scheme-code mapping + scheme master job, contract tests against UAT.
2. **Client:** data capture (mobile + API), UCC/nominee/FATCA/AOF, `bse_clients` status, `requireExchangeClient`.
3. **Lump sum:** order entry (new order-before-payment state machine), Single Payment, status/allotment polling, reconciliation of unknown outcomes.
4. **Mandate + XSIP:** mandate registration/status/e-NACH URL, XSIP register/cancel/pause, child-order sync.
5. **Redemption:** with 2FA, credit-bank selection.
6. **Switch, STP, SWP:** after user-story screens exist.
Each phase ends with a UAT run and a reconciliation report.

---

## 9. Decisions for you

1. Native XSIP (recommended) or self-run SIPs? This decides step-up, resume and pause behaviour.
2. Keep UPI AutoPay in the app? Needs BSE confirmation. Otherwise e-NACH only.
3. Physical (`P`) clients only, or demat too? Affects UCC and every order.
4. Is BSE's AMC/2FA OTP mandatory for Surgam, or do we take the exemption?
5. Surgam as member MFD (own ARN at BSE) and partners as sub-brokers (ARN in `Param1`), or another structure?
6. Do NRI, minor and joint holders go in phase 1? (user stories say Step 2; recommend no).
7. Who owns the BSE credentials and the UAT-to-live approval steps?

## 10. Risks

- **Duplicate orders** on timeouts (lump sum cannot be cancelled). Mitigation: outbox plus reconcile-before-resubmit.
- **Login lockout** after repeated failures; one shared login across servers invalidates tokens. Mitigation: single-flight session manager, alert on failures.
- **Positional UCC string** mistakes. Mitigation: typed encoder and parser tests, UAT fixtures.
- **PDF extraction may be wrong in tables** (goal types, tax status code tables, nominee field order). Verify against the original and UAT.
- **Doc is v3.5 (Aug 2023).** Ask BSE for the latest version, including any UPI AutoPay mandate API.
