import { headers } from "next/headers";
import { appOnHost, type AppInfo } from ".";

/** What the addresses of an app's pages start with, where this visitor is. */
export async function basePath(app: AppInfo): Promise<string> {
  return appOnHost((await headers()).get("x-app-host"))?.slug === app.slug ? "" : `/apps/${app.slug}`;
}
