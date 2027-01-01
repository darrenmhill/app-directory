import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { licenceApps } from "../src/lib/apps";
import { isThere } from "../src/lib/screenshot-source";
import { isPublicAddress, isValidPublicUrl } from "../src/lib/url-validation";
import { config, middleware } from "../src/middleware";
import { NextRequest } from "next/server";
import { jsonForScript } from "../src/lib/json-script";

test("every app has the pictures the home page shows", () => {
  for (const { slug } of licenceApps()) for (const file of ["icon.svg", "screenshot.jpg"]) assert.ok(existsSync(`public/apps/${slug}/${file}`), `${slug}/${file}`);
});

test("a page that isn't there is no subject for a picture", async () => {
  const anywhere = async () => true;
  const answers = (status: number) => (async () => new Response(null, { status })) as typeof fetch;
  assert.equal(await isThere("https://example.com", answers(200), anywhere), true);
  for (const status of [404, 410, 500, 503]) assert.equal(await isThere("https://example.com", answers(status), anywhere), false);
  // Some refuse programs but not browsers.
  assert.equal(await isThere("https://example.com", answers(403), anywhere), true);
  assert.equal(await isThere("https://example.com", (async () => { throw new Error("offline"); }) as typeof fetch, anywhere), false);
});

test("the server's own network isn't looked at, however its address is written", async () => {
  for (const url of ["http://[fd12::1]/", "http://[fe80::1]/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://localhost./", "http://a.localhost/", "http://127.0.0.2/", "http://0x7f.1/", "http://100.64.0.1/", "http://192.168.1.1/", "http://postgres.railway.internal./", "http://printer.local/", "ftp://example.com/", "http://web/"]) assert.equal(isValidPublicUrl(url), false, url);
  for (const url of ["https://example.com/", "http://8.8.8.8/", "https://[2606:4700::1111]/", "https://10.example.com/"]) assert.equal(isValidPublicUrl(url), true, url);
  assert.equal(await isPublicAddress("localhost"), false);
  let asked = false;
  assert.equal(await isThere("https://inside.example", (async () => ((asked = true), new Response())) as typeof fetch, async () => false), false);
  assert.equal(asked, false);
});

test("pages can't run text as code, and the admin's are never stored", () => {
  const get = (path: string) => middleware(new NextRequest(`https://apps.inzite.com${path}`, { headers: { cookie: "admin_session=x" } })).headers;
  assert.match(get("/").get("content-security-policy")!, /base-uri 'none'; object-src 'none'/);
  for (const path of ["/admin", "/admin/licences", "/api/admin/partners", "/admin/login"]) assert.equal(get(path).get("cache-control"), "private, no-store", path);
  assert.equal(get("/administer").get("cache-control"), null);
  assert.ok(!jsonForScript({ a: "</script><script>" }).includes("<"));
  assert.ok(!/__html: JSON\.stringify/.test(readFileSync("src/app/page.tsx", "utf8")));
});

test("only scripts this answer names can run, and each answer names another", () => {
  const policy = () => middleware(new NextRequest("https://apps.inzite.com/")).headers.get("content-security-policy")!;
  const script = policy().match(/script-src ([^;]+);/)![1];
  assert.match(script, /'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic'/);
  assert.ok(!script.includes("unsafe-inline"));
  assert.notEqual(policy(), policy());
});

test("uploads skip the gate that keeps bodies in memory, and nothing else does", () => {
  const gate = new RegExp(`^${config.matcher[0]}$`);
  for (const path of ["/api/admin/releases", "/api/admin/projects/abc/screenshot", "/logo.svg"]) assert.ok(!gate.test(path), path);
  for (const path of ["/", "/admin", "/api/admin/releases/abc", "/api/admin/projects/abc", "/api/admin/projects/abc/screenshot/x", "/api/admin/licences", "/api/admin/releasesx"]) assert.ok(gate.test(path), path);
});
