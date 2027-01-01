// Codes from an authenticator app: RFC 6238, as every such app makes them (SHA-1, 30 seconds, 6 digits).
import { createHmac, randomBytes } from "node:crypto";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", STEP_MS = 30_000;

export function toBase32(bytes: Buffer): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{5}/g) ?? []).map((five) => LETTERS[parseInt(five, 2)]).join("");
}
function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => LETTERS.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((eight) => parseInt(eight, 2)));
}

export const newTotpSecret = () => toBase32(randomBytes(20));
export const totpLink = (secret: string, user: string) => `otpauth://totp/${encodeURIComponent(`Inzite admin:${user}`)}?secret=${secret}&issuer=${encodeURIComponent("Inzite admin")}`;

export function totpAt(secret: string, time: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / STEP_MS)));
  const hash = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Which 30 seconds the code is for, within one either side of now and later than `lastStep`; else null. */
export function verifyTotp(secret: string, code: string, now: number, lastStep: number): number | null {
  const typed = code.replace(/\s/g, ""), step = Math.floor(now / STEP_MS);
  if (!/^\d{6}$/.test(typed)) return null;
  return [step, step - 1, step + 1].find((s) => s > lastStep && totpAt(secret, s * STEP_MS) === typed) ?? null;
}
