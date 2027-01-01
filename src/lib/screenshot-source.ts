import { isPublicAddress } from "./url-validation";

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

/** Whether there is a page to photograph, and not an error. Redirects aren't followed, as they could lead into the server's own network. */
export async function isThere(url: string, get: typeof fetch = fetch, isPublic = isPublicAddress): Promise<boolean> {
  try {
    if (!(await isPublic(new URL(url).hostname))) return false;
    const { status } = await get(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    return status < 500 && status !== 404 && status !== 410;
  } catch {
    return false;
  }
}
