import { createHash, randomInt } from "crypto";

// Without letters and digits that look alike: 32 signs, 5 bits each.
const SIGNS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 100 random bits, such as IA-7K2MQ-XW9PR-4TBCD-HN6VE. */
export function makeKey(prefix: string): string {
  const group = () => Array.from({ length: 5 }, () => SIGNS[randomInt(SIGNS.length)]).join("");
  return [prefix, group(), group(), group(), group()].join("-");
}

/** As typed: any case, with or without spaces and dashes. */
export function tidyKey(key: string): string {
  return key.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashKey(key: string): string {
  return createHash("sha256").update(tidyKey(key)).digest("hex");
}
