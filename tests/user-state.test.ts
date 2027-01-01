import assert from "node:assert/strict";
import { test } from "node:test";
import { asShow, isShown, timeLeft, userState } from "../src/lib/licensing/user-state";

const now = Date.UTC(2027, 0, 1, 12), at = (minutes: number) => new Date(now + minutes * 60_000), H = 60, D = 24 * H;

test("how long a trial has left", () => {
  for (const [minutes, text] of [[2 * D + 3 * H + 5, "2 days 3 hours left"], [D, "1 day left"], [D + H, "1 day 1 hour left"], [5 * H, "5 hours left"], [59, "59 minutes left"], [1, "1 minute left"], [0, "over"], [-5, "over"]] as const) assert.equal(timeLeft(at(minutes), now), text);
  assert.equal(timeLeft(at(D).toISOString(), now), "1 day left");
});

test("each Mac is listed under what it is now", () => {
  const trial = { licence: null, trialEndsAt: at(5) }, over = { licence: null, trialEndsAt: at(-5) };
  const bought = { licence: { isActive: true }, trialEndsAt: at(5) }, direct = { licence: { isActive: true }, trialEndsAt: null }, lapsed = { licence: { isActive: false }, trialEndsAt: null };
  const all = [trial, over, bought, direct, lapsed];
  assert.deepEqual(all.map((u) => userState(u, now)), ["Trial", "Trial ended", "Licensed", "Licensed", "Licence ended"]);
  const shown = (show: Parameters<typeof isShown>[1]) => all.filter((u) => isShown(u, show, now));
  assert.deepEqual(shown("all"), all);
  assert.deepEqual(shown("running"), [trial]);
  assert.deepEqual(shown("trials"), [trial, over, bought]);
  assert.deepEqual(shown("licensed"), [bought, direct]);
  assert.deepEqual(shown("ended"), [over, lapsed]);
});

test("an address with something else in it lists everyone", () => {
  for (const x of [undefined, "", "toString", ["running"], "x"]) assert.equal(asShow(x), "all");
  assert.equal(asShow("running"), "running");
});
