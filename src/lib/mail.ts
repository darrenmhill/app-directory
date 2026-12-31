import nodemailer from "nodemailer";
import type { contactEmail } from "./contact";

/** Sends to CONTACT_EMAIL, which is where answers come from. */
export async function sendEmail(make: (address: { from: string; to: string }) => ReturnType<typeof contactEmail>) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, CONTACT_EMAIL } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !CONTACT_EMAIL) {
    throw new Error("the SMTP_* and CONTACT_EMAIL variables aren't all set");
  }

  const port = Number(SMTP_PORT) || 587;
  await nodemailer
    .createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      // Never send the password unencrypted, except to a test server on this machine
      requireTLS: SMTP_HOST !== "127.0.0.1",
      auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
    .sendMail(make({ from: SMTP_USER, to: CONTACT_EMAIL }));
}
