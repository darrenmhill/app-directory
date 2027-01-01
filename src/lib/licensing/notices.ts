// What a customer is told when their key stops, comes back or is replaced. A notice names
// the key by its last characters only.
import { appUrl, findApp } from "@/lib/apps";
import { sendKeyLink, type Mailer } from "@/lib/payments/key-email";
import { prisma } from "@/lib/prisma";
import { LinkSecretError, reissue } from "./key-link";

const notices = {
  revoked: (app: string, keyEnd: string) => ({
    subject: `Your ${app} key has been stopped`,
    body: `Your ${app} key ending in ${keyEnd} has been stopped and no longer works. If you did not expect this, reply to this email.`,
  }),
  restored: (app: string, keyEnd: string) => ({
    subject: `Your ${app} key works again`,
    body: `Your ${app} key ending in ${keyEnd} works again.`,
  }),
  reissued: (app: string, keyEnd: string) => ({
    subject: `A new ${app} key was made`,
    body: `A new key was made for your ${app} licence. Your old key ending in ${keyEnd} no longer works.`,
  }),
};

/** Emails a notice and logs how that went. Never throws: what it tells of has happened either way. */
export async function notify(licenceId: string, kind: keyof typeof notices, keyEnd: string, send: Mailer): Promise<boolean> {
  try {
    const licence = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
    let error = "";
    try {
      const app = findApp(licence.app);
      if (!app) throw new Error("There is no such app");
      const { subject, body } = notices[kind](app.name, keyEnd);
      await send(licence.email, { subject, text: `${body}\n\nHelp: ${appUrl(app)}/support` });
    } catch (err) {
      error = (err instanceof Error && err.message) || "The email could not be sent";
      console.error(`[Licence] No ${kind} notice for ${licenceId}:`, error);
    }
    await prisma.licenceNotice.create({ data: { licenceId, kind, keyEnd, error, sentAt: error ? null : new Date() } });
    return !error;
  } catch (err) {
    console.error(`[Licence] The ${kind} notice for ${licenceId} was not logged:`, err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Revokes a licence, and tells the customer if this is what stopped the key.
 * `waitForEmail: false` answers while the email is still being sent.
 */
export async function revoke(licenceId: string, send: Mailer, data: { renewal?: "ended" } = {}, waitForEmail = true) {
  // Only one of two callers at once finds it not yet revoked, so only one tells.
  const { count } = await prisma.licence.updateMany({ where: { id: licenceId, isRevoked: false }, data: { ...data, isRevoked: true } });
  const { keyEnd } = await prisma.licence.update({ where: { id: licenceId }, data });
  if (!count) return;
  const told = notify(licenceId, "revoked", keyEnd, send);
  if (waitForEmail) await told;
}

export const NO_LINKS = "Key links are not set up (KEY_LINK_SECRET). The old key still works.";

/**
 * Replaces the key and emails a link to the new one. Gives the link too, for when
 * the email doesn't arrive. Null if no link can be made: then the key stays as it is and nothing is sent.
 */
export async function reissueAndSend(licenceId: string, send: Mailer): Promise<{ emailed: boolean; link: string } | null> {
  let made;
  try {
    made = await reissue(licenceId, new Date(), true);
  } catch (err) {
    if (!(err instanceof LinkSecretError)) throw err;
    console.error(`[Licence] No new key for ${licenceId}:`, err.message);
    return null;
  }
  const { token, oldKeyEnd } = made;
  const emailed = await sendKeyLink(licenceId, async () => token!, send);
  await notify(licenceId, "reissued", oldKeyEnd, send);
  const { app } = await prisma.licence.findUniqueOrThrow({ where: { id: licenceId } });
  return { emailed, link: `${appUrl(findApp(app)!)}/key/${token}` };
}
