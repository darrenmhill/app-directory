import assert from "node:assert/strict";
import { test } from "node:test";
import { detectImageType, fitWithinPixels, pasteAction } from "../image-upload";

test("detects PNG, JPEG and WebP from their content", () => {
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectImageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1")), "image/webp");
});

test("rejects other content, including RIFF files that aren't WebP", () => {
  assert.equal(detectImageType(Buffer.from("RIFF\0\0\0\0WAVEfmt ", "latin1")), null);
  assert.equal(detectImageType(Buffer.from("<svg xmlns=")), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
});

test("keeps small images at their own size", () => {
  assert.deepEqual(fitWithinPixels(1200, 800, 6_000_000), { width: 1200, height: 800 });
});

test("shrinks by area, so a long page capture stays readable", () => {
  const { width, height } = fitWithinPixels(1200, 15000, 6_000_000);
  assert.ok(width * height <= 6_000_000);
  assert.ok(width > 600, `width ${width}`);
});

test("takes a pasted image, but leaves text pasted into a field alone", () => {
  assert.equal(pasteAction({ hasImage: true, hasText: false, inField: false }), "upload");
  assert.equal(pasteAction({ hasImage: true, hasText: false, inField: true }), "upload");
  assert.equal(pasteAction({ hasImage: true, hasText: true, inField: false }), "upload");
  assert.equal(pasteAction({ hasImage: true, hasText: true, inField: true }), "ignore");
  assert.equal(pasteAction({ hasImage: false, hasText: true, inField: true }), "ignore");
  assert.equal(pasteAction({ hasImage: false, hasText: true, inField: false }), "no-image");
});
