// The page rules on small pieces of widget markup in a real browser: repairs the fix text
// asks for must pass, and half repairs must not.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const rules = readFileSync(new URL("../rules/rules.js", import.meta.url)).toString("base64");
let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});
after(() => browser?.close());

// Check a widget with this markup inside it. dialog: call show() or showModal() first.
async function check(markup, { dialog, watch } = {}) {
  await page.setContent(`<div id="ns-msgs" role="log"></div>${markup}`);
  return page.evaluate(async ({ source, dialog, watch }) => {
    const { checkPage } = await import(`data:text/javascript;base64,${source}`);
    if (dialog) document.querySelector("dialog")[dialog]();
    return checkPage(document, { watch });
  }, { source: rules, dialog, watch });
}

async function outcome(id, markup, options) {
  const result = await check(markup, options);
  if (result.passed.includes(id)) return "passed";
  return result.notChecked.includes(id) ? "not checked" : "finding";
}

// Each case: [what it shows, rule id, markup, expected outcome, options].
async function expect(cases) {
  const actual = [];
  for (const [name, id, markup, , options] of cases) actual.push([name, await outcome(id, markup, options)]);
  assert.deepEqual(actual, cases.map(([name, , , expected]) => [name, expected]));
}

const NATIVE = '<dialog id="ns-modal" aria-labelledby="t"><h4 id="t">Details</h4></dialog>';
const WRAPPED = '<div id="ns-modal"><dialog aria-label="Details">x</dialog></div>';

test("a native agent details dialog is judged only while it is open", () => expect([
  ["closed", "D3", NATIVE, "not checked"],
  ["opened as modal", "D3", NATIVE, "passed", { dialog: "showModal" }],
  ["closed inside a wrapper", "D3", WRAPPED, "not checked"],
  ["opened inside a wrapper", "D3", WRAPPED, "passed", { dialog: "showModal" }],
  ["hidden by style", "D3", '<div id="ns-modal" style="display:none">x</div>', "not checked"],
]));

test("an agent details dialog needs both a name and modality", () => expect([
  ["named, not modal", "D3", NATIVE, "finding", { dialog: "show" }],
  ["modal, no name", "D3", '<dialog id="ns-modal">x</dialog>', "finding", { dialog: "showModal" }],
  ["role and name, not modal", "D3", '<div id="ns-modal" role="dialog" aria-label="x">x</div>', "finding"],
  ["role and modal, no name", "D3", '<div id="ns-modal" role="dialog" aria-modal="true">x</div>', "finding"],
]));

const card = (attributes, inside = "x") => `<div class="ns-anode" ${attributes}>${inside}</div>`;
const multi = (attributes) => `<div class="ns-w-multi" ${attributes}><input type="checkbox"></div>`;
const waiting = (kind, attributes) => `<div class="ns-msg bot ${kind}" ${attributes}><div class="ns-consent-actions"></div></div>`;

test("half of a repair still fires", () => expect([
  ["card with role, no tab stop", "D2", card('role="button"'), "finding"],
  ["card with tab stop, no role", "D2", card('tabindex="0"'), "finding"],
  ["checkboxes with role, no name", "D8", multi('role="group"'), "finding"],
  ["checkboxes with name, no role", "D8", multi('aria-label="Extras"'), "finding"],
  ["window card with role, no name", "D5", waiting("ns-consent ns-action-window", 'role="group"'), "finding"],
  ["window card with name, no role", "D5", waiting("ns-consent ns-action-window", 'aria-label="x"'), "finding"],
  ["consent card with role, no name", "CONSENT", waiting("ns-consent", 'role="group"'), "finding"],
  ["consent card with name, no role", "CONSENT", waiting("ns-consent", 'aria-label="x"'), "finding"],
]));

test("a message with role and no name does not say who wrote it", async () => {
  await page.setContent('<div id="ns-msgs" role="log"><div class="ns-msg bot" role="group">Hello</div></div>');
  const result = await page.evaluate(async (source) => {
    const { checkPage } = await import(`data:text/javascript;base64,${source}`);
    return checkPage(document);
  }, rules);
  assert.ok(result.findings.some((item) => item.id === "D11"));
});

test("a visible author prefix passes", async () => {
  await page.setContent('<div id="ns-msgs" role="log"><div class="ns-msg bot">Assistant: Hello</div><div class="ns-msg user"> You: Hi</div></div>');
  const result = await page.evaluate(async (source) => {
    const { checkPage } = await import(`data:text/javascript;base64,${source}`);
    return checkPage(document);
  }, rules);
  assert.ok(result.passed.includes("D11"));
});

test("repairs in the shape the fix text asks for pass", () => expect([
  ["button card", "D2", '<button type="button" class="ns-anode">x</button>', "passed"],
  ["details log row", "D6", '<div id="ns-rows"><div class="ns-row"><details><summary>x</summary><pre>y</pre></details></div></div>', "passed"],
  ["fieldset with legend", "D8", `<fieldset><legend>Extras</legend>${multi("")}</fieldset>`, "passed"],
  ["input with label", "D12", '<label for="ns-input">Message</label><input id="ns-input">', "passed"],
  ["input named by another element", "D12", '<span id="l">Message</span><input id="ns-input" aria-labelledby="l">', "passed"],
  ["group named by its heading", "CONSENT", waiting("ns-consent", 'role="group" aria-labelledby="t"') + '<b id="t">Contact</b>', "passed"],
]));

test("detail text reads well for one item and says what is not checked", async () => {
  const markup = `${card("")}${waiting("ns-consent ns-action-window", "")}${waiting("ns-consent", "")}
    <div id="ns-rows"><div class="ns-row"><pre>y</pre></div></div>${multi("")}`;
  await page.setContent(`<div id="ns-msgs"><div class="ns-msg bot">Hello</div></div>${markup}`);
  const result = await page.evaluate(async (source) => {
    const { checkPage } = await import(`data:text/javascript;base64,${source}`);
    return checkPage(document, { watch: { locks: 1, lost: 1 } });
  }, rules);
  const detail = Object.fromEntries(result.findings.map((item) => [item.id, item.detail]));
  assert.deepEqual(detail, {
    D1: "The message list is in no live region. Screen reader output is not tested.",
    D2: "Agent cards the keyboard cannot operate: 1 of 1.",
    D4: "Card locks after which focus fell to the page body: 1 of 1.",
    D5: "Waiting partner window cards with no group role and name: 1 of 1. Focus and announcement are not checked.",
    D6: "Log rows with hidden detail the keyboard cannot reach: 1 of 1.",
    D8: "Checkbox groups with no group name: 1 of 1.",
    D11: 'Messages that do not say who wrote them: 1 of 1. The check accepts a named group or the English words "You:" and "Assistant:" only.',
    CONSENT: "Waiting consent cards with no group role and name: 1 of 1. Focus and announcement are not checked.",
  });
});
