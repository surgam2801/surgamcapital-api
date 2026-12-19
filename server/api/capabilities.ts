// What the connected exchange can and cannot do. The rules and screens ask this, never "which exchange
// is it", so the mock providers and a real exchange follow exactly the same code. A provider says only
// where it differs from the defaults; the defaults describe the mock.
import type { Deps } from "./deps";
import type { Providers } from "./providers/types";

export type MandateType = "UPI_AUTOPAY" | "E_NACH";

export type SipCapabilities = {
  /** Yearly increase of the instalment */
  stepUp: boolean;
  /** Pause until a chosen date */
  pauseUntilDate: boolean;
  /** Pause for a number of instalments */
  pauseByCount: boolean;
  /** Restart a paused SIP before it restarts by itself */
  resume: boolean;
};

export type Capabilities = {
  /** The investor must have filled in About you before any order. */
  requiresClientProfile: boolean;
  /** The order is sent first and paid for afterwards. */
  paymentAfterOrder: boolean;
  sip: SipCapabilities;
  mandateTypes: MandateType[];
};

export const DEFAULT_CAPABILITIES: Capabilities = {
  requiresClientProfile: false,
  paymentAfterOrder: false,
  sip: { stepUp: true, pauseUntilDate: true, pauseByCount: true, resume: true },
  mandateTypes: ["UPI_AUTOPAY", "E_NACH"],
};

/** What BSE StAR MF offers, from the web services spec v3.5 (see docs/BSE_STAR_MF_INTEGRATION_MAP.md). */
export const BSE_CAPABILITIES: Capabilities = {
  requiresClientProfile: true,
  paymentAfterOrder: true,
  sip: { stepUp: false, pauseUntilDate: false, pauseByCount: true, resume: false },
  mandateTypes: ["E_NACH"],
};

export type CapabilityOverrides = Partial<Omit<Capabilities, "sip">> & { sip?: Partial<SipCapabilities> };

export const withOverrides = (base: Capabilities, o: CapabilityOverrides = {}): Capabilities => ({ ...base, ...o, sip: { ...base.sip, ...o.sip } });

export function capabilitiesOf(deps: { providers: Pick<Providers, "exchange" | "mandate"> }): Capabilities {
  const { exchange, mandate } = deps.providers;
  return withOverrides(
    { ...DEFAULT_CAPABILITIES, paymentAfterOrder: exchange.paymentAfterOrder ?? false, mandateTypes: mandate.supportedTypes ? [...mandate.supportedTypes] : DEFAULT_CAPABILITIES.mandateTypes },
    exchange.capabilities,
  );
}

export type CapabilityDeps = Pick<Deps, "providers">;
