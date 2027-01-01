import assert from "node:assert/strict";
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { after, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";

import { POST as signIn } from "../src/app/api/admin/login/route";
import { POST as signInCode } from "../src/app/api/admin/login/code/route";
import { POST as signInPasskey } from "../src/app/api/admin/login/passkey/route";
import { GET as overview, POST as change } from "../src/app/api/admin/security/route";
import { logout, verifyAdmin } from "../src/lib/auth";
import { limits } from "../src/lib/sign-in/limits";
import { totpAt, verifyTotp } from "../src/lib/sign-in/totp";
import { middleware } from "../src/middleware";
import { prisma } from "../src/lib/prisma";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must name a database that ends with _test");
Object.assign(process.env, { COOKIE_SECRET: "test-secret", ADMIN_USERNAME: "boss", ADMIN_PASSWORD: "right" });
const ORIGIN = "https://apps.inzite.com";

/** The browser's cookies. */
const jar = new Map<string, string>();
// eslint-disable-next-line @typescript-eslint/no-require-imports
mock.method(require("next/headers"), "cookies", async () => ({
  get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (name: string) => void jar.delete(name),
}));
mock.method(console, "warn", () => {});

beforeEach(async () => {
  jar.clear();
  limits.reset();
  delete process.env.ADMIN_TWO_STEP;
  await prisma.adminSignIn.deleteMany();
  await prisma.adminPasskey.deleteMany();
});
after(async () => {
  await prisma.adminSignIn.deleteMany();
  await prisma.adminPasskey.deleteMany();
  await prisma.$disconnect();
});

type Handler = (request: NextRequest) => Promise<Response>;
const call = async (handler: Handler, body: object, ip = "203.0.113.1") => {
  const response = await handler(new NextRequest(`${ORIGIN}/x`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip, origin: ORIGIN }, body: JSON.stringify(body) }));
  return [response.status, await response.json()] as [number, Record<string, never>];
};
const password = { username: "boss", password: "right" };
const act = (action: string, extra: object = {}) => call(change, { action, password: "right", ...extra });

/** A passkey as a Mac would make it: one key, and answers signed with it. */
class Passkey {
  readonly id = randomBytes(16);
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  private authData(attested: Buffer = Buffer.alloc(0), verified = true) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.counter);
    const flags = 0x01 | (verified ? 0x04 : 0) | (attested.length ? 0x40 : 0);
    return Buffer.concat([createHash("sha256").update("apps.inzite.com").digest(), Buffer.from([flags]), count, attested]);
  }
  private client(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }
  register(challenge: string, origin = ORIGIN) {
    const { x, y } = this.pair.publicKey.export({ format: "jwk" });
    const cose = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(x!, "base64url"), Buffer.from("225820", "hex"), Buffer.from(y!, "base64url")]);
    const data = this.authData(Buffer.concat([Buffer.alloc(16), Buffer.from([0, 16]), this.id, cose]));
    // CBOR: { fmt: "none", attStmt: {}, authData: <bytes> }
    const attestation = Buffer.concat([Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746158", "hex"), Buffer.from([data.length]), data]);
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: this.client("webauthn.create", challenge, origin).toString("base64url"), attestationObject: attestation.toString("base64url"), transports: ["internal"] } };
  }
  answer(challenge: string, { origin = ORIGIN, verified = true } = {}) {
    const data = this.authData(undefined, verified), client = this.client("webauthn.get", challenge, origin);
    const signature = createSign("sha256").update(Buffer.concat([data, createHash("sha256").update(client).digest()])).sign(this.pair.privateKey);
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: client.toString("base64url"), authenticatorData: data.toString("base64url"), signature: signature.toString("base64url") } };
  }
}
/** Signed in, with an authenticator app set up. Answers its secret. */
async function withApp() {
  await call(signIn, password);
  const [, { secret }] = await act("app-start");
  assert.equal((await act("app-finish", { code: totpAt(secret, Date.now() - 30_000) }))[0], 200);
  return secret as string;
}
async function withPasskey() {
  await call(signIn, password);
  const key = new Passkey(), [, { options }] = await act("passkey-start");
  const answer = await act("passkey-finish", { name: "MacBook", response: key.register((options as { challenge: string }).challenge) });
  assert.equal(answer[0], 200, JSON.stringify(answer[1]));
  return key;
}
const turnOn = async () => (await act("on"))[1].recoveryCodes as string[];

test("codes are as RFC 6238 says", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.deepEqual([59, 1111111109, 1234567890, 20000000000].map((s) => totpAt(secret, s * 1000)), ["287082", "081804", "005924", "353130"]);
  const now = 1234567890_000, step = Math.floor(now / 30_000);
  assert.equal(verifyTotp(secret, "005 924", now, 0), step);
  assert.equal(verifyTotp(secret, totpAt(secret, now - 30_000), now, 0), step - 1);
  assert.equal(verifyTotp(secret, totpAt(secret, now - 90_000), now, 0), null);
  assert.equal(verifyTotp(secret, "005924", now, step), null, "not twice");
  for (const bad of ["", "00592", "abcdef", "0059245"]) assert.equal(verifyTotp(secret, bad, now, 0), null);
});

test("off, as it is at first, the password is enough", async () => {
  assert.deepEqual(await call(signIn, { ...password, password: "wrong" }), [401, { error: "Invalid credentials" }]);
  assert.equal(await verifyAdmin(), false);
  assert.deepEqual(await call(signIn, password), [200, { ok: true }]);
  assert.equal(await verifyAdmin(), true);
});

test("set up but off, still the password, and no passkey instead of it", async () => {
  await withPasskey();
  jar.clear();
  assert.equal((await call(signInPasskey, {}))[0], 404);
  assert.deepEqual(await call(signIn, password), [200, { ok: true }]);
});

test("nothing is shown or changed without a session, or without the password again", async () => {
  assert.equal((await overview()).status, 401);
  for (const action of ["app-start", "passkey-start", "on", "off", "sign-out-everywhere"]) assert.equal((await act(action))[0], 401, action);
  await call(signIn, password);
  assert.equal((await act("app-start", { password: "wrong" }))[0], 403);
  const told = await (await overview()).json();
  assert.deepEqual([told.isOn, told.hasApp, told.passkeys, told.recoveryLeft], [false, false, [], 0]);
});

test("it can't be switched on before there is a second step", async () => {
  await call(signIn, password);
  assert.equal((await act("on"))[0], 409);
  await act("app-start");
  assert.equal((await act("on"))[0], 409, "an app that never gave a code");
  assert.equal((await act("app-finish", { code: "000000" }))[0], 400);
});

test("on, the password asks for a code, which works once", async () => {
  const secret = await withApp();
  assert.equal((await turnOn()).length, 10);
  jar.clear();
  const code = totpAt(secret, Date.now());
  assert.equal((await call(signInCode, { code }))[0], 401, "no password first");
  assert.deepEqual(await call(signIn, password), [200, { step: "code" }]);
  assert.equal(await verifyAdmin(), false);
  assert.equal((await call(signInCode, { code: "000000" }))[0], 401);
  assert.deepEqual(await call(signInCode, { code }), [200, { ok: true }]);
  assert.equal(await verifyAdmin(), true);
  jar.clear();
  await call(signIn, password);
  assert.equal((await call(signInCode, { code }))[0], 401);
});

test("the secret isn't kept as it is", async () => {
  const secret = await withApp(), { totpSecret } = await prisma.adminSignIn.findUniqueOrThrow({ where: { id: "admin" } });
  assert.ok(totpSecret && !totpSecret.includes(secret));
});

test("a recovery code works once, however it is typed", async () => {
  await withApp();
  const [first] = await turnOn();
  for (const expected of [200, 401]) {
    jar.clear();
    await call(signIn, password);
    assert.equal((await call(signInCode, { code: ` ${first.toLowerCase().replace("-", "")} ` }))[0], expected);
  }
  assert.equal((await prisma.adminSignIn.findFirstOrThrow()).recoveryCodes.length, 9);
});

test("on, a passkey signs in by itself, once for each question", async () => {
  const key = await withPasskey();
  await turnOn();
  jar.clear();
  const [, { options }] = await call(signInPasskey, {}), answer = key.answer((options as { challenge: string }).challenge), ticket = new Map(jar);
  assert.deepEqual(await call(signInPasskey, { response: answer }), [200, { ok: true }]);
  assert.equal(await verifyAdmin(), true);
  jar.clear();
  for (const [k, v] of ticket) jar.set(k, v);
  assert.equal((await call(signInPasskey, { response: answer }))[0], 401, "the same answer again");
});

test("a passkey's answer must be from this site, for this question, from a known key, with a finger or PIN", async () => {
  const key = await withPasskey();
  await turnOn();
  const ask = async () => (jar.clear(), limits.reset(), ((await call(signInPasskey, {}))[1].options as { challenge: string }).challenge);
  const tries: ((c: string) => object)[] = [
    (c) => key.answer(c, { origin: "https://evil.example" }),
    () => key.answer(randomBytes(32).toString("base64url")),
    (c) => new Passkey().answer(c),
    (c) => key.answer(c, { verified: false }),
    () => ({ id: "x" }),
  ];
  for (const [i, make] of tries.entries()) assert.equal((await call(signInPasskey, { response: make(await ask()) }))[0], 401, String(i));
  assert.equal(await verifyAdmin(), false);
});

test("wrong codes lock, from however many addresses", async () => {
  await withApp();
  await turnOn();
  await call(signIn, password);
  for (let i = 0; i < 20; i++) await call(signInCode, { code: "000000" }, `203.0.113.${i + 2}`);
  assert.equal((await call(signInCode, { code: "000000" }, "198.51.100.1"))[0], 429);
});

test("many wrong passwords at the same moment are still counted one by one", async () => {
  const all = await Promise.all(Array.from({ length: 100 }, () => call(signIn, { ...password, password: "wrong" })));
  assert.equal(all.filter(([status]) => status === 401).length, 5);
});

test("switching on or signing out everywhere ends the other sessions, not this one", async () => {
  await withApp();
  const old = new Map(jar);
  await new Promise((done) => setTimeout(done, 5));
  await turnOn();
  assert.equal(await verifyAdmin(), true);
  jar.clear();
  for (const [k, v] of old) jar.set(k, v);
  assert.equal(await verifyAdmin(), false);
});

test("the last second step can't be removed while it is on, and it can be switched off", async () => {
  const key = await withPasskey(), id = key.id.toString("base64url");
  await turnOn();
  assert.equal((await act("passkey-remove", { id }))[0], 409);
  assert.equal((await act("off"))[0], 200);
  assert.equal((await act("passkey-remove", { id }))[0], 200);
  assert.equal(await prisma.adminPasskey.count(), 0);
});

test("the owner of the server can switch it off there", async () => {
  await withApp();
  await turnOn();
  jar.clear();
  process.env.ADMIN_TWO_STEP = "off";
  assert.deepEqual(await call(signIn, password), [200, { ok: true }]);
});

test("logging out ends that session only, for good", async () => {
  await call(signIn, password);
  const copied = new Map(jar);
  await logout();
  for (const [k, v] of copied) jar.set(k, v);
  assert.equal(await verifyAdmin(), false);
  await call(signIn, password);
  assert.equal(await verifyAdmin(), true);
});

test("changing the password ends every session", async () => {
  await call(signIn, password);
  process.env.ADMIN_PASSWORD = "new";
  assert.equal(await verifyAdmin(), false);
  process.env.ADMIN_PASSWORD = "right";
});

test("the sign-in steps can be reached without a session, and nothing else under admin", () => {
  const status = (path: string) => middleware(new NextRequest(`${ORIGIN}${path}`, { method: "POST" })).status;
  assert.deepEqual(["/api/admin/login", "/api/admin/login/code", "/api/admin/login/passkey", "/api/admin/security", "/api/admin/loginx", "/api/admin/login/other"].map(status), [200, 200, 200, 401, 401, 401]);
});

test("after many wrong passwords from anywhere, a person has to show they are one", async () => {
  process.env.TURNSTILE_SECRET_KEY = "secret";
  process.env.TURNSTILE_SITE_KEY = "site";
  const asked = mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => Response.json({ success: JSON.parse(String(init.body)).response === "person" }));
  try {
    const wrong = await Promise.all(Array.from({ length: 60 }, (_, i) => call(signIn, { ...password, password: "wrong" }, `198.51.100.${i}`)));
    assert.equal(wrong.filter(([status]) => status === 401).length, 30);
    assert.equal(asked.mock.callCount(), 0);
    assert.deepEqual(await call(signIn, password, "203.0.113.200"), [403, { error: "Please pass the check below, then sign in again.", siteKey: "site" }]);
    assert.equal((await call(signIn, { ...password, turnstileToken: "robot" }, "203.0.113.200"))[0], 403);
    assert.deepEqual(await call(signIn, { ...password, turnstileToken: "person" }, "203.0.113.200"), [200, { ok: true }]);
  } finally {
    asked.mock.restore();
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.TURNSTILE_SITE_KEY;
  }
});

test("with another server secret an old authenticator app is refused, not a fault", async () => {
  const secret = await withApp();
  await turnOn();
  jar.clear();
  const told = mock.method(console, "error", () => {});
  process.env.COOKIE_SECRET = "another";
  await call(signIn, password);
  assert.equal((await call(signInCode, { code: totpAt(secret, Date.now()) }))[0], 401);
  assert.equal(told.mock.callCount(), 1);
  process.env.COOKIE_SECRET = "test-secret";
  told.mock.restore();
});
