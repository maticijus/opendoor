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

const runtime = (folder) => readFileSync(new URL(`../fixtures/${folder}/runtime/ui.js`, import.meta.url), "utf8");

test("oversized or non-text runtime source is treated as unreadable", () => {
  // The oversized text holds code that matches the rules, so only the size cap stops them.
  const oversized = runtime("site-prefix").padEnd(2_000_001, " ");
  for (const text of [null, "", 7, oversized]) assert.deepEqual(checkRuntimeSource(text).findings, []);
  assert.deepEqual(checkRuntimeSource(oversized).passed, []);
});

// Change one piece of a fixture runtime and return what the source rule for id says.
function sourceOutcome(id, folder, from, to) {
  const text = runtime(folder);
  assert.ok(text.includes(from), from);
  const result = checkRuntimeSource(text.replace(from, () => to));
  if (result.passed.includes(id)) return "passed";
  return result.notChecked.includes(id) ? "not checked" : "finding";
}

const MSGS = '<div class="ns-msgs" id="ns-msgs">';
const MODAL = '<div class="ns-modal" id="ns-modal" hidden>';
const HINT = '<div id="ns-profile-hint" class="ns-hint">';
const MODEL = 'modelEl.setAttribute("aria-required", "true");';
const WINDOW = 'el.className = "ns-msg bot ns-consent ns-action-window";';
const NAMED_CONSENT = 'el.setAttribute("role", "group");';

test("source: a nearby change does not pass a defect", () => {
  const cases = [
    ["D1", "site-prefix", MSGS, '<div class="ns-msgs" id="ns-msgs" aria-live="off">'],
    ["D3", "site-prefix", MODAL, '<dialog class="ns-modal" id="ns-modal">'],
    ["D3", "site-prefix", MODAL, '<div class="ns-modal" id="ns-modal" role="dialog" hidden>'],
    ["D3", "site-prefix", MODAL, '<div class="ns-modal" id="ns-modal" role="dialog" aria-modal="true" hidden>'],
    ["D5", "site-prefix", WINDOW, `${WINDOW} statusEl.setAttribute("role", "status");`],
    ["D5", "site-prefix", WINDOW, `${WINDOW} el.setAttribute("role", "group");`],
    ["D10", "site-prefix", MODEL, `${MODEL} keyEl.setAttribute("aria-invalid", "true");`],
    ["D10", "site-prefix", MODEL, `${MODEL} modelEl.setAttribute("aria-invalid", "true");`],
    ["CONSENT", "site-fixed", NAMED_CONSENT, 'title.setAttribute("role", "group");'],
  ];
  assert.deepEqual(cases.map((item) => [item[0], sourceOutcome(...item)]), cases.map(([id]) => [id, "finding"]));
});

test("source: the full repair passes", () => {
  const cases = [
    ["D1", "site-prefix", MSGS, '<div class="ns-msgs" id="ns-msgs" role="log">'],
    ["D3", "site-prefix", MODAL, '<dialog class="ns-modal" id="ns-modal" aria-labelledby="t">`; modal.showModal(); `'],
    ["D3", "site-prefix", MODAL, '<div class="ns-modal" id="ns-modal" role="dialog" aria-modal="true" aria-label="Details" hidden>'],
    ["D5", "site-prefix", WINDOW, `${WINDOW} el.setAttribute("role", "group"); el.setAttribute("aria-label", label);`],
    ["D10", "site-prefix", HINT, '<div id="ns-profile-hint" class="ns-hint" role="status">'],
    ["D10", "site-prefix", MODEL, `${MODEL} modelEl.setAttribute("aria-invalid", "true"); modelEl.setAttribute("aria-describedby", "ns-profile-hint");`],
  ];
  assert.deepEqual(cases.map((item) => [item[0], sourceOutcome(...item)]), cases.map(([id]) => [id, "passed"]));
});

test("partner names: missing and repeated", () => {
  const network = {
    link_labels: { "https://a.example/one": "Rooms", "https://b.example/two": "rooms " },
    tools: [{ tools: ["https://a.example/one", "https://b.example/two", "https://c.example/three", "local_agent"] }],
  };
  const result = checkPublicFiles({ network });
  assert.deepEqual(ids(result), ["F1", "F2"]);
  assert.equal(result.findings[0].detail, "Partners with no name: 1. First: https://c.example/three");
});

test("welcome form: untitled widget and untitled field", () => {
  const manifest = { welcome: { widget: { schema: { properties: { guest_count: { type: "number" } } } } } };
  const result = checkPublicFiles({ manifest });
  assert.deepEqual(ids(result), ["F3", "F4"]);
  assert.equal(result.findings[0].where, "agent-manifest.json welcome.widget.schema.properties.guest_count");
  assert.equal(result.findings[0].evidence, "from public file");
  assert.equal(result.findings[0].detail, "Form fields with no title: 1.");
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

test("the chat input advice fits both criteria it cites", () => {
  assert.deepEqual(CATALOG.D12.wcag, ["3.3.2 (A)", "4.1.2 (A)"]);
  assert.equal(CATALOG.D12.borderline, true);
  assert.equal(CATALOG.D12.fix, "Give the chat input a <label> whose text stays the same during a turn. A visible label also helps sighted visitors; a visually hidden one fixes only the name a screen reader reads.");
});

test("the card lock and developer toggle advice", () => {
  assert.match(CATALOG.D4.fix, /such as the card \(with tabindex="-1"\) or the chat input\./);
  assert.equal(CATALOG.D7.fix, "Set aria-pressed (or aria-expanded, since it shows a panel) on the developer toggle each time its state changes.");
});

test("every defect id has a fix and a criterion", () => {
  for (const id of [...PAGE_IDS, "F1", "F2", "F3", "F4"]) {
    assert.ok(CATALOG[id].fix && CATALOG[id].wcag.length, id);
  }
});
