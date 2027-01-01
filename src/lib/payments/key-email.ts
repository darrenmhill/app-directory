// The email that gives a customer their licence. It carries a one-time link to the key, never the key.
import { appUrl, findApp } from "../apps";
import { makeLink } from "../licensing/key-link";
import { sendEmail } from "../mail";
import { prisma } from "../prisma";

export type Mailer = (to: string, mail: { subject: string; text: string }) => Promise<void>;
export type SendKey = Mailer;

/** The mailbox that sends may not be read, so replies are asked to go to the contact address. */
export const mailer: Mailer = (to, { subject, text }) =>
  sendEmail((address) => ({ from: { name: "Inzite", address: address.from }, to: address.to, replyTo: process.env.CONTACT_EMAIL, subject, text }), to);

export interface KeyMail { appName: string; link: string; maxDevices: number; renewsAt: Date | null; portalUrl: string | null; supportUrl: string }

const longDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

export function keyEmail(m: KeyMail) {
  const paragraphs = [
    `Your ${m.appName} licence is ready. Open this link to see your key. It works once, within 72 hours:`,
    m.link,
    `Open ${m.appName} and enter the key where it asks for your licence. It works on ${m.maxDevices} ${m.maxDevices === 1 ? "Mac" : "Macs"} at a time.`,
    m.renewsAt && `Your subscription renews on ${longDate.format(m.renewsAt)}.`,
    m.portalUrl && `To cancel the renewal, change your card or get your invoices:\n${m.portalUrl}`,
    `Help: ${m.supportUrl}`,
  ];
  return { subject: `Your ${m.appName} licence`, text: paragraphs.filter(Boolean).join("\n\n") };
}

/** Makes a delivery link for the key and emails it. See `sendKeyLink`. */
export function deliverKey(licenceId: string, key: string, send: SendKey): Promise<boolean> {
  return sendKeyLink(licenceId, () => makeLink(licenceId, "deliver", key), send);
}

/**
 * Sends a licence a link to its key and records how that went. A failed email doesn't throw:
 * the key can't be read again, so the admin panel replaces it and sends the new one.
 */
export async function sendKeyLink(licenceId: string, link: () => Promise<string>, send: SendKey): Promise<boolean> {
  const licence = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  const app = findApp(licence.app);
  try {
    if (!app) throw new Error("There is no such app");
    const token = await link();
    await send(licence.email, keyEmail({
      appName: app.name,
      link: `${appUrl(app)}/key/${token}`,
      maxDevices: licence.maxDevices,
      renewsAt: licence.renewal === "cancelling" || licence.renewal === "ended" ? null : licence.renewsAt,
      portalUrl: process.env.STRIPE_PORTAL_LOGIN_URL || null,
      supportUrl: `${appUrl(app)}/support`,
    }));
  } catch (err) {
    const problem = (err instanceof Error && err.message) || "The email could not be sent";
    console.error(`[Licence] No key email for ${licenceId}:`, problem);
    await prisma.licence.update({ where: { id: licenceId }, data: { keyEmailedAt: null, keyEmailError: problem } });
    return false;
  }
  await prisma.licence.update({ where: { id: licenceId }, data: { keyEmailedAt: new Date(), keyEmailError: "" } });
  return true;
}
