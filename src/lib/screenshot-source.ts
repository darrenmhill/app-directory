export interface ScreenshotSettings {
  screenshotUrl: string | null;
  productionUrl: string | null;
  screenshotManual: boolean;
}

/**
 * The URL to capture a project's screenshot from, or null to leave it alone.
 * Order: screenshot URL, then the admin's own image, then the production URL.
 */
export function captureUrl(project: ScreenshotSettings): string | null {
  if (project.screenshotUrl) return project.screenshotUrl;
  if (project.screenshotManual) return null;
  return project.productionUrl || null;
}

/** Whether there is a page to photograph, and not an error. */
export async function isThere(url: string, get: typeof fetch = fetch): Promise<boolean> {
  try {
    const { status } = await get(url, { signal: AbortSignal.timeout(10_000) });
    return status < 500 && status !== 404 && status !== 410;
  } catch {
    return false;
  }
}
