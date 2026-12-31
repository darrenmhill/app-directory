type Result = { ok: true; body: unknown } | { ok: false; status: 400 | 413 | 415 };

/**
 * Reads a JSON body, giving up as soon as it passes maxBytes. Requiring the
 * JSON content type also stops plain HTML forms on other websites posting here.
 */
export async function readJson(request: Request, maxBytes: number): Promise<Result> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415 };
  }
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return { ok: false, status: 413 };
  }

  try {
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
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, status: 400 };
  }
}
