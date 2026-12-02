// Address pinning of a URL target, and the bidi marks in clean() and toJson().
// No traffic leaves this machine: names resolve through a stub lookup, and every connection goes
// to a loopback listener. Loopback ports from OPENDOOR_TEST_PORT, offsets 35 to 38 (see test/helpers/ports.mjs).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BASE as TEST_BASE } from "./helpers/ports.mjs";
import { isInternal, isLoopback, pinnedLookup, pinTarget, resolverArgs } from "../cli/pin.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLI = path.join(ROOT, "cli/opendoor.mjs");
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const BASE = TEST_BASE + 35;
const PUBLIC = "93.184.216.34";

const opendoor = (...args) => {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", timeout: 170000 });
  return { status: run.status, out: run.stdout, err: run.stderr };
};
const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
});
// A lookup that answers from a list, one entry per call, and counts its calls. A call past the end fails the test.
const sequence = (...answers) => {
  const lookup = async (host) => {
    lookup.hosts.push(host);
    const next = answers[lookup.hosts.length - 1];
    assert.ok(next, `a second lookup of ${host}`);
    return next.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  lookup.hosts = [];
  return lookup;
};
const noLookup = sequence();

test("isInternal: loopback, private, link-local, unspecified, and IPv4 inside IPv6", () => {
  for (const address of [
    "127.0.0.1", "127.9.9.9", "0.0.0.0", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.100.100.200", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.0.8",
    "::1", "::", "fe80::1", "febf::1", "fc00::1", "fd12:3456::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:a9fe:a9fe", "::127.0.0.1", "64:ff9b::a00:1", "ff02::1", "fec0::1", "2002:7f00:1::1", "2002:a9fe:a9fe::", "0:0:0:0:0:ffff:7f00:1", "64:ff9b:1::a00:1", "64:ff9b:1::7f00:1", "::ffff:0:7f00:1", "::ffff:0:a00:1",
  ]) assert.equal(isInternal(address), true, address);
  for (const address of [PUBLIC, "8.8.8.8", "172.32.0.1", "172.15.0.1", "100.63.0.1", "2606:4700::1111", "2001:db8::1", "2002:808:808::1", "198.20.0.1", "::ffff:8.8.8.8", "::ffff:808:808", "64:ff9b::808:808", "64:ff9b:1::808:808", "::ffff:0:808:808"]) {
    assert.equal(isInternal(address), false, address);
  }
  assert.equal(isInternal("not an address"), true);
});

test("isLoopback: only loopback, also inside IPv6", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1"]) assert.equal(isLoopback(address), true, address);
  for (const address of ["10.0.0.1", "0.0.0.0", "::", "::ffff:10.0.0.1", "fe80::1", PUBLIC]) assert.equal(isLoopback(address), false, address);
});

test("a target whose name resolves to a loopback, private or link-local address is refused before any request", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.0.7", "169.254.169.254", "0.0.0.0", "::1", "fd00::5", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254"]) {
    const lookup = sequence([address]);
    await assert.rejects(pinTarget("http://shop.example/", { lookup }), /shop\.example resolves to .*, an internal address \(loopback, private, link-local, multicast or reserved\)\. Nothing was checked\. Use --allow-private/, address);
    assert.deepEqual(lookup.hosts, ["shop.example"]);
  }
});

test("one internal answer among public ones refuses the target, in any position", async () => {
  await assert.rejects(pinTarget("http://shop.example/", { lookup: sequence([PUBLIC, "10.0.0.1"]) }), /resolves to 10\.0\.0\.1/);
  await assert.rejects(pinTarget("http://shop.example/", { lookup: sequence(["10.0.0.1", PUBLIC]) }), /resolves to 10\.0\.0\.1/);
  await assert.rejects(pinTarget("http://shop.example/", { lookup: sequence([PUBLIC, "::ffff:127.0.0.1"]) }), /resolves to ::ffff:127\.0\.0\.1/);
});

test("a name that does not resolve is named and nothing is checked", async () => {
  await assert.rejects(pinTarget("http://shop.example/", { lookup: async () => { throw new Error("ENOTFOUND"); } }), /Cannot resolve shop\.example\. Nothing was checked\./);
  await assert.rejects(pinTarget("http://shop.example/", { lookup: async () => [] }), /Cannot resolve shop\.example/);
});

test("an address written in decimal, octal, hex or IPv6 form is judged by the address it means", async () => {
  // The URL parser turns every one of these into the address it means; none of them is looked up.
  for (const target of [
    "http://2852039166/", "http://0251.0376.0251.0376/", "http://0xa9fea9fe/", "http://169.254.169.254/", "http://167772161/", "http://012.0.0.1/",
    "http://0/", "http://[::ffff:10.0.0.1]/", "http://[::ffff:169.254.169.254]/", "http://[fe80::1]/", "http://[fd00::1]/", "http://[::]/",
  ]) {
    await assert.rejects(pinTarget(target, { lookup: noLookup }), / is an internal address \(loopback, private, link-local, multicast or reserved\)\. Nothing was checked\./, target);
  }
  assert.deepEqual(noLookup.hosts, []);
});

test("a loopback name or address typed by the user needs no flag and no lookup, in every spelling", async () => {
  for (const target of [
    "http://127.0.0.1:8080/", "http://2130706433/", "http://0177.0.0.1/", "http://0x7f.1/", "http://127.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/",
    "http://localhost/", "http://LOCALHOST:3000/", "http://shop.localhost/",
  ]) assert.equal(await pinTarget(target, { lookup: noLookup }), null, target);
  assert.equal(await pinTarget("fixtures/site-prefix", { lookup: noLookup }), null);
  assert.deepEqual(noLookup.hosts, []);
});

test("a name that only looks like a loopback name is looked up and refused", async () => {
  for (const host of ["evillocalhost", "localhost.evil.example", "xlocalhost.example"]) {
    await assert.rejects(pinTarget(`http://${host}/`, { lookup: sequence(["127.0.0.1"]) }), /an internal address/, host);
  }
});

test("--allow-private on the command line lets an internal host through to the request", async () => {
  // 0.0.0.0 is internal but not loopback by the check; on this machine it reaches the loopback listener.
  const seen = [];
  const { server, port } = await listen((request, response) => { seen.push(request.url); response.statusCode = 404; response.end("no"); });
  try {
    // The listener lives in this process, so the CLI must run without blocking the event loop.
    const run = async (...args) => {
      const child = spawn(process.execPath, [CLI, "check", `http://0.0.0.0:${port}/`, "--static", ...args], { cwd: ROOT });
      let err = "";
      child.stderr.on("data", (chunk) => { err += chunk; });
      const [status] = await once(child, "close");
      return { status, err };
    };
    const refused = await run();
    assert.equal(refused.status, 2);
    assert.match(refused.err, /Use --allow-private/);
    assert.deepEqual(seen, []);
    const allowed = await run("--allow-private");
    assert.doesNotMatch(allowed.err, /Use --allow-private/);
    assert.ok(seen.length > 0, "the request reached the listener");
  } finally { server.close(); }
});

test("--allow-private lets an internal answer through and pins it", async () => {
  const pin = await pinTarget("http://intranet.example/", { lookup: sequence(["10.0.0.1", "10.0.0.2"]), allowPrivate: true });
  assert.deepEqual(pin, { host: "intranet.example", address: "10.0.0.1" });
  assert.deepEqual(await pinTarget("http://10.0.0.5/", { lookup: noLookup, allowPrivate: true }), { host: "10.0.0.5", address: "10.0.0.5" });
});

test("a name that answers public once is pinned to that answer and looked up once, so a later private answer is never asked", async () => {
  const lookup = sequence([PUBLIC], ["127.0.0.1"]); // the second answer is the rebound, private one
  const pin = await pinTarget("https://rebind.example/path", { lookup });
  assert.deepEqual(pin, { host: "rebind.example", address: PUBLIC });
  assert.deepEqual(lookup.hosts, ["rebind.example"], "the host was looked up more than once");
  assert.deepEqual(resolverArgs(pin), [`--host-resolver-rules=MAP rebind.example ${PUBLIC}`]);
  assert.deepEqual(resolverArgs({ host: "v6.example", address: "2606:4700::1111" }), ["--host-resolver-rules=MAP v6.example [2606:4700::1111]"]);
  assert.deepEqual(resolverArgs(null), []);
  // Whatever name the socket asks for, the pinned lookup answers the pinned address.
  const answer = (options) => new Promise((resolve) => pinnedLookup(pin)("rebind.example", options, (...args) => resolve(args)));
  assert.deepEqual(await answer({}), [null, PUBLIC, 4]);
  assert.deepEqual(await answer({ all: true }), [null, [{ address: PUBLIC, family: 4 }]]);
});

test("the static reader connects to the pinned address with the name in the Host header, not to a later answer", async () => {
  const { reader } = await import("../cli/static.mjs");
  const seen = [];
  const site = await listen((request, response) => { seen.push(request.headers.host); response.end('{"ok":true}'); });
  // First answer 127.0.0.1 (the listener, allowed by --allow-private); the rebound answer ::1 has no listener.
  const lookup = sequence(["127.0.0.1"], ["::1"]);
  try {
    const target = `http://rebind.test:${site.port}/`;
    const pin = await pinTarget(target, { lookup, allowPrivate: true });
    const read = reader(target, pin);
    assert.equal(await read("a.json"), '{"ok":true}');
    assert.equal(await read("b.json"), '{"ok":true}');
    assert.deepEqual(seen, [`rebind.test:${site.port}`, `rebind.test:${site.port}`]);
    assert.deepEqual(lookup.hosts, ["rebind.test"]);
  } finally {
    site.server.closeAllConnections();
    site.server.close();
  }
});

test("a redirect to another origin is still not followed when the target is pinned", async () => {
  const { reader } = await import("../cli/static.mjs");
  const other = [];
  const outside = await listen((request, response) => { other.push(request.url); response.end("{}"); });
  const site = await listen((request, response) => response.writeHead(302, { Location: `http://rebind.test:${outside.port}/x.json` }).end());
  try {
    const target = `http://rebind.test:${site.port}/`;
    const read = reader(target, await pinTarget(target, { lookup: sequence(["127.0.0.1"]), allowPrivate: true }));
    assert.equal(await read("jump.json"), null);
    assert.deepEqual(other, []);
  } finally {
    site.server.closeAllConnections();
    site.server.close();
    outside.server.close();
  }
});

test("the browser run and --static resolve a URL target once and reach the site through the pinned address", async () => {
  const { checkBrowser } = await import("../cli/browser.mjs");
  const { checkStatic } = await import("../cli/static.mjs");
  const folder = mkdtempSync(path.join(tmpdir(), "opendoor-test-pin-"));
  const home = mkdtempSync(path.join(tmpdir(), "opendoor-test-pin-home-"));
  cpSync(path.join(ROOT, "fixtures/site-prefix"), folder, { recursive: true });
  const site = spawn(process.execPath, [SERVE, folder, "--port", String(BASE), "--log", path.join(home, "requests.jsonl")], { env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "inherit"] });
  try {
    await once(site.stdout, "data");
    site.stdout.resume();
    // The name exists nowhere else: only the pin can take the browser and the reader to 127.0.0.1.
    const lookup = sequence(["127.0.0.1"], ["::1"]);
    const result = await checkBrowser(`http://rebind.test:${BASE}/`, { port: BASE + 1, lookup, allowPrivate: true });
    assert.ok(result.findings.length >= 11, `${result.findings.length} findings`);
    assert.ok(result.probes.states.ready, "the page never reached the ready state");
    assert.ok(result.passed.length + result.findings.length > 0);
    assert.deepEqual(lookup.hosts, ["rebind.test"]);
    // --static reads the same site through the same kind of pin.
    const statically = sequence(["127.0.0.1"], ["::1"]);
    const files = await checkStatic(`http://rebind.test:${BASE}/`, { lookup: statically, allowPrivate: true });
    assert.ok(files.findings.length > 0, "--static read nothing through the pin");
    assert.deepEqual(statically.hosts, ["rebind.test"]);
  } finally {
    site.kill();
    rmSync(folder, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("a URL whose host is an internal address is refused with exit 2 in both modes, and --help names the flag", () => {
  for (const host of ["10.0.0.1", "169.254.169.254", "2852039166", "0251.0376.0251.0376", "[::ffff:10.0.0.1]", "[fd00::1]", "0.0.0.0"]) {
    for (const flags of [[], ["--static"]]) {
      const run = opendoor("check", `http://${host}:${BASE + 2}/`, ...flags, "--port", String(BASE + 1));
      assert.equal(run.status, 2, `${host} ${flags.join()}`);
      assert.match(run.err, / an internal address \(loopback, private, link-local, multicast or reserved\)\. Nothing was checked\. Use --allow-private/);
      assert.doesNotMatch(run.err, /Usage:/);
      assert.equal(run.out, "");
    }
  }
  assert.match(opendoor("--help").out, /--allow-private/);
});

test("clean() and toJson() remove or escape bidi marks and other format characters", async () => {
  const { clean, toJson } = await import("../cli/clean.mjs");
  const text = "a‮b‬c⁦d⁩e‏f؜g‍h\u{e0001}i﻿j";
  assert.equal(clean(text), "abcdefghij");
  const json = toJson({ text });
  assert.doesNotMatch(json, /\p{Cf}/u);
  assert.match(json, /a\\u202eb\\u202cc\\u2066d\\u2069e\\u200ff\\u061cg\\u200dh\\udb40\\udc01i\\ufeffj/);
  assert.equal(JSON.parse(json).text, text);
});
