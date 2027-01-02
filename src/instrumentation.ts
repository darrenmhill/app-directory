// Called once when a Next.js server starts (node_modules/next/dist/docs/app/api-reference/file-conventions/instrumentation.md).

export async function register() {
  // Node only (these need the database), and never while `next build` prerenders or tests run.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build" || process.env.NODE_ENV === "test") return;
    const { startOutbox } = await import("./lib/plans/outbox");
    startOutbox();
    const { startRenewalPrices } = await import("./lib/payments/renewal-price");
    startRenewalPrices();
  }
}
