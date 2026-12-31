import { apps } from "@/lib/apps";
import { releaseFile } from "@/lib/releases";

export const dynamic = "force-dynamic";

/** One address for good: always the newest version. */
export const GET = () => releaseFile(apps.inziteaudio.slug);
