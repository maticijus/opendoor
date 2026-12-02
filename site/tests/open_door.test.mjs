// The parts that make Open Door more than the template: the check the bridge shares, the
// copies the site serves, the sentences for failed partner calls, and the public text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildDropin } from "../../scripts/build-dropin.mjs";
import { TEMPLATES, configuredDemoUrl, render } from "../../scripts/build-site.mjs";
import { ownOriginPartners } from "../../scripts/own-origin.mjs";
import { CATALOG } from "../rules.js";
import { StubDocument } from "./stub_document.mjs";

const root = new URL("../../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
globalThis.document = StubDocument.fromHtml(read("site/index.html"), "http://localhost:8080/");
const { checkAgentInterface, getFixText } = await import("../check-interface.js");
const { AssistantMount } = await import("../site.js");

const CALLER = "http://127.0.0.1:9";

// Serve a site folder to the check, as a fetch stand-in. A path in `missing` gets a 404.
function serve(folder, { missing = [], prefix = "" } = {}) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const path = new URL(url).pathname;
    if (new URL(url).origin !== CALLER || missing.includes(path) || !path.startsWith(prefix)) return new Response("no", { status: 404 });
    try {
      return new Response(read(`${folder}${path.slice(prefix.length)}`));
    } catch {
      return new Response("no", { status: 404 });
    }
  };
  return calls;
}

test("the files the site serves are the built copies", () => {
  for (const name of TEMPLATES) assert.equal(read(`site/${name}`), render(read(`site-src/${name}`), configuredDemoUrl()), `${name} is old, run: node scripts/build-site.mjs`);
  assert.equal(read("site/rules.js"), read("rules/rules.js"), "run: node scripts/build-site.mjs");
  assert.equal(read("site/opendoor-dropin.js"), read("dropin/opendoor-dropin.js"), "run: node scripts/build-site.mjs");
  assert.equal(read("dropin/opendoor-dropin.js"), buildDropin(), "run: npm run build:dropin");
  assert.equal(read("site/runtime/ui.js"), read("fixtures/site-fixed/runtime/ui.js"), "the page runs the fixed runtime");
});

test("the bridge read finds the known defects in a pre-fix site and gives the rules' fix text", async () => {
  const calls = serve("fixtures/site-prefix");
  const result = await checkAgentInterface({}, CALLER);
  assert.equal(result.ok, true);
  const ids = result.findings.map((item) => item.id);
  for (const id of ["D1", "D2", "D4", "CONSENT"]) {
    assert.ok(ids.includes(id), `${id} found`);
    assert.ok(result.report.includes(`${id} (from source, runtime/ui.js:`));
    assert.ok(result.report.includes(CATALOG[id].fix), `${id} fix text comes from the catalog`);
  }
  assert.ok(calls.length >= 3 && calls.every((call) => call.options.credentials === "omit" && call.options.redirect === "error"));
  assert.ok(calls.every((call) => new URL(call.url).origin === CALLER), "reads only the caller's origin");
});

test("a site in a folder is read when its folder address is given, and not found without it", async () => {
  serve("fixtures/site-prefix", { prefix: "/sub" });
  const lost = await checkAgentInterface({}, CALLER);
  assert.equal(lost.ok, false);
  assert.match(lost.reason, /HTTP 404\. If the site is in a folder, give its folder address\.$/);
  const found = await checkAgentInterface({ base: `${CALLER}/sub/` }, CALLER);
  assert.equal(found.ok, true);
  assert.ok(found.findings.some((item) => item.id === "D2"));
  assert.equal(found.checked, `${CALLER}/sub/`);
});

test("the bridge read finds none of the fixed ids in the fixed runtime", async () => {
  serve("fixtures/site-fixed");
  const result = await checkAgentInterface({}, CALLER);
  assert.equal(result.ok, true);
  for (const id of ["D1", "D2", "D4", "CONSENT"]) assert.ok(!result.findings.some((item) => item.id === id) && result.passed.includes(id), id);
});

test("a runtime file that cannot be read gives no finding and says so", async () => {
  serve("fixtures/site-prefix", { missing: ["/runtime/ui.js"] });
  const result = await checkAgentInterface({}, CALLER);
  assert.equal(result.ok, true);
  assert.ok(!result.findings.some((item) => /^D\d|CONSENT/.test(item.id)));
  assert.match(result.notice, /runtime\/ui\.js was not readable\. None of D1 to D12 or the consent card was checked\./);
  assert.ok(result.notChecked.includes("D1"));
});

test("a missing manifest is a reason, and a base on another origin is refused before any read", async () => {
  const calls = serve("fixtures/site-prefix", { missing: ["/agent-manifest.json"] });
  const missing = await checkAgentInterface({}, CALLER);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /Could not read/);
  calls.length = 0;
  for (const base of ["https://evil.example/", "javascript:alert(1)", "//evil.example/x"]) {
    const refused = await checkAgentInterface({ base }, CALLER);
    assert.equal(refused.ok, false, base);
  }
  assert.equal((await checkAgentInterface({}, "null")).ok, false);
  assert.equal(calls.length, 0);
});

test("fix text for ids comes from the catalog and skips unknown ids", () => {
  const result = getFixText({ ids: ["D2", "D9", "nope", "D2"] });
  assert.deepEqual(result.fixes.map((item) => item.id), ["D2", "D9"]);
  assert.equal(result.fixes[0].fix, CATALOG.D2.fix);
  assert.equal(getFixText({ ids: ["__proto__"] }).fixes.length, 0);
});

test("a failed call to another site becomes one plain sentence", () => {
  const say = (event) => AssistantMount.problemFrom(event)?.text ?? null;
  assert.equal(AssistantMount.problemFrom({ kind: "composition_skip", target: "https://demo.example/net" }).alert, false, "a pruned tool is a note");
  assert.equal(AssistantMount.problemFrom({ kind: "composition_limit", target: "https://demo.example/net" }).alert, true);
  assert.match(say({ kind: "tool", phase: "end", status: "error", error: "Policy: demo.example is not in open_door's allowed_peers; refusing to contact it." }), /did not contact demo\.example: it is not in the allowed partners/);
  assert.match(say({ kind: "remote_fetch", phase: "end", status: "error", peerOrigin: "demo.example", error: "No published network named 'x' at demo.example; refusing to run a different network." }), /could not run demo\.example: it publishes no network with that name/);
  assert.match(say({ kind: "remote_fetch", phase: "end", status: "error", peerOrigin: "demo.example", error: "HTTP 404" }), /could not read demo\.example: HTTP 404/);
  assert.match(say({ kind: "composition_skip", target: "https://demo.example/net" }), /skipped demo\.example: that site is already in this request's call chain/);
  assert.match(say({ kind: "composition_limit", target: "https://demo.example/net", reason: "the per-network limit was reached" }), /skipped demo\.example: the per-network limit was reached/);
  assert.equal(say({ kind: "tool", phase: "end", status: "error", error: "something else" }), null);
  assert.equal(say({ kind: "tool", phase: "start" }), null);
});

test("public text has no em or en dash and no private name", () => {
  for (const file of ["site/index.html", "site/site.js", "site/site-data.js", "site/site-actions.js", "site/check-interface.js", "site/open_door.hocon", "site/bridge/bridge-actions.js", "site/agent-manifest.json"]) {
    const text = read(file);
    assert.ok(!/[\u2013\u2014]/.test(text), `${file} has an em or en dash`);
    assert.ok(!/PR [AB]\b|\/Users\/|maticjezersek/.test(text), `${file} has a private name or path`);
  }
});

test("with no demo address the build ships no demo_asker, no allowed peer and no demo step", () => {
  const hocon = render(read("site-src/open_door.hocon"), "");
  assert.ok(!hocon.includes("demo_asker") && !hocon.includes("link_labels\": {{"));
  assert.deepEqual(JSON.parse(render(read("site-src/agent-manifest.json"), "")).allowed_peers, []);
  assert.ok(!render(read("site-src/index.html"), "").includes("demo pizza site"));
  assert.ok(render(read("site-src/site-data.js"), "").includes("static DEMO = null;"));
  const withDemo = render(read("site-src/agent-manifest.json"), "https://demo.example/opendoor-demo");
  assert.deepEqual(JSON.parse(withDemo).allowed_peers, ["https://demo.example"]);
  assert.ok(render(read("site-src/open_door.hocon"), "https://demo.example/opendoor-demo").includes('"https://demo.example/opendoor-demo/little_oven_pizza": "Demo pizza site"'));
});

test("the gate check fails when a partner has the site's own origin", () => {
  const manifest = { allowed_peers: ["https://example.org"] };
  const network = { link_labels: { "https://example.org/demo/net": "Demo" }, tools: [{ tools: ["interface_checker", "https://example.org/demo/net"] }] };
  assert.deepEqual(ownOriginPartners("https://example.org", manifest, network), ["https://example.org", "https://example.org/demo/net"]);
  assert.deepEqual(ownOriginPartners("https://open-door.example", manifest, network), []);
  assert.deepEqual(ownOriginPartners("http://127.0.0.1:8220", JSON.parse(read("site/agent-manifest.json")), JSON.parse(read("site/open_door.network.json"))), []);
});
