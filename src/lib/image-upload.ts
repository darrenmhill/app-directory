// Shared by the browser and the server, so keep this free of Node-only imports

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PIXELS = 6_000_000;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Identifies an allowed image from its content, ignoring any claimed type. */
export function detectImageType(bytes: Uint8Array): string | null {
  const hasBytes = (offset: number, expected: number[]) =>
    expected.every((byte, i) => bytes[offset + i] === byte);

  if (hasBytes(0, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (hasBytes(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF is also used by WAV and AVI, so check for the WEBP marker too
  if (hasBytes(0, [0x52, 0x49, 0x46, 0x46]) && hasBytes(8, [0x57, 0x45, 0x42, 0x50])) {
    return "image/webp";
  }
  return null;
}

/** Limits by area rather than width, so long page captures stay readable. */
export function fitWithinPixels(width: number, height: number, maxPixels: number) {
  const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

export function pasteAction({
  hasImage,
  hasText,
  inField,
}: {
  hasImage: boolean;
  hasText: boolean;
  inField: boolean;
}): "upload" | "ignore" | "no-image" {
  // Copying from a web page or document can include both; a field wants the text
  if (inField && (hasText || !hasImage)) return "ignore";
  return hasImage ? "upload" : "no-image";
}

/**
 * Browser only. Returns the file as it is when the server will accept it,
 * otherwise re-encodes it as a JPEG that fits the limits.
 */
export async function prepareImage(file: File): Promise<Blob> {
  if (IMAGE_TYPES.includes(file.type) && file.size <= MAX_IMAGE_BYTES) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn't read that file as an image. Use PNG, JPEG or WebP.");
  }

  const { width, height } = fitWithinPixels(bitmap.width, bitmap.height, MAX_PIXELS);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn't resize that image. Use one under 5MB.");
  context.fillStyle = "#fff"; // JPEG has no transparency
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.88)
  );
  if (!blob) throw new Error("Couldn't resize that image. Use one under 5MB.");
  return blob;
}
