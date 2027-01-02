import { NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/auth";
import { sendEmail } from "@/lib/mail";

/** One to ourselves, to see whether the mail server takes it. */
export async function POST() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    let sent = { from: "", to: "" };
    await sendEmail((address) => {
      sent = address;
      return { from: { name: "Inzite apps", address: address.from }, to: address.to, subject: "Test from apps.inzite.com", text: "Email works. Licence keys can be sent from the admin panel." };
    });
    return NextResponse.json(sent);
  } catch (e) {
    return NextResponse.json({ error: `Not sent: ${e instanceof Error ? e.message : "unknown reason"}` }, { status: 502 });
  }
}
