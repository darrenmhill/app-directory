import assert from "node:assert/strict";
import { test } from "node:test";

import { jsonForScript } from "../src/lib/json-script";

test("text put in a script tag can't end it", () => {
  const data = { version: "1.0</script><script>alert(1)</script>" };
  const text = jsonForScript(data);
  assert.ok(!text.includes("<"));
  assert.deepEqual(JSON.parse(text), data);
});
