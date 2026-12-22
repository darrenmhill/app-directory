import { z } from "zod";
import { siteTitle } from "./site";

export const MAX_MESSAGE_LENGTH = 5000;

export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    // Control characters, such as line breaks, have no place in an email header
    .regex(/^[^\p{Cc}]+$/u),
  email: z.string().trim().max(254).pipe(z.email()),
  message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
});

export type ContactMessage = z.infer<typeof contactSchema>;

/**
 * The visitor goes in Reply-To, not From: mail claiming to be from their
 * address but sent by our server would be rejected as forged.
 */
export function contactEmail(
  { name, email, message }: ContactMessage,
  { from, to }: { from: string; to: string }
) {
  return {
    from: { name: siteTitle, address: from },
    to,
    replyTo: { name, address: email },
    subject: `Message from ${name} via ${siteTitle}`,
    text: `${message}\n\n--\n${name}\n${email}\nSent from the contact form on ${siteTitle}. Reply to this email to answer them.`,
  };
}
