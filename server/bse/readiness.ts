// A plain list of what is still needed before the BSE layer can run against the real service.
// It reads only the environment and says whether each value is present, never what it is.
export type ReadinessItem = { item: string; status: "ready" | "missing" | "sandbox"; note: string };

const CREDENTIALS = [
  ["BSE_BASE_URL", "UAT address from BSE, then the live address at go-live"],
  ["BSE_MEMBER_CODE", "Member code BSE issued to Surgam Capital"],
  ["BSE_USER_ID", "Order-entry user id (member code + user number)"],
  ["BSE_PASSWORD", "Password for that user"],
  ["BSE_API_KEY", "APIKEY header value for the /StarMFAPI JSON services"],
] as const;

export function bseReadiness(env: Record<string, string | undefined>): ReadinessItem[] {
  const sandbox = env.BSE_ENABLED === "true" && env.BSE_MODE === "sandbox";
  const items: ReadinessItem[] = [
    { item: "BSE_ENABLED", status: env.BSE_ENABLED === "true" ? "ready" : "missing", note: env.BSE_ENABLED === "true" ? "BSE layer is on" : "Set BSE_ENABLED=true to turn the BSE layer on" },
  ];
  for (const [key, note] of CREDENTIALS) {
    items.push({ item: key, status: env[key]?.trim() ? "ready" : sandbox ? "sandbox" : "missing", note: env[key]?.trim() ? note : sandbox ? "Not needed: the sandbox supplies its own" : note });
  }
  items.push(
    { item: "Mode", status: sandbox ? "sandbox" : env.BSE_ENABLED === "true" ? "ready" : "missing", note: sandbox ? "SANDBOX: replies are produced locally in BSE's wire format. Nothing reaches BSE." : "Live: requests go to BSE_BASE_URL" },
    { item: "Scheme master file", status: env.BSE_SCHEME_MASTER_PATH?.trim() ? "ready" : "missing", note: "Download from BSE; needed from Phase 2 (BSE_SCHEME_MASTER_PATH)" },
    { item: "Distributor ARN", status: env.DISTRIBUTOR_ARN?.trim() ? "ready" : "missing", note: "Surgam's ARN, sent as the order's ARN field (DISTRIBUTOR_ARN)" },
    { item: "Decisions", status: "missing", note: "docs/BSE_DECISIONS.md: confirm the 7 assumed answers with Surgam" },
  );
  return items;
}
