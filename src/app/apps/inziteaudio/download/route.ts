import { NextResponse } from "next/server";
import { apps } from "@/lib/apps";

export const dynamic = "force-dynamic";

/** One address for good, wherever the newest file is kept. */
export function GET() {
  const address = process.env[apps.inziteaudio.downloadVariable];
  if (!address) return new NextResponse("The download isn't open yet.", { status: 404 });
  const response = new NextResponse(null, { status: 302, headers: { Location: address } });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
