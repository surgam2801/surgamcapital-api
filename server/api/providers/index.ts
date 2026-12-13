import fs from "node:fs/promises";
import path from "node:path";
import type { ApiConfig } from "../config";
import { encryptBytes } from "../crypto";
import { ApiError } from "../http";
import { mockProviders } from "./mock";
import type { FileStore, Providers } from "./types";

/** Every call fails, so a missing contract can never look like a successful check or payment. */
function unavailable(what: string): never {
  return new Proxy(
    {},
    {
      get: () => async () => {
        throw new ApiError(503, "PROVIDER_NOT_CONFIGURED", `${what} is not available yet. Please try again later.`);
      },
    },
  ) as never;
}

/** Encrypted files on a private disk. Replace with object storage when there is more than one server. */
function encryptedFolder(dir: string, key: Buffer): FileStore {
  const file = (k: string) => {
    if (!/^[a-z0-9-]+$/i.test(k)) throw new Error("Invalid file key");
    return path.join(dir, `${k}.enc`);
  };
  return {
    async put(k, data) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file(k), encryptBytes(key, data, `file:${k}`), { mode: 0o600 });
    },
    async remove(k) {
      await fs.rm(file(k), { force: true });
    },
  };
}

export function createProviders(config: ApiConfig): Providers {
  const files: FileStore = config.fileStoreDir ? encryptedFolder(config.fileStoreDir, config.encryptionKey) : unavailable("Photo upload");
  if (config.isLocal) return { ...mockProviders(), files };
  // Wire the real adapters in here as each provider is contracted.
  return {
    sms: unavailable("Sending verification codes"),
    kyc: unavailable("KYC verification"),
    bank: unavailable("Bank account verification"),
    mandate: unavailable("Setting up a bank mandate"),
    payment: unavailable("Payment"),
    exchange: unavailable("Placing orders with the exchange"),
    files,
  };
}
