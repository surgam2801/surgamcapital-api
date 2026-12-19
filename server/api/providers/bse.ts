// The BSE client for this server, created once and wired to our database. Null when BSE is off.
// Later phases add the adapters that implement the provider interfaces on top of this client.
import { createBseClient, loadBseConfig, type BseClient } from "../../bse";
import type { Deps } from "../deps";
import { bseRecorder } from "./bseRecorder";

const clients = new WeakMap<Deps["db"], BseClient | null>();

/** Reads BSE_* from the environment the first time it is asked, and fails loudly if it is half set. */
export function bseFor(deps: Deps, env: Record<string, string | undefined> = process.env): BseClient | null {
  if (!clients.has(deps.db)) {
    clients.set(deps.db, createBseClient({ config: loadBseConfig(env, { allowSandbox: deps.config.isLocal }), recorder: bseRecorder(deps), now: () => deps.now().getTime() }));
  }
  return clients.get(deps.db) ?? null;
}
