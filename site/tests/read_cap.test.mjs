// The bridge read stops reading a file at the size cap, so a body that never ends costs
// no more than the cap.
import assert from "node:assert/strict";
import test from "node:test";
import { checkAgentInterface } from "../check-interface.js";

test("a file that never ends is cut off at the cap, not read to the end", async () => {
  let sent = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      sent += 1;
      controller.enqueue(new Uint8Array(500_000));
    },
    cancel() { cancelled = true; },
  });
  globalThis.fetch = async () => new Response(body, { headers: { "content-type": "application/json" } });
  const result = await checkAgentInterface({}, "http://127.0.0.1:9");
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result), /file too large/);
  assert.equal(cancelled, true, "the stream was cancelled");
  assert.ok(sent <= 8, `the read stopped after ${sent} chunks of 500 kB`);
});
