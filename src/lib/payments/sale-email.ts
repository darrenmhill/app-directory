// Tells the admin of a sale, by email to the contact address.
import { appUrl, type AppInfo } from "../apps";
import { prisma } from "../prisma";
import type { Mailer } from "./key-email";

export interface Sale { appName: string; email: string; amountPence: number; taxPence: number; currency: string; country: string; code: string | null; adminUrl: string }

export function saleEmail(s: Sale) {
  const money = (pence: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: s.currency }).format(pence / 100);
  const country = /^[A-Z]{2}$/.test(s.country) ? new Intl.DisplayNames("en-GB", { type: "region" }).of(s.country) : s.country;
  const isFree = s.amountPence === 0;
  return {
    subject: isFree ? `${s.appName}: a free licence was taken` : `${s.appName} sold for ${money(s.amountPence)}`,
    text: [
      `Buyer: ${s.email || "not known"}`,
      isFree ? "Paid: nothing" : `Paid: ${money(s.amountPence)}, of which ${money(s.taxPence)} is VAT`,
      country && `Country: ${country}`,
      s.code && `Code: ${s.code}`,
      `\nAll payments: ${s.adminUrl}`,
    ].filter(Boolean).join("\n"),
  };
}

/**
 * Nobody waits for it, and a failure changes nothing: the sale is in the admin panel. Stripe would
 * otherwise send its event again because of a slow mail server.
 */
export async function tellAdmin(app: AppInfo, invoiceId: string, send: Mailer): Promise<void> {
  const to = process.env.CONTACT_EMAIL;
  if (!to) return;
  try {
    const p = await prisma.payment.findUniqueOrThrow({ where: { stripeInvoiceId: invoiceId }, include: { partner: { select: { code: true, name: true } }, offer: { select: { code: true, note: true } } } });
    const code = p.partner ? `${p.partner.code}, ${p.partner.name}` : p.offer ? `${p.offer.code}, ${p.offer.note}` : null;
    await send(to, saleEmail({ appName: app.name, email: p.email, amountPence: p.amountPence, taxPence: p.taxPence, currency: p.currency, country: p.country, code, adminUrl: `${new URL(appUrl(app)).origin}/admin/payments` }));
  } catch (err) {
    console.error(`[Sale] ${invoiceId} is recorded, but not emailed:`, err instanceof Error ? err.message : err);
  }
}
