import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const b64url = (b: Buffer) => b.toString("base64url");
export const randomToken = (prefix: string, bytes = 32) => prefix + b64url(randomBytes(bytes));
export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Signs a small JSON payload (consent form state). */
export function sign(key: string, payload: object): string {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  return `${body}.${b64url(createHmac("sha256", key).update(body).digest())}`;
}

export function verify<T>(key: string, token: string): T | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = createHmac("sha256", key).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
