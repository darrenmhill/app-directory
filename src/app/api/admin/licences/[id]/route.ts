import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdmin } from "@/lib/auth";
import { renew, replaceKey } from "@/lib/licensing";
import { actOnSubscription } from "@/lib/payments/admin";
import { stripeApi } from "@/lib/payments/stripe";
import { prisma } from "@/lib/prisma";

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("renew"), days: z.number().int().min(1).max(3660).optional() }),
  z.object({ action: z.literal("revoke") }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("new-key") }),
  z.object({ action: z.literal("stop-renewal") }),
  z.object({ action: z.literal("cancel-now") }),
  z.object({ action: z.literal("remove-device"), activation: z.string() }),
  z.object({
    action: z.literal("edit"),
    email: z.email().max(254).optional(),
    name: z.string().trim().max(120).optional(),
    maxDevices: z.number().int().min(1).max(50).optional(),
    note: z.string().max(2000).optional(),
  }),
]);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  if (!(await prisma.licence.findUnique({ where: { id }, select: { id: true } }))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const c = parsed.data;
  switch (c.action) {
    case "renew":
      await renew(id, c.days);
      break;
    case "revoke":
    case "restore":
      await prisma.licence.update({ where: { id }, data: { isRevoked: c.action === "revoke" } });
      break;
    case "stop-renewal":
    case "cancel-now":
      return actOnSubscription(id, c.action, stripeApi());
    case "new-key":
      return NextResponse.json({ ok: true, key: await replaceKey(id) });
    case "remove-device":
      await prisma.activation.deleteMany({ where: { id: c.activation, licenceId: id } });
      break;
    case "edit":
      await prisma.licence.update({ where: { id }, data: { email: c.email, name: c.name, maxDevices: c.maxDevices, note: c.note } });
  }
  return NextResponse.json({ ok: true });
}
