const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;

let hasWarned = false;
/** The key for the check, or undefined where there is none. On the live site that is a mistake, and the forms are then open to bots. */
export function turnstileSecret(): string | undefined {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret && process.env.NODE_ENV === "production" && !hasWarned) {
    hasWarned = true;
    console.error("[SECURITY] TURNSTILE_SECRET_KEY isn't set, so the forms have no bot check.");
  }
  return secret;
}

/**
 * Asks Cloudflare whether this token came from a person passing the check on
 * the contact page. Throws if it can't say, including when our key is wrong.
 */
export async function passesTurnstile(
  token: unknown,
  secret: string,
  fetchFn: (url: string, init: RequestInit) => Promise<Response> = fetch
): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) return false;

  const res = await fetchFn(VERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret, response: token }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Turnstile returned ${res.status}`);

  const result = await res.json();
  const problem = result["error-codes"]?.find((code: string) =>
    ["missing-input-secret", "invalid-input-secret", "internal-error"].includes(code)
  );
  if (problem) throw new Error(`Turnstile: ${problem}`);
  return result.success === true;
}
