import { verifyAdmin } from "@/lib/auth";
import { isFromAnotherSite } from "@/lib/same-site";
import { detectImageType, MAX_IMAGE_BYTES } from "@/lib/image-upload";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (isFromAnotherSite(request)) return NextResponse.json({ error: "CSRF validation failed" }, { status: 403 });
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("screenshot");
  } catch {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "File too large. Max 5MB" },
      { status: 400 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Validate actual file content, not client-provided MIME type
  const detectedMime = detectImageType(buffer);
  if (!detectedMime) {
    return NextResponse.json(
      { error: "Invalid file type. Allowed: PNG, JPEG, WebP" },
      { status: 400 }
    );
  }

  // A screenshot URL takes priority, so the next capture would replace this image
  const { count } = await prisma.project.updateMany({
    where: { id, screenshotUrl: null },
    data: {
      screenshotData: buffer,
      screenshotMime: detectedMime,
      screenshotManual: true,
    },
  });

  if (count === 0) {
    const exists = await prisma.project.count({ where: { id } });
    return exists
      ? NextResponse.json(
          { error: "This project uses a screenshot URL. Clear it to add your own image." },
          { status: 409 }
        )
      : NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (isFromAnotherSite(request)) return NextResponse.json({ error: "CSRF validation failed" }, { status: 403 });
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const { count } = await prisma.project.updateMany({
    where: { id },
    data: {
      screenshotData: null,
      screenshotMime: null,
      screenshotManual: false,
    },
  });

  if (count === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
