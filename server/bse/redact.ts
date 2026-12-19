// Removes secrets from anything that is stored or logged. The stored copy of a request is still
// encrypted, but a password or session token has no reason to be kept at all.
const SECRET_TAGS = ["Password", "PassKey", "Passkey", "EncryptedPassword", "getPasswordResult", "GetPasswordResult", "ResponseString", "APIKEY", "ApiKey"];
const MASK = "***";

export function redactText(text: string, extra: string[] = []): string {
  let out = text;
  for (const tag of SECRET_TAGS) {
    // XML: <bses:Password>value</bses:Password>
    out = out.replace(new RegExp(`(<(?:[\\w-]+:)?${tag}\\b[^>]*>)[\\s\\S]*?(</(?:[\\w-]+:)?${tag}>)`, "g"), `$1${MASK}$2`);
    // JSON: "Password":"value"
    out = out.replace(new RegExp(`("${tag}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, "gi"), `$1"${MASK}"`);
  }
  // Pipe results of a login: 100|token
  out = out.replace(/(^|>)(100\|)[^<\s|]+/g, `$1$2${MASK}`);
  for (const secret of extra) if (secret.length >= 4) out = out.split(secret).join(MASK);
  return out;
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /^(apikey|authorization)$/i.test(k) ? MASK : v]));
}
