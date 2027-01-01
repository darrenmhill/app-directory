/** The body, or null as soon as it passes maxBytes. */
export async function readCapped(request: Request | Response, maxBytes: number): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;

  const chunks: Uint8Array[] = [];
  let size = 0;
  // The declared length can be missing or wrong, so count what arrives too
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

type Result = { ok: true; body: unknown } | { ok: false; status: 400 | 413 | 415 };

/**
 * Reads a JSON body, giving up as soon as it passes maxBytes. Requiring the
 * JSON content type also stops plain HTML forms on other websites posting here.
 */
export async function readJson(request: Request, maxBytes: number): Promise<Result> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415 };
  }
  try {
    const bytes = await readCapped(request, maxBytes);
    return bytes ? { ok: true, body: JSON.parse(bytes.toString("utf8")) } : { ok: false, status: 413 };
  } catch {
    return { ok: false, status: 400 };
  }
}
