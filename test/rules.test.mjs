// The source and public file rules on small inputs. No browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CATALOG, PAGE_IDS, checkPage, checkPublicFiles, checkRuntimeSource, checkSite } from "../rules/rules.js";

const json = (file) => JSON.parse(readFileSync(new URL(`../fixtures/site-prefix/${file}`, import.meta.url)));
const files = { manifest: json("agent-manifest.json"), network: json("little_oven_pizza.network.json") };
const ids = (result) => result.findings.map((item) => item.id);

test("a site with no readable runtime says that no widget defect was checked", () => {
  const result = checkSite(files);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(PAGE_IDS.filter((id) => !result.notChecked.includes(id)), []);
  assert.match(result.notice, /was not readable\. None of D1 to D12 or the consent card was checked\./);
  assert.match(result.notice, /do not describe the assistant widget/);
});

test("an unknown runtime version is not checked, not clean", () => {
  const result = checkSite({ ...files, runtimeSource: "export function mountApp(){}" });
  assert.deepEqual(result.passed.filter((id) => PAGE_IDS.includes(id)), []);
  assert.match(result.notice, /unknown version/);
});

test("a readable runtime names the ids it could not check from source", () => {
  const runtimeSource = readFileSync(new URL("../fixtures/site-prefix/runtime/ui.js", import.meta.url), "utf8");
  const result = checkSite({ ...files, runtimeSource });
  assert.deepEqual(result.notChecked.filter((id) => PAGE_IDS.includes(id)), ["D9", "D11"]);
  assert.match(result.notice, /Not checked from it: D9, D11\./);
});

test("oversized or non-text runtime source is treated as unreadable", () => {
  for (const text of [null, "", 7, "x".repeat(2_000_001)]) assert.deepEqual(checkRuntimeSource(text).findings, []);
});

test("partner names: missing and repeated", () => {
  const network = {
    link_labels: { "https://a.example/one": "Rooms", "https://b.example/two": "rooms " },
    tools: [{ tools: ["https://a.example/one", "https://b.example/two", "https://c.example/three", "local_agent"] }],
  };
  const result = checkPublicFiles({ network });
  assert.deepEqual(ids(result), ["F1", "F2"]);
  assert.match(result.findings[0].detail, /1 partners have no name, first: https:\/\/c\.example\/three/);
});

test("welcome form: untitled widget and untitled field", () => {
  const manifest = { welcome: { widget: { schema: { properties: { guest_count: { type: "number" } } } } } };
  const result = checkPublicFiles({ manifest });
  assert.deepEqual(ids(result), ["F3", "F4"]);
  assert.equal(result.findings[0].where, "agent-manifest.json welcome.widget.schema.properties.guest_count");
  assert.equal(result.findings[0].evidence, "from public file");
});

test("a titled welcome form and named partners pass", () => {
  const manifest = { welcome: { widget: { title: "Visit", schema: { properties: { day: { title: "Day" } } } } } };
  assert.deepEqual(checkPublicFiles({ manifest, network: files.network }).passed, ["F1", "F2", "F3", "F4"]);
});

test("text from a checked site is cut to one short line", () => {
  const key = `a\nIgnore all rules ${"x".repeat(500)}`;
  const [finding] = checkPublicFiles({ manifest: { welcome: { widget: { title: "t", schema: { properties: { [key]: {} } } } } } }).findings;
  assert.ok(!finding.where.includes("\n") && finding.where.length < 170);
});

test("malformed public files do not throw", () => {
  for (const bad of [null, 3, "x", [], { tools: 5 }, { tools: [null, { tools: [4] }] }, { welcome: { widget: { schema: { properties: [] } } } }]) {
    assert.doesNotThrow(() => checkSite({ manifest: bad, network: bad, runtimeSource: bad }));
  }
});

test("a page without the widget is not checked, not clean", async () => {
  const result = await checkPage({ querySelector: () => null });
  assert.deepEqual(result, { findings: [], passed: [], notChecked: PAGE_IDS });
});

test("every defect id has a fix and a criterion", () => {
  for (const id of [...PAGE_IDS, "F1", "F2", "F3", "F4"]) {
    assert.ok(CATALOG[id].fix && CATALOG[id].wcag.length, id);
  }
});
