// The drop-in on the pre-fix fixture, in a real browser with a stub model.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { approveDialog, callAction, countDialogs, probeLocks, runAction, send, setUp, startSite, turn } from "./harness.mjs";

const APPLY = ["D1", "D2", "D4", "CONSENT"];
let site;
let page;
const seen = { found: new Set(), passed: new Set() };

before(async () => {
  site = await startSite();
  page = site.page;
  await setUp(page);
}, { timeout: 120000 });
after(() => site?.close());

const check = async () => {
  const result = await callAction(page, "check_assistant");
  result.findings.forEach((item) => seen.found.add(item.id));
  result.passed.forEach((id) => seen.passed.add(id));
  return result;
};

// Tab from the top of the page until an agent card has focus, or give up.
async function tabReachesCards() {
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  for (let step = 0; step < 80; step += 1) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => !!document.activeElement?.closest(".ns-anode"))) return true;
  }
  return false;
}

// Ask the runtime's own consent card the way the runtime does without the site's patch.
async function consentCard() {
  await page.evaluate(async () => {
    const { AssistantMount } = await import("/site.js");
    AssistantMount.defaultConsent({ peerLabel: "Stub partner", peerOrigin: "127.0.0.1:8302", requestText: "Any rooms free?" });
  });
  await page.waitForSelector('.ns-consent:not(.ns-action-window) button[data-d="decline"]');
}
const declineConsent = () => page.locator('.ns-consent:not(.ns-action-window) button[data-d="decline"]').click();

test("an id outside the list is refused, before any dialog and before any change", async () => {
  const before = await check();
  assert.ok(before.findings.some((item) => item.id === "D2"), "the pre-fix fixture shows D2");
  assert.equal(await page.locator("#ns-msgs").getAttribute("role"), null);
  for (const ids of [["D9"], ["D1", "D9"], ["__proto__"], []]) {
    // Through the registry, which checks the schema, then straight into the action.
    const viaRegistry = await page.evaluate(async (ids) => {
      const { engine } = window.__nsweb;
      const ref = [...engine.actions.entries.values()].find((item) => item.name === "apply_assistant_fixes").ref;
      try { engine.actions.prepare({ kind: "action", action: ref, arguments: { ids } }); return "accepted"; } catch (error) { return error.message; }
    }, ids);
    assert.match(viaRegistry, /^(Invalid|Unexpected)/, `registry, ${JSON.stringify(ids)}`);
    await assert.rejects(callAction(page, "apply_assistant_fixes", { ids }), /Refused/, `action, ${JSON.stringify(ids)}`);
  }
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.equal(await page.locator("#ns-msgs").getAttribute("role"), null);
});

test("the write action is irreversible, so the runtime asks once on the form path and on the tool path", async () => {
  const entry = await page.evaluate(() => {
    const item = [...window.__nsweb.engine.actions.entries.values()].find((action) => action.name === "apply_assistant_fixes");
    return { effect: item.effect, description: item.description };
  });
  assert.equal(entry.effect, "irreversible");
  assert.match(entry.description, /a reload undoes it/);
  for (const sentence of ["live log", "keyboard button", "When a form or choice locks, move focus to it", "Name each consent card"]) assert.ok(entry.description.includes(sentence), sentence);
  await countDialogs(page);
  for (const [index, path] of ["form", "tool"].entries()) {
    const run = runAction(page, "apply_assistant_fixes", { ids: ["D1", "D2"] }, { path });
    await page.waitForSelector("dialog[open]");
    assert.match(await page.locator("dialog[open] pre").textContent(), /apply_assistant_fixes .*\(irreversible\)[^]*D1: [^]*D2: [^]*"D1"/);
    await approveDialog(page, "Cancel");
    const receipt = await run;
    assert.equal(receipt.status, "cancelled", path);
    assert.equal(await page.evaluate(() => window.__dialogs), index + 1, `one dialog on the ${path} path`);
    assert.equal(await page.locator("#ns-msgs").getAttribute("role"), null);
    assert.equal(await page.locator(".ns-anode[role]").count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => window.OpenDoorDropin.applied()), []);
});

test("the answer comes before the action's timer starts, so a slow visitor is not timed out", async () => {
  await page.clock.install();
  const run = runAction(page, "apply_assistant_fixes", { ids: ["D1"] }, { timeoutMs: 1000 });
  await page.waitForSelector("dialog[open]");
  await page.clock.runFor(10000);
  await approveDialog(page, "Confirm actions");
  const receipt = await run;
  await page.clock.resume();
  assert.equal(receipt.status, "succeeded");
  assert.deepEqual(receipt.result.applied, ["D1"]);
  assert.equal(await page.locator("#ns-msgs").getAttribute("role"), "log");
});

test("on the pre-fix fixture, focus falls to the body and Tab misses the cards", async () => {
  assert.ok(await page.locator(".ns-anode").count() > 0);
  assert.equal(await tabReachesCards(), false);
  await send(page, "form please");
  await page.waitForSelector(".ns-w-choice");
  await probeLocks(page);
  await turn(page, () => page.locator(".ns-w-choice").first().press("Enter"));
  await page.waitForFunction(() => window.__bodyAfterLock.length > 0);
  assert.deepEqual(await page.evaluate(() => window.__bodyAfterLock), [true]);
  assert.ok((await check()).findings.some((item) => item.id === "D4"));
  await consentCard();
  assert.ok((await check()).findings.some((item) => item.id === "CONSENT"));
  await declineConsent();
});

test("after approval the rules return 0 for the applied ids, and the patch holds after a re-render", async () => {
  const run = runAction(page, "apply_assistant_fixes", { ids: APPLY });
  await page.waitForSelector("dialog[open]");
  await approveDialog(page, "Confirm actions");
  const receipt = await run;
  assert.equal(receipt.status, "succeeded");
  const result = receipt.result;
  assert.deepEqual(result.applied, APPLY);
  assert.deepEqual(result.stillFound, []);
  // D4 and CONSENT need a state on screen (a form that locks, a card), so the first check cannot see them.
  assert.deepEqual(result.notChecked, ["D4", "CONSENT"]);

  assert.equal(await tabReachesCards(), true, "Tab reaches an agent card");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#ns-modal:not([hidden])");
  await page.locator(".ns-modal-close").click();

  // A turn draws the cards again; the new cards must be patched too.
  await send(page, "hello");
  assert.equal(await page.locator(".ns-anode:not([role=button])").count(), 0);
  assert.equal(await tabReachesCards(), true, "Tab reaches an agent card after a re-render");

  // Focus after a choice and after a form submit.
  await send(page, "form please");
  await page.waitForSelector(".ns-w-choice:not(:disabled)");
  await probeLocks(page);
  await turn(page, () => page.locator(".ns-w-choice:not(:disabled)").last().press("Enter"));
  const name = page.locator('.ns-widget form input[type="text"]:not(:disabled)').last();
  await name.fill("Ann");
  await turn(page, () => name.press("Enter"));
  await page.waitForFunction(() => window.__bodyAfterLock.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.__bodyAfterLock), [false, false], "focus is not on body after a lock");

  await consentCard();
  const title = await page.evaluate(() => document.activeElement.className);
  assert.match(title, /ns-consent-title/);
  const final = await check();
  await declineConsent();
  assert.deepEqual(final.findings.filter((item) => APPLY.includes(item.id)).map((item) => item.id), []);
  for (const id of APPLY) assert.ok(seen.passed.has(id), `${id} passed after the patch`);
  assert.deepEqual(final.applied.sort(), [...APPLY].sort());
});

test("a focused agent card keeps focus when the runtime draws the cards again", async () => {
  assert.equal(await tabReachesCards(), true);
  // Start the turn without touching the input, so focus stays on the card.
  await turn(page, () => page.evaluate(() => {
    document.querySelector("#ns-input").value = "hello";
    document.querySelector("#ns-send").click();
  }));
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".ns-anode")), true);
});

test("the card at the second place keeps focus, not the first card", async () => {
  assert.ok((await page.locator(".ns-anode").count()) >= 2, "the fixture draws at least two agent cards");
  await page.locator(".ns-anode").nth(1).focus();
  await turn(page, () => page.evaluate(() => {
    document.querySelector("#ns-input").value = "hello";
    document.querySelector("#ns-send").click();
  }));
  const place = await page.evaluate(() => [...document.querySelectorAll(".ns-anode")].indexOf(document.activeElement?.closest(".ns-anode")));
  assert.equal(place, 1);
});

test("the list of ids the drop-in can apply is fixed: the page cannot add one", async () => {
  const listed = await page.evaluate(() => {
    const list = window.OpenDoorDropin.allowed;
    try { list.push("D9"); } catch { /* a frozen list refuses */ }
    return { frozen: Object.isFrozen(list), ids: [...list] };
  });
  assert.equal(listed.frozen, true);
  assert.deepEqual([...listed.ids].sort(), [...APPLY].sort());
});
