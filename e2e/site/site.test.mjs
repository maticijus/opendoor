// Open Door end to end, in a real browser with a stub model. See harness.mjs for the sites.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BASE } from "../../test/helpers/ports.mjs";
import { CATALOG } from "../../site/rules.js";
import { DEMO, DEMO_CORS, DEMO_SCRIPT, DOOR, FOLDER, PORTS, answerCard, chatText, openSite, send, start } from "./harness.mjs";

const FIXED = ["D1", "D2", "D4", "CONSENT"];
let world;
before(async () => { world = await start(); }, { timeout: 120000 });
after(() => world?.close());

async function visit(origin) {
  const page = await world.newPage();
  await openSite(page, origin);
  return page;
}

test("from the pre-fix caller on a second origin, check this assistant puts finding ids and fix text in the chat", async () => {
  const page = await visit(DEMO_CORS);
  await send(page, "check this assistant", () => answerCard(page, "allow"));
  const chat = await chatText(page);
  for (const id of FIXED) {
    assert.ok(chat.includes(`${id} (from source, runtime/ui.js:`), `${id} is in the chat`);
    assert.ok(chat.includes(CATALOG[id].fix), `the fix text of ${id} is in the chat`);
  }
  await page.context().close();
});

test("when the caller's host does not let another origin read runtime/ui.js, nothing from the source is claimed", async () => {
  const page = await visit(DEMO);
  await send(page, "check this assistant", () => answerCard(page, "allow"));
  const chat = await chatText(page);
  assert.match(chat, /runtime\/ui\.js was not readable\. None of D1 to D12 or the consent card was checked\./);
  assert.ok(!/\bD[0-9]+ \(from source/.test(chat));
  await page.context().close();
});

test("a caller served under a folder is read when it gives the folder address as base", async () => {
  const page = await visit(`${FOLDER}/app/`);
  await send(page, `check this assistant, my folder ${FOLDER}/app/`, () => answerCard(page, "allow"));
  const chat = await chatText(page);
  for (const id of FIXED) assert.ok(chat.includes(`${id} (from source, runtime/ui.js:`), `${id} is in the chat`);
  await page.context().close();
});

test("a caller under a folder that gives no folder address is told to give one", async () => {
  const page = await visit(`${FOLDER}/app/`);
  await send(page, "check this assistant", () => answerCard(page, "allow"));
  assert.ok((await chatText(page)).includes(`Could not read ${FOLDER}/agent-manifest.json: HTTP 404. If the site is in a folder, give its folder address.`));
  await page.context().close();
});

test("with the script and no CORS on runtime/ui.js, check this assistant still puts finding ids and fix text in the chat", async () => {
  const page = await visit(DEMO_SCRIPT);
  // Open Door serves the script, and a plain script tag needs no CORS.
  await page.evaluate(() => window.OpenDoorDropin.ready);
  await send(page, "check this assistant with the script");
  const chat = await chatText(page);
  // D4 and CONSENT need a state on screen (a form that locks, a card), which the script reports once it has seen one.
  for (const id of ["D1", "D2"]) {
    assert.ok(chat.includes(`${id}: ${CATALOG[id].fix}`), `${id} and its fix text are in the chat`);
  }
  await page.context().close();
});

test("on Open Door's own page the check returns none of the fixed ids", async () => {
  const page = await visit(DOOR);
  // A turn first, so the rules have a reply on screen.
  await send(page, "hello");
  const result = await page.evaluate(async () => {
    const entry = [...window.__nsweb.engine.actions.entries.values()].find((item) => item.name === "check_assistant");
    return entry.execute({}, {});
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.findings.map((item) => item.id).filter((id) => ["D1", "D2", "D4", "CONSENT"].includes(id)), []);
  for (const id of ["D1", "D2"]) assert.ok(result.passed.includes(id), `${id} passed`);
  // And through the chat, the way a visitor asks.
  await send(page, "check this page");
  assert.match(await chatText(page), /Passed: .*D1/);
  assert.ok(!/\bD1 \(seen in page/.test(await chatText(page)));
  await page.context().close();
});

test("the page's own copy of the bridge read checks Open Door's files and finds none of the fixed ids", async () => {
  const page = await visit(DOOR);
  const result = await page.evaluate(async () => {
    const entry = [...window.__nsweb.engine.actions.entries.values()].find((item) => item.name === "check_agent_interface");
    return entry.execute({}, {});
  });
  assert.equal(result.ok, true);
  for (const id of FIXED) assert.ok(result.passed.includes(id), `${id} passed from source`);
  await page.context().close();
});

test("fix text for an id comes from the rules", async () => {
  const page = await visit(DOOR);
  await send(page, "what is the fix for D2?");
  const chat = await chatText(page);
  assert.ok(chat.includes(CATALOG.D2.fix));
  await page.context().close();
});

test("a call to the demo site asks first, then shows its answer", async () => {
  const page = await visit(DOOR);
  await send(page, "show me the demo", async () => {
    await answerCard(page, "allow");
    assert.match(await page.locator(".ns-consent").first().innerText(), /Demo pizza site/);
  });
  assert.match(await chatText(page), /Stub reply\./);
  // Nothing failed. The runtime left Open Door out of the demo's tools, and the page says so as a note.
  assert.ok(!(await page.locator("#assistant-problem").isVisible()), "no alert after a call that worked");
  assert.match(await page.locator("#assistant-note").innerText(), new RegExp(`skipped localhost:${PORTS.door}: that site is already in this request's call chain`));
  // The next turn starts with empty boxes.
  await send(page, "hello");
  assert.ok(!(await page.locator("#assistant-note").isVisible()));
  await page.context().close();
});

test("a site that is not in the allowed partners is refused, with a visible line", async () => {
  const page = await visit(`http://localhost:${PORTS.doorDenied}`);
  await send(page, "show me the demo", () => answerCard(page, "allow"));
  await page.locator("#assistant-problem").waitFor();
  assert.match(await page.locator("#assistant-problem").innerText(), new RegExp(`did not contact 127\\.0\\.0\\.1:${PORTS.demo}: it is not in the allowed partners`));
  assert.equal(await page.locator("#assistant-problem").getAttribute("role"), "alert");
  await page.context().close();
});

test("an address that names no network is refused, with a visible line", async () => {
  const page = await visit(`http://localhost:${PORTS.doorInvalid}`);
  await send(page, "show me the demo", () => answerCard(page, "allow"));
  await page.locator("#assistant-problem").waitFor();
  assert.match(await page.locator("#assistant-problem").innerText(), new RegExp(`could not run 127\\.0\\.0\\.1:${PORTS.demo}: it publishes no network with that name`));
  await page.context().close();
});

test("a site already in the call chain is skipped, with a visible line", async () => {
  const page = await visit(DOOR);
  await send(page, "show me the demo", () => answerCard(page, "allow"));
  await page.locator("#assistant-note").waitFor();
  assert.match(await page.locator("#assistant-note").innerText(), new RegExp(`skipped localhost:${PORTS.door}: that site is already in this request's call chain`));
  assert.equal(await page.locator("#assistant-note").getAttribute("role"), "status");
  await page.context().close();
});

test("a second call to the same site in one message is skipped, with a visible line", async () => {
  const page = await visit(DOOR);
  await send(page, "show me the demo twice", async () => {
    await answerCard(page, "allow");
    await answerCard(page, "allow");
  });
  await page.locator("#assistant-problem").waitFor();
  assert.match(await page.locator("#assistant-problem").innerText(), new RegExp(`skipped 127\\.0\\.0\\.1:${PORTS.demo}: `));
  await page.context().close();
});

// ---- design and accessibility pass ----------------------------------------------------

const AXE = readFileSync(fileURLToPath(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url)), "utf8");
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

async function violations(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  const result = await page.evaluate(() => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } }));
  return result.violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

for (const [name, width, height] of [["320 px", 320, 700], ["desktop width", 1280, 900]]) {
  test(`axe reports no violation at ${name}, with no key, after a reply, with the agent details, the developer log and a consent card`, async () => {
    const page = await world.newPage();
    await page.setViewportSize({ width, height });
    await page.goto(`${DOOR}/`);
    await page.waitForSelector("#ns-input");
    assert.deepEqual(await violations(page), [], "no key");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no horizontal scroll");
    await openSite(page, DOOR);
    await send(page, "hello");
    assert.deepEqual(await violations(page), [], "after a reply");
    await send(page, "Check this assistant.");
    if (width === 320) assert.ok(await page.evaluate(() => { const list = document.querySelector("#ns-msgs"); return list.scrollHeight > list.clientHeight; }), "the long answer makes the chat scroll");
    assert.deepEqual(await violations(page), [], "after a long answer");
    await send(page, "fail please");
    assert.deepEqual(await violations(page), [], "after a model error");
    await page.locator(".ns-anode").first().click();
    await page.waitForSelector("#ns-modal:not([hidden])");
    assert.deepEqual(await violations(page), [], "agent details");
    await page.keyboard.press("Escape");
    await page.locator("#ns-devtoggle").press("Enter");
    await page.locator("#ns-rows .ns-row").first().waitFor();
    await page.locator("#ns-rows .ns-row:has(pre)").first().press("Enter");
    assert.deepEqual(await violations(page), [], "developer log with a row open");
    // The card waits for an answer, so the page function must not return its promise.
    await page.evaluate(() => { window.__nsweb.engine.onConsent({ peerLabel: "Stub partner", peerOrigin: "127.0.0.1", requestText: "Any rooms free?" }); });
    await page.waitForSelector('.ns-consent button[data-d="decline"]');
    assert.deepEqual(await violations(page), [], "consent card");
    await page.context().close();
  });
}

test("the keyboard opens a log row with Enter and Space, and Escape closes the agent details and returns focus to the card", async () => {
  const page = await visit(DOOR);
  await send(page, "hello");
  const card = page.locator(".ns-anode").first();
  await card.focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector("#ns-modal:not([hidden])");
  assert.equal(await page.evaluate(() => document.activeElement.className), "ns-modal-close");
  for (let step = 0; step < 4; step++) await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(() => !!document.activeElement.closest("#ns-modal")), "Tab stays in the open details");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#ns-modal:not([hidden])").count(), 0);
  assert.ok(await card.evaluate((el) => el === document.activeElement), "focus is back on the card");
  // The runtime hides the agent cards while the developer log is on, so the log comes second.
  await page.locator("#ns-devtoggle").press("Enter");
  assert.equal(await page.locator("#ns-devtoggle").getAttribute("aria-pressed"), "true");
  const row = page.locator("#ns-rows .ns-row:has(pre)").first();
  await row.focus();
  assert.equal(await row.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter");
  assert.equal(await row.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Space");
  assert.equal(await row.getAttribute("aria-expanded"), "false");
  await page.context().close();
});

test("opendoor check on the built page finds nothing and exits 0", async () => {
  const run = spawnSync(process.execPath, ["cli/opendoor.mjs", "check", "site", "--port", String(BASE + 16)], { cwd: ROOT, encoding: "utf8", timeout: 200000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Findings: 0/);
});

test("a model error in the chat is said in plain words on the page, with what to do", async () => {
  const page = await visit(DOOR);
  await send(page, "fail please");
  const problem = await page.locator("#assistant-problem").innerText();
  assert.match(problem, /The AI model did not answer\. Check the key and the model in AI model settings/);
  assert.ok(!/HTTP/.test(problem));
  await page.context().close();
});

test("Check this assistant on Open Door: the page says what each check finds, and the answer and the live check match it", async () => {
  const page = await visit(DOOR);
  const promise = (await page.locator("#try").innerText()).replace(/\s+/g, " ");
  assert.match(promise, /A script on this page repairs the live widget, so the live check finds none of the listed problems there\./);
  assert.match(promise, /The runtime file on this page is unchanged, so the check of the page's own files still lists D3, D5 to D8, D10 and D12 from source\./);
  assert.ok(!/should list none/.test(promise));
  await send(page, "Check this assistant.");
  // The check of the page's files, which is what the chat answer lists.
  const chat = await chatText(page);
  for (const id of ["D3", "D5", "D6", "D7", "D8", "D10", "D12"]) assert.ok(chat.includes(`${id} (from source, runtime/ui.js:`), `${id} is listed from source`);
  assert.match(chat, /Passed: D1, D2, D4, CONSENT/);
  // The live check of the widget on the page, as the page text says, lists none.
  const live = await page.evaluate(async () => {
    const entry = [...window.__nsweb.engine.actions.entries.values()].find((item) => item.name === "check_assistant");
    return entry.execute({}, {});
  });
  assert.deepEqual(live.findings, []);
  await page.context().close();
});

// A partner window card, drawn the way the runtime draws it (runtime/ui.js, setActionWindowPrompt).
async function partnerCard(page) {
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "ns-msg bot ns-consent ns-action-window";
    el.innerHTML = '<div class="ns-consent-title"><b>Stub partner</b> will open its own window.</div><div class="ns-consent-actions"><button data-d="open">Open Stub partner</button><button data-d="cancel" class="ghost">Cancel</button></div>';
    el.querySelector('[data-d="cancel"]').addEventListener("click", () => {
      const done = document.createElement("div");
      done.className = "ns-consent-done";
      done.textContent = "Cancelled";
      el.querySelector(".ns-consent-actions").replaceWith(done);
    });
    document.querySelector("#ns-msgs").appendChild(el);
  });
}

test("a partner card does not take focus from the chat input while the visitor types", async () => {
  const page = await visit(DOOR);
  await page.locator("#ns-input").focus();
  await page.keyboard.type("abc");
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.equal(await page.evaluate(() => document.activeElement.id), "ns-input");
  assert.equal(await page.inputValue("#ns-input"), "abc");
  await page.context().close();
});

test("when Cancel on a partner card is pressed with Enter, focus goes to the chat input and not to the page body", async () => {
  const page = await visit(DOOR);
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  await page.locator('.ns-action-window [data-d="cancel"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".ns-action-window .ns-consent-actions"));
  assert.equal(await page.evaluate(() => document.activeElement.id), "ns-input");
  await page.context().close();
});

test("a partner card takes focus to its title when the chat input is empty, and from the page body", async () => {
  const page = await visit(DOOR);
  await page.locator("#ns-input").focus();
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("ns-consent-title")), "empty input: the title has focus");
  await page.evaluate(() => document.activeElement.blur());
  await partnerCard(page);
  await page.waitForFunction(() => document.querySelectorAll(".ns-action-window[role=group]").length === 2);
  assert.ok(await page.evaluate(() => document.activeElement.closest(".ns-action-window") === document.querySelectorAll(".ns-action-window")[1]), "body: the new title has focus");
  await page.context().close();
});

test("when Cancel is pressed while the runtime has the chat input disabled, focus goes to the card title", async () => {
  const page = await visit(DOOR);
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  await page.evaluate(() => { document.querySelector("#ns-input").disabled = true; });
  await page.locator('.ns-action-window [data-d="cancel"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".ns-action-window .ns-consent-actions"));
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("ns-consent-title")), "the title has focus, not the body");
  await page.context().close();
});

test("a partner card does not take focus from the settings model field while the visitor types, and the next key lands there", async () => {
  const page = await visit(DOOR);
  await page.evaluate(() => { for (const details of document.querySelectorAll("details.ns-settings, .ns-settings-advanced")) details.open = true; });
  await page.locator("#ns-model").focus();
  await page.keyboard.type("X");
  const before = await page.inputValue("#ns-model");
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.equal(await page.evaluate(() => document.activeElement.id), "ns-model", "the card took focus from the model field");
  await page.keyboard.type("Y");
  assert.equal(await page.inputValue("#ns-model"), `${before}Y`);
  assert.ok(before.endsWith("X"));
  await page.context().close();
});

test("a partner card takes focus to its title from a checkbox of the chat widget", async () => {
  const page = await visit(DOOR);
  await page.evaluate(() => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = "yes";
    box.id = "probe-choice";
    document.querySelector("#ns-msgs").append(box);
    box.focus();
  });
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("ns-consent-title")), "the card did not take focus from a checkbox");
  await page.context().close();
});

test("a card that appeared while the chat input held text, then Cancel with the input disabled, takes focus to the card title", async () => {
  const page = await visit(DOOR);
  await page.locator("#ns-input").focus();
  await page.keyboard.type("abc");
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.equal(await page.evaluate(() => document.activeElement.id), "ns-input");
  await page.evaluate(() => { document.querySelector("#ns-input").disabled = true; });
  await page.locator('.ns-action-window [data-d="cancel"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".ns-action-window .ns-consent-actions"));
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("ns-consent-title")), "the title has focus, not the body");
  await page.context().close();
});

test("a partner card answered while the visitor is in a page form leaves focus in that form", async () => {
  const page = await visit(DOOR);
  await page.evaluate(() => {
    const field = document.createElement("input");
    field.id = "page-field";
    field.setAttribute("aria-label", "Page field");
    document.body.prepend(field);
    field.focus();
  });
  await partnerCard(page);
  await page.waitForSelector(".ns-action-window[role=group]");
  assert.equal(await page.evaluate(() => document.activeElement.id), "page-field", "the card did not take focus");
  await page.evaluate(() => document.querySelector('.ns-action-window [data-d="cancel"]').click());
  await page.waitForFunction(() => !document.querySelector(".ns-action-window .ns-consent-actions"));
  assert.equal(await page.evaluate(() => document.activeElement.id), "page-field", "answering did not take focus");
  await page.context().close();
});

test("the chat list is named, the speaker node is a hidden 1 px box, and an answer has no gap above its first paragraph", async () => {
  const page = await visit(DOOR);
  assert.equal(await page.locator("#ns-msgs").getAttribute("aria-label"), "Chat messages");
  await send(page, "Check this assistant.");
  const box = await page.evaluate(() => {
    const tag = document.querySelector("#ns-msgs .ns-rich .od-speaker");
    const rect = tag.getBoundingClientRect();
    const next = tag.nextElementSibling;
    return { w: rect.width, h: rect.height, gap: getComputedStyle(next).marginTop };
  });
  assert.deepEqual([box.w, box.h], [1, 1]);
  assert.equal(box.gap, "0px");
  await page.context().close();
});
