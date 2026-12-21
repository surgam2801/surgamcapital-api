# Surgam Capital API

Backend API for Surgam Capital, built with Express, tRPC 11 and Drizzle ORM.

Two APIs run in one server:

| Path | For | Code | Stores data in |
| --- | --- | --- | --- |
| `/api/v1` (REST) | Mobile app (`surgamcapital-mobile`) | `server/api/` | PostgreSQL |
| `/api/trpc` (tRPC) | Web app | `server/mf/` | JSON file in `.data/` |

They share the fund list and NAV history, but not investors: an account made in one does not exist in the other.

## Mutual fund features (`server/mf/`)

| Module | What it does |
| --- | --- |
| `amfi.ts` | Scheme master and latest NAV from AMFI's public daily NAV file (Regular Growth plans), refreshed every 6 hours, cached in `.data/` |
| `history.ts` | NAV history by AMFI code (public mirror at api.mfapi.in), returns, rate-limited with backoff |
| `auth.ts` | Phone + OTP sign-in, signed bearer token. Dev mode (no `SMS_PROVIDER`) returns the OTP in the response |
| `store.ts` | Investors, orders, SIPs, goals. JSON file in `.data/` until the Postgres store is wired |
| `router.ts` | tRPC routers: `mf.*`, `investor.*`, `orders.*`, `goals.*` |

Shared maths and copy live in `shared/mf/` (also copied into the web app).
The database's tables belong to `surgamcapital-db`. `drizzle/schema.ts` only says which of its columns the code uses (see [Database](#database)).

Payments are simulated and NFO listings are placeholders until a payment gateway, exchange
(BSE StAR MF / NSE NMF) and NFO feed are connected.

## Getting started

Needs Node 22.5 or later, and a clone of `surgamcapital-db`, which holds the tables. It is found when it
is next to this folder, or in a folder of its own next to this folder's parent; otherwise set `DB_REPO_DIR`.

```bash
npm install
cp .env.example .env
npm run dev       # http://localhost:3000, health check at /api/health
npm run dev:mock  # the same server with sample investors
npm test
npm run check     # type check
```

To work with the shared sample data, create `surgam_dev` as described in `surgamcapital-db/postgres/README.md`
and put `DATABASE_URL=postgres://postgres@localhost:5432/surgam_dev` in `.env`.

With no `DATABASE_URL`, development uses [PGlite](https://pglite.dev), a real Postgres engine running
inside Node, with its data in `.data/pglite`. Nothing to install; delete the folder to start again.

To use a real Postgres server instead (needs Docker):

```bash
npm run db:up     # Postgres 18 on localhost:5432 (docker-compose.yml)
# in .env: DATABASE_URL=postgres://surgam:surgam@localhost:5432/surgamcapital
npm run dev       # an empty development database gets its tables from surgamcapital-db
npm run test:pg   # the tests on that server, in the surgam_test database
```

### Run the mobile app against it

```bash
flutter run \
  --dart-define=API_BASE_URL=http://localhost:3000 \
  --dart-define=AMFI_SAMPLE_MODE=false
```

On the Android emulator use `http://10.0.2.2:3000`. For Flutter web, add its address to `WEB_APP_ORIGINS`.
Verification codes are printed in the server console; set `DEV_FIXED_OTP` to always get the same one.

## Mock data or real data

| Command | Database | What is in it |
| --- | --- | --- |
| `npm run dev:mock` | `.data/pglite-mock`, or `MOCK_DATABASE_URL` | Sample investors, filled on first start (about a minute) |
| `npm run dev` | `.data/pglite`, or `DATABASE_URL` | What people enter. With `surgam_dev`, also the sample data of `surgamcapital-db` |

To switch, stop one command and start the other. The code, tables, API and payloads are the same; only
the database differs, so mock records cannot get into the real one. The mock code (`server/mock/`) is
not part of the production build.

Every mock password is `Surgam@Mock123` and every verification code is `123456`.

| Username | Use it to test |
| --- | --- |
| `priya.nair` | Everything: holdings, family, goals, SIPs (active, paused, stopped, with a failed instalment), orders in every state, switches, nominees, bank accounts, a pending mandate, watchlist, advisor chat |
| `rohan.nair` | Family view from the other side; ELSS units that are still locked in |
| `anita.nair` | KYC done but nothing else: empty portfolio, no bank account, no mandate |
| `new.investor` | KYC from the start |
| `kyc.review` | KYC under review |
| `kyc.rejected` | KYC rejected, and trying again |

- **Pending orders.** Priya has one order waiting for payment and two being processed. The background
  jobs finish them within seconds, as they would for real. `npm run dev:mock -- --hold` switches the
  jobs off, so they stay as they are. New orders then stay in progress too.
- **Fresh data.** Dates are counted back from the day the data was made. Run `npm run mock:reset` (with
  the server stopped) to start again. It clears only the mock database.
- **How it is made.** `seed.ts` moves a simulated clock through 39 months and calls the REST API as the
  app does, then runs the normal jobs. Units use the fund's real NAV of that day when the NAV history
  service answers, and made-up prices when it does not (the log says which funds).
- **Made-up fund details.** AMFI does not publish expense ratio, riskometer, AUM, minimums, benchmark,
  fund manager or exit load. Mock mode fills them for every fund with `details_source = 'MOCK'`. The
  **numbers are not real**. Names and texts say "sample", but the API does not yet flag the numbers.
- **Postgres server.** Set `MOCK_DATABASE_URL` to an empty Postgres database whose name contains "mock". Its
  tables are created at the first start. The user must be a superuser, because made-up history is written into
  tables that normally refuse changes.
- **An older `.data/pglite` or `.data/pglite-mock`** has this repository's former tables. The server says it does
  not match; delete the folder and start again.
- **Not filled:** compliance alerts, partner payouts, and Hindi or Marathi content. No app screen reads
  the first two.

Both modes use the stand-in providers below in development. Real SMS, KYC, payments and orders need
the provider contracts first.

## Mobile API (`server/api/`)

Replies are `{ success, message, data, timestamp }`, or `{ success: false, error: { code, message }, timestamp }`.

| Path under `/api/v1` | File | What it does |
| --- | --- | --- |
| `/auth` | `auth.ts`, `otp.ts` | Register, sign in, verification codes, token refresh, password reset |
| `/mutual-funds` | `funds.ts`, `fundData.ts` | Browse, search, compare, details, NAV history, returns |
| `/investors/me/watchlist` | `funds.ts` | Saved funds |
| `/investors/me/risk-profile` | `riskProfile.ts`, `riskRules.ts` | Risk questions (`/questions?lang=hi`), the resulting profile, and the model portfolio for each goal |
| `/onboarding` | `kyc.ts` | KYC application, Aadhaar code, selfie, submission |
| `/investors/me` | `investors.ts` | Profile, language and theme, bank accounts, mandates, nominees |
| `/invest`, `/orders` | `orders.ts` | Order options, order code, lump sum, SIP, redemption, order status |
| `/sips` | `sips.ts` | List, pause, resume, stop |
| `/portfolio` | `portfolio.ts` | Summary, holdings, performance, allocation, transactions |
| `/goals` | `goals.ts` | Goals and their plans |
| `/reports` | `reports.ts` | Tax report (CSV) through a link that works for 10 minutes |
| `/content`, `/assistant`, `/support` | `support.ts` | Articles, legal text, Sakhi, callbacks, advisor chat |
| `/webhooks` | `webhooks.ts` | Provider callbacks (signature format is at the top of the file) |

The mount points are in `server/api/index.ts`.

An order is only an instruction. Holdings are worked out from the `transactions` table, which is
written when the exchange allots units.

### Providers

In development and test, `providers/mock.ts` stands in for every outside service. In production each
one answers 503 `PROVIDER_NOT_CONFIGURED` until a real adapter is added in `providers/index.ts`.

| Provider | Mock behaviour |
| --- | --- |
| SMS | Prints the text in the console |
| KYC | Aadhaar code `123456`. PAN `ABCDE1234F` already has KYC. Others are approved about 10 seconds after submission |
| Bank check | Account numbers ending `0000` fail, `9999` have a different holder name |
| Mandate, payment | Succeed at once |
| Exchange | Allots at the latest NAV the next time the background jobs run |

### Background jobs

`jobs.ts` runs SIP instalments, payments, orders, KYC reviews, clean-up and stored fund returns. They
run by default in development. In production set `RUN_JOBS=true`; a lock in the database stops two
servers doing the same work.

Fund returns are worked out from NAV history and kept in `scheme_returns`, 20 funds a minute at most.
A new database takes about three hours to fill; until then a fund's returns are fetched when it is first viewed.

## Client risk profile and its rules

The questions, their answers and points, the tier bands, the model portfolio for each tier and years
left to a goal, and how many months a profile lasts are data, in five tables: `risk_questionnaires`,
`risk_questions`, `risk_answer_options`, `risk_tier_bands` and `risk_model_portfolios`. The app loads
the questions from the API in the investor's language (English, Hindi or Marathi; English when a
translation is missing), so the advisory team can change them without an app release.

The method stays in `server/api/riskRules.ts`: each section's points are added up, and the lower of
the two totals (capacity and tolerance) decides the tier.

Every change is a new version, and a version that has been in use is never edited or removed:
each saved profile is explained by the version it was answered under. A new database gets version 1
(`server/api/riskQuestionnaireV1.ts`) the first time the questions are asked for. To change the rules:

```bash
npm run risk -- list                                   # every version, and which one is in use
npm run risk -- show                                   # the version in use, with points, bands and portfolios
npm run risk -- copy                                   # makes a draft copy, say version 2
# edit version 2's rows in the five tables
npm run risk -- check 2                                # gaps in the bands or portfolios, broken questions
npm run risk -- activate 2 --by "Full Name"            # new profiles use it; the old version is retired
npm run risk -- delete 2                               # throws away a draft instead
```

`check` refuses a version whose bands leave a possible total without a tier, or overlap, or whose
model portfolios leave a gap in the years. Answers sent for a version that is no longer in use are
refused with `QUESTIONNAIRE_CHANGED`, and the app then loads the new questions.

## Fund scoring and the approved shelf

Every fund is scored against the others in its category, from live data. A background job makes a new
draft every week, and at once when new scoring rules are put in use; only a person can sign one off.

```bash
npm run shelf -- score                                # score from live data now (about 3 minutes)
npm run shelf -- facts facts.csv --as-of 2026-11-30   # load the numbers that have no live source
npm run shelf -- facts sample                         # or made-up ones, on the local database only (see below)
npm run shelf -- facts remove-sample                  # take the made-up ones out again
npm run shelf -- approve 3 --by "Full Name"           # sign off draft 3; lasts as long as the rules say (3 months)
npm run shelf -- show                                 # the shelf in use
npm run shelf -- score tests/api/fund-sheet.tsv       # score a sheet instead (this one is a sample)
```

### The scoring rules are data

The settings (shelf size, minimum score, minimum coverage, TER filter, how long a signed-off shelf lasts,
how old facts may be), the weights of each factor, the filter minimums, the categories that are scored with
their benchmark mix, and the index funds that stand in for index values are kept in five tables:
`fund_scoring_versions`, `fund_scoring_factors`, `fund_scoring_filters`, `fund_scoring_categories` and
`fund_scoring_indices`. The method stays in `server/api/fundScore.ts`: percentiles within a category, a
weighted score over the numbers we have, and filters a missing number cannot pass.

Every change is a new version. Each draft records the version it was scored under, and only a draft scored
under the version in use can be signed off. A new database gets version 1 (`server/api/scoringRulesV1.ts`)
the first time it is needed.

```bash
npm run shelf -- rules list                           # every version, and which one is in use
npm run shelf -- rules show                           # the version in use, in full
npm run shelf -- rules copy                           # makes a draft copy, say version 2
# edit version 2's rows in the five tables
npm run shelf -- rules check 2                        # weights that do not add up to 100, broken benchmarks...
npm run shelf -- rules activate 2 --by "Full Name"    # new drafts are scored under it
npm run shelf -- rules delete 2                       # throws away a draft instead
```

| Number | Source |
| --- | --- |
| Track record, consistency, Sortino, downside capture, information ratio | NAV history to the last complete month |
| TER | AMFI, daily figures |
| AUM | AMFI, average of the last published quarter |
| Benchmark | `benchmark_index_values`, once it has three years of index values. Until then, index funds stand in |
| Manager tenure, top-10 weight, credit quality, duration gap, style drift | `fund_facts`. **No free source**: load a sheet, or connect a data provider to the table |

- **Missing numbers** are never guessed. The fund gets a provisional score over the factors it has, if they
  make up the rules' minimum coverage (50% in version 1), and cannot go on the shelf. Until `fund_facts`
  is filled, no fund can. Facts older than the rules allow (120 days in version 1) count as missing.
- **A source that is down** stops the run. No draft is made from half the data, and the job tries again
  within the hour.
- **The facts sheet** is a CSV, or tab-separated text copied from a spreadsheet. Columns: `Fund name`,
  `SEBI category`, `AMFI code` (the Regular Growth plan), `Mgr tenure` (years), `Top-10 weight` (%),
  `Style drift` (Yes or No), and for debt funds `Credit quality` (% AAA or sovereign) and `Duration gap`
  (years outside the range the category allows, 0 when inside). Other columns are ignored.
- **Made-up facts, for development:** until a real sheet or a data provider fills `fund_facts`,
  `facts sample` gives every fund of the newest live draft made-up facts (`server/mock/fundFacts.ts`), so
  the shelf can be tried from start to finish. It refuses any database but the local PGlite one. Every draft
  scored with them says "MADE-UP SAMPLE facts" in its source, in the app too. A real sheet loaded later
  replaces them fund by fund; `facts remove-sample` takes out the rest.
- **Not scored:** any category not in `fund_scoring_categories`. Version 1 leaves out hybrid, index,
  sectoral and thematic funds.
- **Track record** starts in April 2006 at the earliest, and at the merger for a fund that got a new code.
- **Recommendations** must use `approvedShelf()` in `server/api/shelf.ts`. It is empty when no approval is
  in force. Nothing calls it yet.
- **In the app,** Profile > Fund scoring shows the newest run, from `GET /api/v1/fund-review`. This is
  temporary and for development only: release builds hide it and a production server does not have the
  address. It needs a staff sign-in before anybody else can use it.
- The script uses the development database. Elsewhere, set the environment and run `npx tsx server/shelf.ts`.

## Environment

| Name | Needed | Meaning |
| --- | --- | --- |
| `NODE_ENV` | Yes | `development` or `test` allow mocks and defaults. Anything else, or nothing, counts as production |
| `DATABASE_URL` | Production | `postgres://user:password@host:5432/surgamcapital` |
| `DATABASE_CA_FILE` | With RDS | PEM bundle that signs the server certificate (AWS RDS global bundle). Makes the connection TLS and verified |
| `DATABASE_POOL_MAX` | No | Connections per server, default 10 |
| `API_MASTER_SECRET` | Production | 32 random bytes or more, base64 (`openssl rand -base64 32`). Encrypts PAN and bank numbers. **Losing or changing it makes them unreadable** |
| `PUBLIC_BASE_URL` | Production | Public address of this server, used in report links |
| `DISTRIBUTOR_NAME`, `DISTRIBUTOR_ARN` | Production | Shown on the order screen |
| `FILE_STORE_DIR` | For selfies | Folder for encrypted KYC photos |
| `RUN_JOBS`, `JOB_INTERVAL_MS` | No | Background jobs |
| `TRUST_PROXY` | Behind a proxy | Number of proxies in front, so rate limits see the real address |
| `WEBHOOK_SECRET_<PROVIDER>` | Per provider | Turns on `/webhooks/<provider>` |
| `WEB_APP_ORIGINS` | No | Extra CORS origins, comma separated |
| `DEV_FIXED_OTP` | No | Six digits, never in production |
| `MOCK_DATABASE_URL` | No | Database for `npm run dev:mock`. All its tables are cleared |
| `INVESTOR_JWT_SECRET`, `SMS_PROVIDER` | Web app | Used by the tRPC API |

If a required setting is missing, the server still starts, but `/api/v1` answers 503 and the log says what is missing.

## Database

PostgreSQL 17 or later (AWS RDS for PostgreSQL in Mumbai, `ap-south-1`, is the planned host). **Every table is
created by the files in `surgamcapital-db/postgres`, never from here.** `drizzle/schema.ts` gives the 67 tables
the code uses readable names, and `drizzle/columns.ts` converts the few values that are stored differently (for
example risk levels and masked PANs).

To change a table: add a migration in `surgamcapital-db`, list it in its `postgres/create_tables.sql`, then change
`drizzle/schema.ts`. `tests/api/databaseMatch.test.ts` fails when the two repositories disagree.

At start-up the server compares the two. In development an empty database gets its tables; any other database that
misses something is refused, with the missing columns in the log. The API never changes existing tables.

Tests run on PGlite by default. To run them on a server:

```bash
# Every table in this database is dropped. Its name must contain "test".
TEST_DATABASE_URL=postgres://surgam:surgam@localhost:5432/surgam_test npm run test:pg
```

### Deploying

Create or change the tables first, from `surgamcapital-db`, as `surgam_owner` (its README has the order). Then start
the server as `surgam_app`, which can read and write rows but not change tables, confirmed transactions, the audit
trail or the history.

## Build for production

```bash
npm run build
npm start
```
