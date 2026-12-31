import assert from "node:assert/strict";
import { test } from "node:test";
import { inOrder } from "../src/lib/project-order";

test("placed projects come first, the others after them", () => {
  const p = (githubName: string, displayOrder: number, stars = 0) => ({ githubName, displayOrder, stars });
  const list = [p("new", 0), p("third", 3), p("loved", 0, 9), p("first", 1), p("also new", 0), p("second", 2)];
  assert.deepEqual(inOrder(list).map((x) => x.githubName), ["first", "second", "third", "loved", "also new", "new"]);
});
