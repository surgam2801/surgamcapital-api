import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, o: crypto.ScryptOptions) => Promise<Buffer>;

// OWASP's equivalent of N=2^17, p=1 that uses 32 MB per hash instead of 128 MB.
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 32, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split("$");
  if (scheme !== "scrypt") return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64"), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: COST.maxmem,
  });
  return crypto.timingSafeEqual(actual, expected);
}

/** AES-256-GCM. `context` ties the value to its use, so it cannot be moved to another column. */
export function encryptBytes(key: Buffer, data: Buffer, context: string): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export function decryptBytes(key: Buffer, data: Buffer, context: string): Buffer {
  if (data[0] !== 1) throw new Error("Unknown encryption version");
  const d = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(1, 13));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(data.subarray(13, 29));
  return Buffer.concat([d.update(data.subarray(29)), d.final()]);
}

export const encryptText = (key: Buffer, text: string, context: string) => encryptBytes(key, Buffer.from(text, "utf8"), context).toString("base64");
export const decryptText = (key: Buffer, text: string, context: string) => decryptBytes(key, Buffer.from(text, "base64"), context).toString("utf8");

/** For short values such as OTPs and PANs, where a plain hash could be reversed by trying them all. */
export const keyedHash = (key: Buffer, ...parts: string[]) => crypto.createHmac("sha256", key).update(JSON.stringify(parts)).digest("hex");
export const sha256 = (data: string | Buffer) => crypto.createHash("sha256").update(data).digest("hex");

export function sameText(a: string, b: string): boolean {
  const x = Buffer.from(sha256(a));
  return crypto.timingSafeEqual(x, Buffer.from(sha256(b)));
}

// No 0/O or 1/I, because people read these out over the phone.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const reference = (prefix: string, length = 8) => `${prefix}-${Array.from({ length }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("")}`;
export const randomToken = () => crypto.randomBytes(32).toString("base64url");
export const uuid = () => crypto.randomUUID();

export const maskMobile = (mobile: string) => `******${mobile.slice(-4)}`;
export const maskPan = (pan: string) => `******${pan.slice(-4)}`;
export const maskAccount = (last4: string) => `••${last4}`;

/** JSON with sorted keys, so equal requests always hash the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
