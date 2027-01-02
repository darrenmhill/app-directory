import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { partnerMetadata } from "../src/app/partner/metadata";

test("a partner's link has a preview of its own, which tells nobody whose it is", () => {
  const shown = JSON.stringify(partnerMetadata);
  const [image] = partnerMetadata.openGraph!.images as { url: string }[];
  assert.equal(image.url, "https://audio.inzite.com/apps/inziteaudio/share-partner.jpg");
  assert.ok(existsSync("public/apps/inziteaudio/share-partner.jpg"));
  assert.ok(shown.includes("Your InziteAudio partner page") && !shown.includes("directory") && !shown.includes("/partner/"));
  assert.deepEqual(partnerMetadata.robots, { index: false, follow: false });
});
