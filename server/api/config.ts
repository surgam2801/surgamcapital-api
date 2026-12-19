// Settings for the /api/v1 REST API. Anything that would be unsafe to guess in production is
// required there; development and test fall back to local defaults.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ApiConfig = {
  isLocal: boolean;
  databaseUrl: string;
  /** PEM bundle to verify the database's TLS certificate (for RDS, the AWS global bundle). */
  databaseCaFile: string | null;
  jwtKey: Uint8Array;
  encryptionKey: Buffer;
  hashKey: Buffer;
  trustProxy: number;
  publicBaseUrl: string;
  fileStoreDir: string;
  fixedOtp: string | null;
  jobsEnabled: boolean;
  jobIntervalMs: number;
  distributor: { name: string; arn: string };
  webhookSecrets: Record<string, string>;
};

const DATA_DIR = path.resolve(process.cwd(), ".data");

function localMasterSecret(): string {
  const file = path.join(DATA_DIR, "dev-api-secret");
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    const secret = crypto.randomBytes(32).toString("base64");
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, secret);
    return secret;
  }
}

/** Separate keys for separate jobs, all derived from one 32-byte master secret. */
function derive(master: Buffer, use: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), `surgam-api:${use}`, 32));
}

/** Throws with every missing setting, so a production deployment is fixed in one pass. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  // Local shortcuts need NODE_ENV to say so. An unset NODE_ENV is treated as production.
  const isLocal = env.NODE_ENV === "development" || env.NODE_ENV === "test";
  const problems: string[] = [];
  const need = (name: string) => {
    if (!env[name]) problems.push(`${name} is not set`);
    return env[name] ?? "";
  };

  const secretText = env.API_MASTER_SECRET || (isLocal ? localMasterSecret() : need("API_MASTER_SECRET"));
  const master = Buffer.from(secretText, "base64");
  if (secretText && master.length < 32) problems.push("API_MASTER_SECRET must be at least 32 bytes, base64 encoded");

  const databaseUrl = env.DATABASE_URL || (isLocal ? `pglite:${path.join(DATA_DIR, "pglite")}` : need("DATABASE_URL"));
  if (!isLocal && databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push("DATABASE_URL must be a postgres:// URL in production");
  const databaseCaFile = env.DATABASE_CA_FILE || null;

  const fixedOtp = env.DEV_FIXED_OTP || null;
  if (fixedOtp && !isLocal) problems.push("DEV_FIXED_OTP must not be set in production");
  if (fixedOtp && !/^\d{6}$/.test(fixedOtp)) problems.push("DEV_FIXED_OTP must be six digits");

  const distributor = {
    name: env.DISTRIBUTOR_NAME || (isLocal ? "Surgam Capital" : need("DISTRIBUTOR_NAME")),
    arn: env.DISTRIBUTOR_ARN || (isLocal ? "ARN-000000 (sample)" : need("DISTRIBUTOR_ARN")),
  };
  const publicBaseUrl = env.PUBLIC_BASE_URL || (isLocal ? `http://localhost:${env.PORT || 3000}` : need("PUBLIC_BASE_URL"));
  const fileStoreDir = env.FILE_STORE_DIR || (isLocal ? path.join(DATA_DIR, "files") : "");

  const webhookSecrets: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    const provider = /^WEBHOOK_SECRET_([A-Z0-9_]+)$/.exec(k)?.[1];
    if (provider && v) webhookSecrets[provider.toLowerCase()] = v;
  }

  if (problems.length) throw new Error(problems.join("; "));
  return {
    isLocal,
    databaseUrl,
    databaseCaFile,
    jwtKey: derive(master, "access-token"),
    encryptionKey: derive(master, "encryption"),
    hashKey: derive(master, "keyed-hash"),
    trustProxy: Number(env.TRUST_PROXY ?? 0) || 0,
    publicBaseUrl: publicBaseUrl.replace(/\/$/, ""),
    fileStoreDir,
    fixedOtp,
    jobsEnabled: env.RUN_JOBS ? env.RUN_JOBS === "true" : isLocal,
    jobIntervalMs: Number(env.JOB_INTERVAL_MS ?? (isLocal ? 10_000 : 60_000)),
    distributor,
    webhookSecrets,
  };
}
