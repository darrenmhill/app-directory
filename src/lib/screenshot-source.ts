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
