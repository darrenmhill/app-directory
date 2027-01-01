/** Whether a browser sent this from a page of another website, to change something here. */
export function isFromAnotherSite(request: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return false;
  // Browsers always send Origin with these requests. It can be "null", which isn't a URL.
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host");
}
