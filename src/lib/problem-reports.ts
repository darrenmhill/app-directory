// Problem reports that an app sends itself, with the technical details it put together.
import { z } from "zod";
import { prisma } from "./prisma";

/** As the privacy policy of the app says. The message itself stays. */
export const DETAILS_DAYS = 90;
export const MOST_DETAILS = 1_000_000;

const line = (most: number) => z.string().trim().max(most).regex(/^[^\p{Cc}]*$/u).default("");
export const reportSchema = z.object({
  app: z.string().max(60),
  email: z.union([z.literal(""), z.email().max(254)]).default(""),
  text: z.string().trim().min(3).max(5000),
  appVersion: line(40),
  system: line(80),
  // Postgres can't keep the character 0.
  details: z.string().max(MOST_DETAILS).transform((t) => t.replaceAll("\0", "")).default(""),
});
export type Report = z.infer<typeof reportSchema>;

export const deleteOldDetails = (now = new Date()) =>
  prisma.messageDetails.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DETAILS_DAYS * 86_400_000) } } });

export async function saveReport({ details, ...message }: Report, now = new Date()): Promise<void> {
  await deleteOldDetails(now);
  await prisma.message.create({
    data: { ...message, kind: "problem", ...(details ? { details: { create: { text: details, size: Buffer.byteLength(details), createdAt: now } } } : {}) },
  });
}
