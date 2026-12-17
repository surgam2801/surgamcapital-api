// Everything the BSE layer needs from the environment, in one typed object.
// Nothing here is printed or logged: errors name a missing variable, never a value.
import { BseError } from "./errors";

export type BseConfig =
  | { enabled: false }
  | {
      enabled: true;
      /** Origin only, for example https://bsestarmfdemo.bseindia.com (UAT) or the live host. */
      baseUrl: string;
      memberCode: string;
      userId: string;
      password: string;
      /** Header value for the /StarMFAPI JSON services. */
      apiKey: string;
      timeoutMs: number;
    };

const REQUIRED = ["BSE_BASE_URL", "BSE_MEMBER_CODE", "BSE_USER_ID", "BSE_PASSWORD", "BSE_API_KEY"] as const;

/** BSE is off unless BSE_ENABLED=true. When it is on, every value must be present. */
export function loadBseConfig(env: Record<string, string | undefined>): BseConfig {
  if (env.BSE_ENABLED !== "true") return { enabled: false };
  const missing = REQUIRED.filter((k) => !env[k]?.trim());
  if (missing.length) throw new BseError("NOT_CONFIGURED", `BSE is enabled but these are not set: ${missing.join(", ")}`);
  let baseUrl: URL;
  try {
    baseUrl = new URL(env.BSE_BASE_URL!.trim());
  } catch {
    throw new BseError("NOT_CONFIGURED", "BSE_BASE_URL is not a valid address");
  }
  if (baseUrl.protocol !== "https:") throw new BseError("NOT_CONFIGURED", "BSE_BASE_URL must start with https://");
  const timeoutMs = Number(env.BSE_TIMEOUT_MS ?? 30_000);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) throw new BseError("NOT_CONFIGURED", "BSE_TIMEOUT_MS must be at least 1000");
  return {
    enabled: true,
    baseUrl: baseUrl.origin,
    memberCode: env.BSE_MEMBER_CODE!.trim(),
    userId: env.BSE_USER_ID!.trim(),
    password: env.BSE_PASSWORD!,
    apiKey: env.BSE_API_KEY!.trim(),
    timeoutMs,
  };
}

export type EnabledBseConfig = Extract<BseConfig, { enabled: true }>;
