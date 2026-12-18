// The only file the rest of the API imports from the BSE layer.
import { loadBseConfig, type BseConfig, type EnabledBseConfig } from "./config";
import { BseError } from "./errors";
import { createTransport, type Recorder, type Transport } from "./http";
import { createSandboxFetch } from "./sandbox";
import { createSessionManager, type SessionManager, type SoapService } from "./session";

export { BseError, type BseErrorKind } from "./errors";
export { loadBseConfig, type BseConfig } from "./config";
export { createSandboxFetch, type Sandbox } from "./sandbox";
export { bseReadiness, type ReadinessItem } from "./readiness";
export type { CallRecord, CallResult, Recorder } from "./http";

export type BseClient = {
  readonly config: EnabledBseConfig;
  readonly transport: Transport;
  readonly sessions: SessionManager;
  /** Logs in to a SOAP service and says when the session ends. Proves credentials, address and clock. */
  ping(service?: SoapService): Promise<{ service: SoapService; expiresAt: Date }>;
};

export type BseClientOptions = { config: BseConfig; recorder?: Recorder; fetch?: typeof fetch; now?: () => number };

/** Null when BSE is switched off, so callers can skip BSE work without a special case in every place. */
export function createBseClient(opts: BseClientOptions): BseClient | null {
  if (!opts.config.enabled) return null;
  const config = opts.config;
  const now = opts.now ?? Date.now;
  // The sandbox is a stand-in for the network only: everything above it is the code that runs live.
  const fetchImpl = opts.fetch ?? (config.mode === "sandbox" ? createSandboxFetch({ config, now }) : undefined);
  const transport = createTransport({ fetch: fetchImpl, timeoutMs: config.timeoutMs, recorder: opts.recorder, now });
  const sessions = createSessionManager({ config, transport, now });
  return {
    config,
    transport,
    sessions,
    async ping(service = "ORDER") {
      await sessions.token(service);
      const at = sessions.expiresAt(service);
      if (at === null) throw new BseError("BAD_RESPONSE", "Logged in but no session was kept.");
      return { service, expiresAt: new Date(at) };
    },
  };
}
