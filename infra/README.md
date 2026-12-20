# Running the API on AWS Lambda

**Nothing has been deployed.** No AWS resources exist until Anshul says so; this folder is ready for that day.

`server/lambda.ts` has two entry points, both using the same app as `pnpm dev`:

| Handler | Trigger | Does |
| --- | --- | --- |
| `lambda.http` | API Gateway HTTP API, every path | The whole app: `/api/v1` (mobile and web REST), `/api/trpc`, `/api/health` |
| `lambda.jobs` | EventBridge schedules | `main` every 5 min, `returns` every 15 min, `fund-scores` hourly, `bse-ping` every 30 min |
| `lambda.jobs` | By hand, `{"job":"migrate"}` | Applies `drizzle/migrations` to the database, once per deploy |

The jobs take a database lock, so two runs of the same job never overlap.

## Before the first deploy

1. RDS PostgreSQL in ap-south-1, in private subnets (see the db repo's `docs/aws-rds.md`).
2. A NAT gateway for those subnets: the API calls AMFI, BSE and other outside services.
3. A Secrets Manager secret `surgam/dev/api` with `DATABASE_URL`, `API_MASTER_SECRET`, `DISTRIBUTOR_NAME`, `DISTRIBUTOR_ARN` (add others the API needs as they are switched on).
4. A security group for the Lambdas that the RDS security group allows on 5432.

## Deploy

```sh
pnpm build:lambda
cd infra
sam deploy --parameter-overrides "Stage=dev SecretName=surgam/dev/api SubnetIds=subnet-a,subnet-b SecurityGroupIds=sg-x"
aws lambda invoke --function-name surgam-jobs-dev --payload '{"job":"migrate"}' --cli-binary-format raw-in-base64-out out.json
```

Then point the apps at the `ApiUrl` output: `VITE_API_BASE_URL` for web, `API_BASE_URL` for mobile builds. From CI, deploy with GitHub OIDC rather than stored keys.

## Questionnaire version 2

The behaviour-based risk questionnaire is not switched on by a deploy. After migrating:

```sh
pnpm risk add-v2                                # adds it as a draft and prints its number
pnpm risk show <n>                              # review it
pnpm risk activate <n> --by "Full Name"         # puts it in use; saved profiles keep their version
```
