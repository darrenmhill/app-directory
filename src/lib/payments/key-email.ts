import type Mail from "nodemailer/lib/mailer";
import { appUrl, findApp } from "../apps";
import { sendEmail } from "../mail";
import { prisma } from "../prisma";

export interface KeyMail { appName: string; key: string; maxDevices: number; renewsAt: Date | null; portalUrl: string | null; supportUrl: string }
export type SendKey = (to: string, mail: KeyMail) => Promise<void>;

const longDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

export function keyEmail(m: KeyMail, address: { from: string; to: string }): Mail.Options {
  const paragraphs = [
    `Thank you for buying ${m.appName}. Your licence key is:`,
    m.key,
    `Open ${m.appName} and enter the key where it asks for your licence. It works on ${m.maxDevices} ${m.maxDevices === 1 ? "Mac" : "Macs"} at a time.`,
    m.renewsAt && `Your subscription renews on ${longDate.format(m.renewsAt)}.`,
    m.portalUrl && `To cancel the renewal, change your card or get your invoices:\n${m.portalUrl}`,
    `Help and support:\n${m.supportUrl}`,
  ];
  return {
    from: { name: "Inzite", address: address.from },
    to: address.to,
    subject: `Your ${m.appName} licence key`,
    text: paragraphs.filter(Boolean).join("\n\n"),
  };
}

export const mailKey: SendKey = (to, mail) => sendEmail((address) => keyEmail(mail, address), to);

/**
 * Sends a licence its key and records how that went. A failed email doesn't throw: the
 * key can't be read again, so the admin panel replaces it and sends the new one.
 */
export async function deliverKey(licenceId: string, key: string, send: SendKey): Promise<boolean> {
  const licence = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  const app = findApp(licence.app);
  try {
    if (!app) throw new Error("There is no such app");
    await send(licence.email, {
      appName: app.name,
      key,
      maxDevices: licence.maxDevices,
      renewsAt: licence.renewsAt,
      portalUrl: process.env.STRIPE_PORTAL_LOGIN_URL || null,
      supportUrl: `${appUrl(app)}/support`,
    });
  } catch (err) {
    const problem = (err instanceof Error && err.message) || "The email could not be sent";
    console.error(`[Licence] No key email for ${licenceId}:`, problem);
    await prisma.licence.update({ where: { id: licenceId }, data: { keyEmailedAt: null, keyEmailError: problem } });
    return false;
  }
  await prisma.licence.update({ where: { id: licenceId }, data: { keyEmailedAt: new Date(), keyEmailError: "" } });
  return true;
}
