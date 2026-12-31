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

/** Revokes a licence, and tells the customer if this is what stopped the key. */
export async function revoke(licenceId: string, send: Mailer, data: { renewal?: "ended" } = {}) {
  // Only one of two callers at once finds it not yet revoked, so only one tells.
  const { count } = await prisma.licence.updateMany({ where: { id: licenceId, isRevoked: false }, data: { ...data, isRevoked: true } });
  const { keyEnd } = await prisma.licence.update({ where: { id: licenceId }, data });
  if (count) await notify(licenceId, "revoked", keyEnd, send);
}

/**
 * Replaces the key and emails a link to the new one. Says whether that link's email went.
 * If no link can be made, the key stays as it is and nothing is sent.
 */
export async function reissueAndSend(licenceId: string, send: Mailer): Promise<boolean> {
  let made;
  try {
    made = await reissue(licenceId, new Date(), true);
  } catch (err) {
    if (!(err instanceof LinkSecretError)) throw err;
    // Recorded as a failed delivery
    return sendKeyLink(licenceId, () => Promise.reject(err), send);
  }
  const { token, oldKeyEnd } = made;
  const emailed = await sendKeyLink(licenceId, async () => token!, send);
  await notify(licenceId, "reissued", oldKeyEnd, send);
  return emailed;
}
