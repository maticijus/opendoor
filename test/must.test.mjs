// Runtime proofs for MUSTs in SPEC sections 2 to 5 that the seven section 6 tests do not
// reach. Each runs a module of the shipped runtime (site/runtime) with no browser.
// conformance/MUST.md says which MUST each test proves.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ActionRegistry } from "../site/runtime/actions.js";
import { deleteByokProfile, loadByokStore, upsertByokProfile } from "../site/runtime/byok.js";
import { LlmClient } from "../site/runtime/llm.js";
import { ToolSandbox } from "../site/runtime/sandbox.js";

const SCOPE = { base: "http://127.0.0.1:9", network: "demo" };
const SCHEMA = { type: "object", properties: {}, additionalProperties: false };

test("an action that does not answer in time has an unknown outcome and is not run again", async () => {
  const registry = new ActionRegistry();
  let runs = 0;
  registry.register(SCOPE, {
    name: "book", description: "Books a room.", effect: "irreversible", inputSchema: SCHEMA, timeoutMs: 100,
    execute: () => { runs += 1; return new Promise(() => {}); },
  });
  const [entry] = registry.entries.values();
  const plan = registry.prepare({ kind: "action", action: entry.ref, arguments: {} });
  const receipts = await registry.execute(plan, async () => true, "test-1");
  assert.equal(receipts[0].status, "unknown");
  assert.match(receipts[0].error, /outcome unknown/);
  assert.equal(runs, 1, "the write ran once and was not repeated");
});

test("an action is not run until the visitor has seen its origin and arguments", async () => {
  const registry = new ActionRegistry();
  let runs = 0;
  registry.register(SCOPE, { name: "book", description: "Books a room.", effect: "irreversible", inputSchema: { type: "object", properties: { nights: { type: "integer" } }, additionalProperties: false }, execute: () => { runs += 1; return {}; } });
  const [entry] = registry.entries.values();
  assert.throws(() => registry.prepare({ kind: "action", action: entry.ref, arguments: { nights: "two" } }), /Invalid/, "bad arguments are refused before any question");
  const shown = [];
  const plan = registry.prepare({ kind: "action", action: entry.ref, arguments: { nights: 2 } });
  assert.equal(await registry.execute(plan, async (items) => { shown.push(...items); return false; }, "test-2"), null);
  assert.equal(runs, 0, "a declined action does not run");
  assert.deepEqual(shown.map((item) => [item.origin, item.arguments]), [["http://127.0.0.1:9", { nights: 2 }]]);
});

test("a coded-tool bundle whose digest does not match is rejected before it runs", async () => {
  const code = "export default class Tool {}";
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))).toString("base64");
  globalThis.fetch = async () => new Response(code);
  const sandbox = new ToolSandbox({ workerUrl: "http://127.0.0.1:9/worker.js" });
  assert.equal(await sandbox._bundleSource("http://127.0.0.1:9/a.js", `sha256-${digest}`), code);
  await assert.rejects(sandbox._bundleSource("http://127.0.0.1:9/b.js", "sha256-AAAA"), /integrity check failed/);
  await assert.rejects(sandbox._bundleSource("http://127.0.0.1:9/c.js", "md5-AAAA"), /unsupported integrity/);
});

test("a router that needs a key and has none stops the model call with a setup error", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response("{}"); };
  const client = new LlmClient({ baseUrl: "http://127.0.0.1:9/v1", apiKey: "", mock: false, publisherFunded: false });
  await assert.rejects(client.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], tools: [] }), /An AI provider key is required for 127\.0\.0\.1:9/);
  assert.equal(calls, 0, "nothing was sent");
});

test("a stored profile with a key can be deleted", () => {
  const memory = new Map();
  globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
  globalThis.sessionStorage = globalThis.localStorage;
  const { profile } = upsertByokProfile({ name: "Mine", router: "http://127.0.0.1:9/v1", model: "gpt-4o-mini", key: "stub-not-a-real-key" });
  assert.equal(loadByokStore().profiles.length, 1);
  deleteByokProfile(profile.id);
  assert.deepEqual(loadByokStore().profiles, []);
  assert.ok(![...memory.values()].some((value) => value.includes("stub-not-a-real-key")), "the key is gone from storage");
});

test("conformance/MUST.md has a row for every MUST line in SPEC sections 2 to 5, and no row is open", () => {
  const spec = readFileSync(new URL("../vendor/agentic-web/docs/worldwide_agentic_web_mvp_spec.md", import.meta.url), "utf8").split("\n");
  const from = spec.findIndex((line) => line.startsWith("## 2.")) + 1;
  const to = spec.findIndex((line) => line.startsWith("## 6.")) + 1;
  const lines = spec.flatMap((text, index) => (index + 1 >= from && index + 1 < to && text.includes("MUST") ? [index + 1] : []));
  assert.ok(lines.length >= 40, `found ${lines.length} MUST lines`);
  const table = readFileSync(new URL("../conformance/MUST.md", import.meta.url), "utf8");
  const rows = table.split("\n").filter((row) => /^\| \d+ \|/.test(row));
  for (const line of lines) assert.ok(rows.some((row) => row.startsWith(`| ${line} |`)), `no row for spec line ${line}`);
  for (const row of rows) assert.match(row, /\| (TEST|MANUAL|NOT OFFERED|NOT MET) \|/, row.slice(0, 60));
  assert.ok(!table.includes("| OPEN |"));
});
