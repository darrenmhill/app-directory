import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "crypto";

/**
 * What an app is told, signed so that nobody else can say it. The app holds only the
 * public half of the key. Times are in seconds since 1970.
 */
export interface Pass {
  v: 1;
  app: string;
  device: string;
  kind: "trial" | "licence";
  /** The end of the trial or of what was paid for. */
  until: number;
  /** The app must have asked again by then. Until then it works without the internet. */
  refresh: number;
  issued: number;
  /** Repeats what the app sent, so that an old answer can't be played back to it. */
  nonce: string;
  /** The end of the licence key. */
  key?: string;
  /** When a subscription renews (the end of the paid period). Only while renewal is on. */
  renews?: number;
}

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const cache = new Map<string, KeyObject>();

/** The public half that is built into the apps. Another private key would lock every customer out. */
export const TRUSTED_KEY = "9Ed9fbtoFnan8Ppl3TPr/DpdyOsTCEgUl6R0lzI3erE=";

/** LICENCE_PRIVATE_KEY: 32 random bytes in base64, made by `npm run licence-key`. */
export function signingKey(secret = process.env.LICENCE_PRIVATE_KEY): KeyObject {
  if (!secret) throw new Error("LICENCE_PRIVATE_KEY environment variable is required");
  let key = cache.get(secret);
  if (!key) {
    const seed = Buffer.from(secret, "base64");
    if (seed.length !== 32) throw new Error("LICENCE_PRIVATE_KEY must be 32 bytes in base64");
    key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
    cache.set(secret, key);
  }
  return key;
}

/** The 32 bytes to build into the apps, in base64. */
export function publicKey(key = signingKey()): string {
  return createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
}

export function seal(pass: Pass, key = signingKey()): string {
  const body = Buffer.from(JSON.stringify(pass)).toString("base64url");
  return `${body}.${sign(null, Buffer.from(body), key).toString("base64url")}`;
}

/** What was sealed here, or null. Whether it still counts is for the caller to judge. */
export function unseal(text: string, key = signingKey()): Pass | null {
  const [body, signature, ...rest] = text.split(".");
  if (!body || !signature || rest.length) return null;
  try {
    if (!verify(null, Buffer.from(body), createPublicKey(key), Buffer.from(signature, "base64url"))) return null;
    return JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return null;
  }
}
