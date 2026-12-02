// Open Door end to end, in a real browser with a stub model. See harness.mjs for the sites.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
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
