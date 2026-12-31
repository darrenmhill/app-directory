import { NextRequest } from "next/server";
import { releaseFile } from "@/lib/releases";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; build: string }> }) {
  const { slug, build } = await params;
  if (!/^\d{1,9}$/.test(build)) return new Response("There is no such download.", { status: 404 });
  return releaseFile(slug, Number(build));
}
