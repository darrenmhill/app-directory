import assert from "node:assert/strict";
import { test } from "node:test";

import { COUNTRIES, pickCountry } from "../src/lib/payments/country";

test("the menu: the UK, the EU by name, then the rest of the world", () => {
  assert.equal(COUNTRIES.length, 29);
  assert.equal(COUNTRIES[0].code, "GB");
  assert.deepEqual(COUNTRIES.at(-1), { code: "OTHER", name: "Another country" });
  const names = COUNTRIES.slice(1, -1).map((c) => c.name);
  assert.deepEqual(names, names.toSorted((a, b) => a.localeCompare(b, "en")));
  assert.equal(new Set(COUNTRIES.map((c) => c.code)).size, 29);
});

test("the address comes first, then the cookie", () => {
  assert.equal(pickCountry({ query: "fr", cookie: "DE" }), "FR");
  assert.equal(pickCountry({ query: "ZZ", cookie: "de" }), "DE");
  assert.equal(pickCountry({ cookie: "DE", acceptLanguage: "fr-FR" }), "DE");
  assert.equal(pickCountry({ cookie: "OTHER", acceptLanguage: "fr-FR" }), "OTHER");
});

test("otherwise the browser's language says where", () => {
  assert.equal(pickCountry({ cookie: "nonsense", acceptLanguage: "fr-FR,fr;q=0.9" }), "FR");
  assert.equal(pickCountry({ acceptLanguage: "en-US" }), "OTHER");
  assert.equal(pickCountry({ acceptLanguage: "es-419,es;q=0.9" }), "OTHER");
  assert.equal(pickCountry({ acceptLanguage: "zh-Hant-TW" }), "OTHER");
  assert.equal(pickCountry({ acceptLanguage: "de,de-AT;q=0.8" }), "AT");
  assert.equal(pickCountry({ acceptLanguage: "en" }), "GB");
  assert.equal(pickCountry({ acceptLanguage: "*" }), "GB");
  assert.equal(pickCountry({ query: null, cookie: null, acceptLanguage: null }), "GB");
  assert.equal(pickCountry({}), "GB");
});

test("an address that names the country twice is ignored", () => {
  assert.equal(pickCountry({ query: ["fr", "de"], cookie: "DE" }), "DE");
  assert.equal(pickCountry({ query: ["fr", "de"], acceptLanguage: "fr-FR" }), "FR");
});
