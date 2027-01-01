import { LoginRateLimit } from "../login-rate-limit";

// On globalThis, as Next.js can load this module separately for each route.
const store = globalThis as unknown as { signInLimits?: Record<"password" | "code" | "passkey", LoginRateLimit> };
const fresh = () => ({ password: new LoginRateLimit(), code: new LoginRateLimit(), passkey: new LoginRateLimit() });

export const limits = {
  get password() { return (store.signInLimits ??= fresh()).password; },
  get code() { return (store.signInLimits ??= fresh()).code; },
  get passkey() { return (store.signInLimits ??= fresh()).passkey; },
  reset() { store.signInLimits = fresh(); },
};

/**
 * One try that isn't waited for, so that many sent at the same moment are counted one by one.
 * Answers whether it was right, or how many seconds the address is locked for.
 */
export function attempt(limit: LoginRateLimit, key: string, isRight: () => boolean): boolean | number {
  const locked = limit.retryAfter(key);
  if (locked > 0) return locked;
  // Counted first: if the check throws, that is a failure too.
  limit.recordFailure(key);
  if (!isRight()) return false;
  limit.clear(key);
  return true;
}
