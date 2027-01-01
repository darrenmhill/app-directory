import { detectImageType, MAX_IMAGE_BYTES } from "./image-upload";
import { prisma } from "./prisma";
import { readCapped } from "./read-json";
import { captureUrl, isThere, type ScreenshotSettings } from "./screenshot-source";
import { isValidPublicUrl } from "./url-validation";

const TIMEOUT = 15000; // 15s per screenshot

const captureSelect = {
  id: true,
  productionUrl: true,
  screenshotUrl: true,
  screenshotManual: true,
} as const;

/**
 * Fetches a screenshot of a URL using Microlink and stores it in the database.
 */
export async function captureScreenshot(projectId: string, url: string): Promise<boolean> {
  if (!isValidPublicUrl(url)) {
    console.warn(`[SCREENSHOT] Blocked private/invalid URL for ${projectId}: ${url}`);
    return false;
  }

  if (!(await isThere(url))) {
    console.warn(`[SCREENSHOT] No page to capture for ${projectId}: ${url}`);
    return false;
  }

  try {
    const screenshotUrl = `https://api.microlink.io/?url=${encodeURIComponent(url)}&screenshot=true&meta=false&embed=screenshot.url`;

    const res = await fetch(screenshotUrl, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) {
      console.warn(`[SCREENSHOT] Microlink returned ${res.status} for ${projectId}`);
      return false;
    }

    const buffer = await readCapped(res, MAX_IMAGE_BYTES), type = buffer && detectImageType(buffer);
    if (!type) {
      console.warn(`[SCREENSHOT] Not an image, or too large, for ${projectId}`);
      return false;
    }

    if (buffer.length < 5000) {
      console.warn(`[SCREENSHOT] Image too small (${buffer.length}b) for ${projectId}`);
      return false;
    }

    // A capture takes several seconds. Only store it if this URL is still the
    // one to use, so it can't replace an image the admin added in the meantime.
    const { count } = await prisma.project.updateMany({
      where: {
        id: projectId,
        OR: [
          { screenshotUrl: url },
          { screenshotUrl: null, screenshotManual: false, productionUrl: url },
        ],
      },
      data: {
        screenshotData: new Uint8Array(buffer),
        screenshotMime: type,
        screenshotManual: false,
      },
    });
    if (count === 0) {
      console.log(`[SCREENSHOT] Discarded for ${projectId}: settings changed during capture`);
      return false;
    }

    console.log(`[SCREENSHOT] Captured for ${projectId} (${buffer.length}b)`);
    return true;
  } catch (err) {
    console.error(`[SCREENSHOT] Failed for ${projectId}:`, err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Captures screenshots for all projects that have a URL to capture
 * but no screenshot yet. Runs in parallel.
 */
export async function captureAllMissingScreenshots(): Promise<number> {
  const projects = await prisma.project.findMany({
    where: { screenshotData: null },
    select: captureSelect,
  });

  return captureMany(projects);
}

/**
 * Re-captures screenshots for ALL projects that have a URL to capture,
 * leaving images the admin added alone. Runs in parallel.
 */
export async function recaptureAllScreenshots(): Promise<number> {
  const projects = await prisma.project.findMany({
    select: captureSelect,
  });

  return captureMany(projects);
}

async function captureMany(
  projects: ({ id: string } & ScreenshotSettings)[]
): Promise<number> {
  const results = await Promise.allSettled(
    projects.map((p) => {
      const url = captureUrl(p);
      return url ? captureScreenshot(p.id, url) : Promise.resolve(false);
    })
  );

  return results.filter(
    (r) => r.status === "fulfilled" && r.value === true
  ).length;
}
