// The rules against both fixtures in a real browser, and axe-core alone for comparison.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { checkRuntimeSource } from "../rules/rules.js";
import { drive } from "./helpers/drive.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url));
const FIXED = ["D1", "D2", "D4", "CONSENT"];
const COUNTED = Array.from({ length: 11 }, (_, index) => `D${index + 1}`);
// Which defect an axe-core violation inside the widget belongs to: rule id and the
// elements it must be on. Anything else inside the widget fails the test.
const AXE_DEFECTS = [{ rule: "color-contrast", inside: "#ns-rows, .ns-widget.done", id: "D9" }];

// The smallest repair of what each rule reads: [elements, attributes]. A rule must go
// quiet once its repair is in the page. D4 and D9 are not attributes: the fixed fixture
// covers D4, and D9 gets a high contrast style.
const named = { role: "group", "aria-label": "x" };
const REPAIRS = {
  D1: ["#ns-msgs", { role: "log" }],
  D2: [".ns-anode", { role: "button", tabindex: "0" }],
  D3: ["#ns-modal", { role: "dialog", "aria-modal": "true", "aria-label": "x" }],
  D5: [".ns-action-window", named],
  D6: ["#ns-rows .ns-row", { tabindex: "0" }],
  D7: ["#ns-devtoggle", { "aria-pressed": "true" }],
  D8: [".ns-w-multi", named],
  D10: ["#ns-model", { "aria-invalid": "true", "aria-describedby": "ns-profile-hint" }],
  D11: ["#ns-msgs > .ns-msg", named],
  D12: ["#ns-input", { "aria-label": "x" }],
  CONSENT: [".ns-consent:not(.ns-action-window)", named],
};

// In each state, repair every defect the page shows and check the page again.
async function repair(folder) {
  const seen = { quiet: new Set(), stillFiring: [] };
  await drive(folder, async (page, state) => {
    const after = await page.evaluate(async (repairs) => {
      const check = () => window.__rules.checkPage(document, { watch: window.__watch });
      const ids = (await check()).findings.map((item) => item.id).filter((id) => repairs[id] || id === "D9");
      for (const id of ids.filter((item) => repairs[item])) {
        const [selector, attributes] = repairs[id];
        for (const element of document.querySelectorAll(selector)) {
          for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
        }
      }
      if (ids.includes("D9")) {
        const style = document.createElement("style");
        style.textContent = "#ns-rows, #ns-rows * { color: #fff !important; background: #000 !important; opacity: 1 !important }";
        document.head.append(style);
      }
      const result = await check();
      return { ids, passed: result.passed };
    }, REPAIRS);
    for (const id of after.ids) {
      if (after.passed.includes(id)) seen.quiet.add(id);
      else seen.stillFiring.push(`${id} in ${state}`);
    }
  });
  return seen;
}

async function run(folder, { axeAlone = false } = {}) {
  const seen = { found: {}, passed: new Set(), axe: new Set() };
  await drive(folder, async (page, state) => {
    const result = await page.evaluate(() => window.__rules.checkPage(document, { watch: window.__watch }));
    for (const finding of result.findings) seen.found[finding.id] ||= { ...finding, state };
    result.passed.forEach((id) => seen.passed.add(id));
    if (!axeAlone) return;
    const ids = await page.evaluate(async (table) => {
      const { violations } = await window.axe.run(document);
      return violations.flatMap((violation) => violation.nodes.flatMap((node) => {
        const element = document.querySelector(node.target.at(-1));
        if (element && !element.closest("#assistant, #agent-app, dialog")) return [];
        const known = table.find((row) => row.rule === violation.id && element?.closest(row.inside));
        return [known ? known.id : `unmapped ${violation.id} on ${node.target.join(" ")}`];
      }));
    }, AXE_DEFECTS);
    ids.forEach((id) => seen.axe.add(id));
  });
  return seen;
}

let prefix;
let fixed;
let repaired;
before(async () => {
  prefix = await run("fixtures/site-prefix", { axeAlone: true });
  fixed = await run("fixtures/site-fixed");
  repaired = await repair("fixtures/site-prefix");
}, { timeout: 180000 });

test("the pre-fix fixture shows all 11 counted defects in the page", () => {
  const found = COUNTED.filter((id) => prefix.found[id]);
  console.log(`# in-page count: ${found.length} of 11`);
  assert.deepEqual(found, COUNTED);
  for (const id of found) assert.equal(prefix.found[id].evidence, "seen in page");
});

test("the pre-fix fixture also shows D12 and, without the site patch, the consent card", () => {
  assert.ok(prefix.found.D12);
  assert.equal(prefix.found.CONSENT?.state, "consent card, runtime only");
});

test("the fixed fixture shows none of the fixed defects, and each rule did look", () => {
  assert.deepEqual(FIXED.filter((id) => fixed.found[id]), []);
  assert.deepEqual(FIXED.filter((id) => !fixed.passed.has(id)), []);
});

test("the fixed fixture still shows the defects that were not fixed", () => {
  assert.deepEqual(Object.keys(fixed.found).sort(), ["D10", "D11", "D12", "D3", "D5", "D6", "D7", "D8", "D9"]);
});

test("each page rule goes quiet once its defect is repaired", () => {
  assert.deepEqual(repaired.stillFiring, []);
  assert.deepEqual([...repaired.quiet].sort(), [...Object.keys(REPAIRS), "D9"].sort());
});

test("every result has the fields of the result format", () => {
  for (const finding of Object.values(prefix.found)) {
    for (const key of ["id", "where", "evidence", "fix", "detail"]) assert.ok(finding[key], `${finding.id} ${key}`);
    assert.equal(finding.wcag.basis, "our judgment");
    assert.ok(finding.wcag.criteria.length);
  }
});

test("axe-core alone finds 1 of the 11 counted defects on the pre-fix fixture", () => {
  const ids = [...prefix.axe].sort();
  console.log(`# axe-core alone: ${ids.length} of 11 (${ids.join(", ")})`);
  assert.deepEqual(ids, ["D9"]);
});

test("source rules on the two runtime files", () => {
  const before = checkRuntimeSource(read("fixtures/site-prefix/runtime/ui.js").toString());
  assert.deepEqual(before.findings.map((item) => item.id), ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D10", "D12", "CONSENT"]);
  assert.deepEqual(before.notChecked, []);
  assert.ok(before.findings.every((item) => item.evidence === "from source" && /^runtime\/ui\.js:\d+$/.test(item.where)));

  const after = checkRuntimeSource(read("fixtures/site-fixed/runtime/ui.js").toString());
  assert.deepEqual(after.passed, FIXED);
  assert.deepEqual(after.findings.map((item) => item.id), ["D3", "D5", "D6", "D7", "D8", "D10", "D12"]);
  assert.deepEqual(after.notChecked, []);
});

test("the fixed runtime is the recorded file", () => {
  const body = read("fixtures/site-fixed/runtime/ui.js");
  const blob = createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
  assert.equal(blob, "1b8940e5ff4fcb4abe9b2bece1e80431a66c5413");
  assert.ok(read("fixtures/site-fixed/FIXTURE.md").toString().includes(blob));
});
