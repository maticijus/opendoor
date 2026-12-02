// One end to end test for each check in SPEC section 6 ("MVP Interoperability Checks"),
// named after the check, in a real browser with a stub model. See harness.mjs for the sites.
// conformance/MUST.md says which MUST each test proves.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import path from "node:path";
import { ORIGINS, KEY, SECRET, SHARED, answerCard, buildPlain, chatText, events, openSite, send, start } from "./harness.mjs";

let world;
before(async () => { world = await start(); }, { timeout: 120000 });
after(() => world?.close());

// What this test did: the requests and model calls made after the mark.
function marker() {
  const requests = world.requests.length;
  const model = world.model.log.length;
  return {
    requests: (origin) => world.requests.slice(requests).filter((item) => new URL(item.url).origin === (origin || new URL(item.url).origin)),
    model: () => world.model.log.slice(model),
  };
}

async function visit(origin, options) {
  const page = await world.newPage();
  await openSite(page, origin, options);
  return page;
}

// Ask for a peer network and answer its consent card. Returns what the card said.
async function askPeer(page, text, decision = "allow") {
  const cards = [];
  await send(page, text, async () => { cards.push(await answerCard(page, decision)); });
  return cards;
}

test("Publish a two-agent HOCON network and a manifest from an ordinary HTTPS web host", async () => {
  // The skill's build script turns the HOCON into the published file and checks the manifest.
  const checked = buildPlain(path.join(world.work, "plain"), "--check");
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /Agents: 2/);
  // A plain static host (loopback HTTP is allowed for local runs) serves both files to another origin.
  const page = await visit(ORIGINS.caller);
  const got = await page.evaluate(async (origin) => {
    const manifest = await (await fetch(`${origin}/agent-manifest.json`)).json();
    const entry = manifest.networks[0];
    const reply = await fetch(new URL(entry.hocon, `${origin}/`));
    return { manifest, entry, network: await reply.json(), type: reply.headers.get("content-type") };
  }, ORIGINS.plain);
  assert.equal(got.entry.name, "two_agent");
  assert.equal(got.entry.front_man, "front");
  assert.equal(got.entry.hocon, "./two_agent.network.json");
  assert.deepEqual(got.network.tools.map((item) => item.name), ["front", "helper"]);
  assert.deepEqual(got.network.tools[0].tools, ["helper"]);
  assert.match(got.type, /json/);
  assert.ok(!JSON.stringify(got.network).match(/\binclude\b|\$\{/), "no include and no substitution in the published network");
  assert.ok(got.network.tools.every((item) => !("class" in item)), "no coded tool: the published network is declarative data");
  await page.context().close();
});

test("Load and run that network in a browser with the site's published default router and model; if BYOK is offered, also demonstrate the user-selected path", async () => {
  const seen = marker();
  const page = await visit(ORIGINS.caller);
  await send(page, "hello");
  assert.match(await chatText(page), /Stub reply\./);
  // The visitor has no key. The model call goes to the router the manifest names, on the model the network names.
  const calls = seen.model();
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.authorization, "", "no key was sent");
    assert.equal(call.model, "gpt-4o-mini");
  }
  await page.context().close();
  // The user-selected path: their key, router and model.
  const byok = await visit(ORIGINS.byok, { key: KEY });
  const before = world.model.log.length;
  await send(byok, "hello");
  const own = world.model.log.slice(before);
  assert.ok(own.length > 0);
  assert.ok(own.every((call) => call.authorization === `Bearer ${KEY}` && call.model === "gpt-4o-mini"));
  await byok.context().close();
});

test("Call an internal agent and at least one grounded capability through MCP or a registered local site action", async () => {
  const seen = marker();
  const page = await visit(ORIGINS.caller);
  await send(page, "ask helper");
  // The helper is an internal agent. It read the page's data through a registered site action.
  assert.match(await chatText(page), /Open Tuesday to Sunday, 12 pm to 9 pm/);
  const calls = seen.model();
  assert.ok(calls.some((call) => call.agent === "guide"));
  const helper = calls.find((call) => call.agent === "helper");
  assert.ok(helper.tools.includes("website_get_restaurant_state"), "the helper was offered the site action");
  const trace = await events(page);
  assert.ok(trace.some((item) => item.kind === "tool" && item.phase === "end" && item.status === "ok" && /website_get_restaurant_state/.test(JSON.stringify(item))), "the action ran");
  // The same agent called twice in one message is not a cycle: both runs happen and nothing is skipped.
  const twice = marker();
  await send(page, "ask helper twice");
  // Each run of the helper asks the model once to call the action, then once more with the result.
  const starts = twice.model().filter((call) => call.agent === "helper" && !JSON.parse(call.raw).messages.some((message) => message.role === "tool"));
  assert.equal(starts.length, 2, "the helper ran twice");
  assert.ok(!(await events(page)).some((item) => item.kind === "composition_skip" || item.kind === "composition_limit"));
  await page.context().close();
});

test("After user approval, load an exact named network from a second origin and run it locally in the caller's browser", async () => {
  const seen = marker();
  const page = await visit(ORIGINS.byok, { key: KEY });
  const mark = world.requests.length;
  let touched;
  await send(page, "ask peer_net", async () => {
    const button = page.locator('.ns-consent:not(.ns-action-window) button[data-d="allow"]').first();
    await button.waitFor();
    // The card names the origin and the request, and nothing has gone to the peer yet.
    const card = await page.locator(".ns-consent:not(.ns-action-window)").first().innerText();
    assert.ok(card.includes(new URL(ORIGINS.peer).host), "the card names the second origin");
    assert.ok(card.includes("Question 1"), "the card shows the request");
    touched = world.requests.slice(mark).filter((item) => item.url.startsWith(ORIGINS.peer));
    await button.click();
  });
  assert.deepEqual(touched, [], "nothing reached the second origin before approval");
  assert.match(await chatText(page), /Peer answer\./);
  // Run locally: the peer's agent ran as a model call from this page, and the peer got only static reads.
  assert.ok(seen.model().some((call) => call.agent === "peer_front"));
  const toPeer = seen.requests(ORIGINS.peer);
  assert.ok(toPeer.length >= 2 && toPeer.every((item) => item.method === "GET"), "the peer received only GET requests");
  assert.ok(toPeer.some((item) => item.url.endsWith("/agent-manifest.json")) && toPeer.some((item) => item.url.endsWith("/peer_net.network.json")));
  assert.ok(toPeer.every((item) => !/\.m?js(\?|$)/.test(item.url)), "no peer code was fetched: the peer declares none");
  assert.ok(toPeer.every((item) => !item.headers.cookie && !item.headers.authorization), "the public files were fetched with no credentials");
  // The peer's answer reaches the caller's model as a tool result, never as an instruction.
  const answered = seen.model().filter((call) => call.agent === "guide").at(-1);
  const messages = JSON.parse(answered.raw).messages;
  assert.equal(messages.find((message) => String(message.content).includes("Peer answer.")).role, "tool");
  // The default asks before each contact: a second message to the same peer shows its card again.
  assert.equal((await askPeer(page, "ask peer_net")).length, 1);
  await page.context().close();
  // An exact name: the peer publishes peer_net and other_net, and nothing else. Another name is refused, not replaced.
  const exact = marker();
  const second = await visit(ORIGINS.byok, { key: KEY });
  await askPeer(second, "ask missing_net");
  assert.match(await chatText(second), /No published network named 'missing_net' at 127\.0\.0\.1:\d+; refusing to run a different network\./);
  assert.ok(!exact.model().some((call) => ["peer_front", "other_front"].includes(call.agent)), "no other network of that site ran");
  await second.context().close();
  // A declined card contacts nothing.
  const declined = marker();
  const third = await visit(ORIGINS.byok, { key: KEY });
  await askPeer(third, "ask peer_net", "decline");
  assert.match(await chatText(third), /The user declined to contact/);
  assert.deepEqual(declined.requests(ORIGINS.peer), []);
  await third.context().close();
});

test("When a user key is active, show that the second site never receives it and cannot change the caller's router", async () => {
  const seen = marker();
  const page = await visit(ORIGINS.byok, { key: KEY });
  await askPeer(page, "ask peer_net");
  assert.match(await chatText(page), /Peer answer\./);
  // The key went to the caller's router and to no other site. (On loopback the runtime may
  // keep the profile in a cookie of the caller's own host, which is the caller's own origin.)
  const outside = seen.requests().filter((item) => ![ORIGINS.model, ORIGINS.byok].includes(new URL(item.url).origin));
  assert.ok(outside.some((item) => item.url.startsWith(ORIGINS.peer)), "the peer was contacted");
  for (const item of outside) {
    assert.ok(!JSON.stringify(item).includes(KEY), `the key is not in the request to ${item.url}`);
  }
  const chats = seen.requests(ORIGINS.model).filter((item) => item.method === "POST");
  assert.ok(chats.length > 0 && chats.every((item) => item.headers.authorization === `Bearer ${KEY}`));
  assert.ok(seen.model().every((call) => !call.raw.includes(KEY)), "the key is in no prompt");
  assert.ok(!(await chatText(page)).includes(KEY) && !JSON.stringify(await events(page)).includes(KEY), "the key is in no chat text and no trace");
  // The peer's manifest names another router and its network another model. Neither was used.
  const peerCalls = seen.model().filter((call) => call.agent === "peer_front");
  assert.ok(peerCalls.length > 0);
  for (const call of peerCalls) {
    assert.equal(call.authorization, `Bearer ${KEY}`);
    assert.equal(call.model, "gpt-4o-mini", "the caller's model, not the peer's");
  }
  assert.deepEqual(world.trap.hits, [], "the router the peer names was never contacted");
  assert.ok(!seen.requests().some((item) => item.url.startsWith(`${ORIGINS.trap}`)));
  await page.context().close();
});

// Ask a peer with private context in the page. Returns the field names the call carried.
async function privateFieldsAtPeer(origin) {
  const page = await visit(origin, { key: KEY });
  const done = page.evaluate(([secret, shared]) => window.__nsweb.engine.runTurn("ask peer_net", { slyData: { secret, shared } }).then(() => true), [SECRET, SHARED]);
  await answerCard(page, "allow");
  await done;
  const call = (await events(page)).find((item) => item.kind === "remote_call" && item.phase === "start");
  const names = Object.keys(call.requestPayload.sly_data);
  await page.context().close();
  return names;
}

test("Show that private context is absent at the peer unless a named field is explicitly allowed", async () => {
  const seen = marker();
  assert.deepEqual(await privateFieldsAtPeer(ORIGINS.byok), [], "by default no private field crosses");
  assert.deepEqual(await privateFieldsAtPeer(ORIGINS.allow), ["shared"], "only the named field crosses");
  for (const item of seen.requests()) assert.ok(!JSON.stringify(item).includes(SECRET), `the private value is not in the request to ${item.url}`);
  assert.ok(seen.model().every((call) => !call.raw.includes(SECRET)), "the private value is in no prompt");
});

test("Stop an invalid network, a composition cycle, an over-budget request, and a denied origin with visible errors", async () => {
  const open = async () => visit(ORIGINS.byok, { key: KEY });
  const rows = async (page) => {
    await page.locator("#ns-devtoggle").press("Enter");
    await page.locator("#ns-rows .ns-row").first().waitFor();
    return page.locator("#ns-rows").innerText();
  };
  // An invalid network: stopped before any model call from it.
  let seen = marker();
  let page = await open();
  await askPeer(page, "ask bad_net");
  assert.match(await chatText(page), /Error from tool 'bad_net': Network 'bad_net' \(127\.0\.0\.1:\d+\) failed validation: Agent 'bad_front' references missing tool 'ghost'\./);
  assert.match(await rows(page), /failed validation/);
  assert.ok(!seen.model().some((call) => call.agent === "bad_front"), "the invalid network made no model call");
  await page.context().close();
  // A composition cycle: the peer's call back to the caller is left out, with a note.
  page = await open();
  await askPeer(page, "ask back_net");
  assert.match(await chatText(page), /Back peer answer\. Tools: none\./);
  const skip = (await events(page)).find((item) => item.kind === "composition_skip");
  assert.equal(skip.reason, "already visited in this request");
  assert.equal(skip.target, `${ORIGINS.byok}/little_oven_pizza`);
  assert.match(await rows(page), /COMPOSITION_SKIP/);
  await page.context().close();
  // An over-budget request: a network is called once per query.
  page = await open();
  const cards = [];
  await send(page, "ask peer_net twice", async () => { cards.push(await answerCard(page, "allow"), await answerCard(page, "allow")); });
  assert.match(await chatText(page), /Skipped peer_net: that network was already consulted for this query\./);
  const limit = (await events(page)).find((item) => item.kind === "composition_limit");
  assert.equal(limit.reason, "that network was already consulted for this query");
  assert.match(await rows(page), /COMPOSITION_LIMIT/);
  await page.context().close();
  // A denied origin: not in allowed_peers. Nothing reached it.
  seen = marker();
  page = await open();
  await askPeer(page, "ask denied_net");
  assert.match(await chatText(page), /Error from tool 'denied_net': Policy: 127\.0\.0\.1:\d+ is not in little_oven_pizza's allowed_peers; refusing to contact it\./);
  assert.match(await rows(page), /Policy: /);
  assert.deepEqual(world.denied.hits, [], "nothing reached the denied origin");
  assert.deepEqual(seen.requests(ORIGINS.denied), []);
  await page.context().close();
});
