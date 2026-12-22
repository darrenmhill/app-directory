import assert from "node:assert/strict";
import { test } from "node:test";
import { captureUrl } from "../screenshot-source";

const S = "https://shot.example.com";
const P = "https://app.example.com";

test("the screenshot URL wins over everything", () => {
  assert.equal(captureUrl({ screenshotUrl: S, productionUrl: P, screenshotManual: false }), S);
  assert.equal(captureUrl({ screenshotUrl: S, productionUrl: P, screenshotManual: true }), S);
  assert.equal(captureUrl({ screenshotUrl: S, productionUrl: null, screenshotManual: false }), S);
});

test("the admin's own image is never captured over from the production URL", () => {
  assert.equal(captureUrl({ screenshotUrl: null, productionUrl: P, screenshotManual: true }), null);
});

test("the production URL is the fallback", () => {
  assert.equal(captureUrl({ screenshotUrl: null, productionUrl: P, screenshotManual: false }), P);
});

test("nothing to capture without a URL", () => {
  assert.equal(captureUrl({ screenshotUrl: null, productionUrl: null, screenshotManual: false }), null);
  assert.equal(captureUrl({ screenshotUrl: "", productionUrl: "", screenshotManual: false }), null);
});
