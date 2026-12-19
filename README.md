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
`drizzle/` is a copy of the schema from `surgamcapital-db`; keep the two in sync.

Payments are simulated and NFO listings are placeholders until a payment gateway, exchange
(BSE StAR MF / NSE NMF) and NFO feed are connected.

## Getting started

Needs Node 22.5 or later.

```bash
npm install
cp .env.example .env
npm run dev       # http://localhost:3000, health check at /api/health
npm test
npm run check     # type check
```

With no `DATABASE_URL`, development uses [PGlite](https://pglite.dev), a real Postgres engine running
inside Node, with its data in `.data/pglite`. Nothing to install; delete the folder to start again.

To use a real Postgres server instead (needs Docker):

```bash
npm run db:up     # Postgres 18 on localhost:5432 (docker-compose.yml)
# in .env: DATABASE_URL=postgres://surgam:surgam@localhost:5432/surgamcapital
npm run dev       # migrations run by themselves in development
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

## Mobile API (`server/api/`)

Replies are `{ success, message, data, timestamp }`, or `{ success: false, error: { code, message }, timestamp }`.

| Path under `/api/v1` | File | What it does |
| --- | --- | --- |
| `/auth` | `auth.ts`, `otp.ts` | Register, sign in, verification codes, token refresh, password reset |
| `/mutual-funds` | `funds.ts`, `fundData.ts` | Browse, search, compare, details, NAV history, returns |
| `/investors/me/watchlist` | `funds.ts` | Saved funds |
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
| `INVESTOR_JWT_SECRET`, `SMS_PROVIDER` | Web app | Used by the tRPC API |

If a required setting is missing, the server still starts, but `/api/v1` answers 503 and the log says what is missing.

## Database

PostgreSQL 18 (AWS RDS for PostgreSQL in Mumbai, `ap-south-1`, is the planned host). `drizzle/schema.ts`
describes 45 tables; enum columns are Postgres enum types and timestamps are `timestamptz` in UTC.
After changing the schema:

```bash
npm run db:generate -- --name what_changed   # writes the SQL in drizzle/migrations/
npm run db:migrate                           # applies it to DATABASE_URL
```

CI fails if the schema changes without a migration. `0000_postgres_baseline` replaced the old MySQL
migrations; no MySQL database was ever in production, so there is nothing to carry over.

Tests run on PGlite by default. To run them on a server:

```bash
# Every table in this database is dropped. Its name must contain "test".
TEST_DATABASE_URL=postgres://surgam:surgam@localhost:5432/surgam_test npm run test:pg
```

### Deploying

Run the migrations once per deploy, before the new server starts. The built migrator needs no dev
dependencies, only `dist/` and `drizzle/migrations/` next to it:

```bash
npm run build
DATABASE_URL=... DATABASE_CA_FILE=... npm run migrate:prod
```

The server never changes the schema by itself in production. Run `migrate:prod` as the schema owner
(`surgam_owner`) and the server as `surgam_app`, which can read and write rows but not change tables.
`surgamcapital-db` sets up those users and has the RDS notes.

## Build for production

```bash
npm run build
npm start
```
