// The opendoor CLI: exit codes, --json, --static on the two fixtures, browser runs, the
// network, Worker, WebRTC and signal limits. The rules themselves are tested in rules.test.mjs and
// fixtures.test.mjs. Nothing here leaves loopback. Browser runs use the ports from
// OPENDOOR_TEST_PORT, offsets 26 to 34 (see test/helpers/ports.mjs).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import dgram from "node:dgram";
import net from "node:net";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BASE as TEST_BASE } from "./helpers/ports.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLI = path.join(ROOT, "cli/opendoor.mjs");
const FIXED = ["D1", "D2", "D4", "CONSENT"];
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const BASE = TEST_BASE + 26;

function opendoor(...args) {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", timeout: 170000 });
  return { status: run.status, out: run.stdout, err: run.stderr };
}
// The same run without blocking this process, so a loopback listener here keeps answering.
function opendoorAsync(args, options = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], ...options });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  const done = new Promise((resolve) => child.on("close", (status) => resolve({ status, out, err })));
  // "exit" does not wait for the pipes, which an orphaned server would hold open.
  const exited = new Promise((resolve) => child.on("exit", (status) => resolve(status)));
  return { child, done, exited };
}
const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
});
const canConnect = (port) => new Promise((resolve) => {
  const socket = net.connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});
const scratch = (name) => mkdtempSync(path.join(tmpdir(), `opendoor-test-${name}-`));
const ids = (result) => [...new Set(result.findings.map((item) => item.id))].sort();

test("exit code is 1 when there are findings, and 2 when --static checked only the public files", () => {
  const withFindings = opendoor("check", "fixtures/site-prefix", "--static");
  assert.equal(withFindings.status, 1);
  assert.match(withFindings.out, /^D1 /m);
  // F1 and F2 pass but none of D1 to D12 or the consent card was checked: that is not a clean run.
  const publicOnly = scratch("public-only");
  try {
    for (const file of ["agent-manifest.json", "little_oven_pizza.network.json"]) cpSync(path.join(ROOT, "fixtures/site-fixed", file), path.join(publicOnly, file));
    const none = opendoor("check", publicOnly, "--static");
    assert.equal(none.status, 2);
    assert.match(none.out, /Findings: 0/);
    assert.match(none.out, /Passed: F1, F2/);
    assert.match(none.out, /None of D1 to D12 or the consent card was checked/);
  } finally {
    rmSync(publicOnly, { recursive: true, force: true });
  }
});

test("when nothing was checked the notice comes first and the exit code is 2", () => {
  const empty = scratch("empty");
  try {
    const text = opendoor("check", empty, "--static");
    assert.equal(text.status, 2);
    const notice = "runtime/ui.js was not readable. None of D1 to D12 or the consent card was checked.";
    assert.ok(text.out.includes(notice), text.out);
    assert.ok(text.out.indexOf(notice) < text.out.indexOf("Findings: 0"));
    const json = JSON.parse(opendoor("check", empty, "--static", "--json").out);
    assert.ok(json.notice.includes(notice));
    assert.deepEqual(json.findings, []);
    assert.deepEqual(json.passed, []);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  const missing = opendoor("check", path.join(ROOT, "no-such-folder"), "--static");
  assert.equal(missing.status, 2);
  assert.match(missing.err, /Cannot read .*no-such-folder.*Nothing was checked/);
  assert.doesNotMatch(missing.err, /Usage:/);
});

test("--help prints the usage and exits 0", () => {
  const run = opendoor("--help");
  assert.equal(run.status, 0);
  assert.match(run.out, /Usage:/);
  assert.match(run.out, /Exit 2 when nothing was checked/);
  assert.match(run.out, /--static, exit 2 also when none of D1 to D12/);
  assert.match(run.out, /Exit 130 after SIGINT and 143 after SIGTERM/);
});

test("a bad command or option exits 2 with the usage", () => {
  for (const args of [["nope"], ["check"], ["check", "x", "--bogus"], ["check", "x", "--port", "80"]]) {
    const run = opendoor(...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.match(run.err, /Usage:/);
  }
});

test("--json prints one parseable result in the result format of the rules", () => {
  const run = opendoor("check", "fixtures/site-prefix", "--static", "--json");
  const result = JSON.parse(run.out);
  assert.equal(result.mode, "static");
  assert.ok(Array.isArray(result.passed) && Array.isArray(result.notChecked));
  for (const item of result.findings) for (const key of ["id", "where", "evidence", "fix", "detail"]) assert.ok(item[key], `${item.id} ${key}`);
});

test("--static on the two fixtures judges the runtime source and the public files", () => {
  const before = JSON.parse(opendoor("check", "fixtures/site-prefix", "--static", "--json").out);
  assert.deepEqual(ids(before), ["CONSENT", "D1", "D10", "D12", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
  assert.ok(before.findings.every((item) => item.evidence === "from source"));
  const after = JSON.parse(opendoor("check", "fixtures/site-fixed", "--static", "--json").out);
  assert.deepEqual(ids(after), ["D10", "D12", "D3", "D5", "D6", "D7", "D8"]);
  for (const id of FIXED) assert.ok(after.passed.includes(id), id);
});

test("with a browser the pre-fix fixture shows 11 or more ids and the fixed one none of the fixed ids", () => {
  const before = JSON.parse(opendoor("check", "fixtures/site-prefix", "--json", "--port", String(BASE)).out);
  assert.ok(ids(before).length >= 11, ids(before).join(" "));
  assert.ok(before.findings.some((item) => item.evidence === "seen in page"));
  assert.ok(before.probes.states.ready.tree && Array.isArray(before.probes.states.ready.live));
  const after = JSON.parse(opendoor("check", "fixtures/site-fixed", "--json", "--port", String(BASE)).out);
  assert.deepEqual(FIXED.filter((id) => ids(after).includes(id)), []);
});

test("a file name in the manifest cannot leave the site folder", async () => {
  const { reader } = await import("../cli/static.mjs");
  const read = reader(path.join(ROOT, "fixtures/site-prefix"));
  assert.ok(await read("agent-manifest.json"));
  assert.equal(await read("../site-fixed/agent-manifest.json"), null);
  assert.equal(await read("/etc/hosts"), null);
});

test("a reader asks only the origin it was given, also across a redirect", async () => {
  const { reader } = await import("../cli/static.mjs");
  const other = [];
  const outside = await listen((request, response) => { other.push(request.url); response.end("{}"); });
  const site = await listen((request, response) => {
    if (request.url === "/jump.json") return response.writeHead(302, { Location: `http://127.0.0.1:${outside.port}/via-redirect.json` }).end();
    return response.end("{}");
  });
  try {
    const read = reader(`http://127.0.0.1:${site.port}/`);
    assert.equal(await read("ok.json"), "{}");
    assert.equal(await read(`http://127.0.0.1:${outside.port}/absolute.json`), null);
    assert.equal(await read(`//127.0.0.1:${outside.port}/relative.json`), null);
    assert.equal(await read("jump.json"), null);
    assert.deepEqual(other, []);
  } finally {
    site.server.close();
    outside.server.close();
  }
});

test("a reader stops at the byte cap of decoded data, also for a body that never ends or inflates without end", async () => {
  const { reader } = await import("../cli/static.mjs");
  const endless = (encode) => (request, response) => {
    const source = new Readable({ read() { this.push(Buffer.alloc(65536, 97)); } });
    response.writeHead(200, encode ? { "content-encoding": "gzip" } : {});
    (encode ? source.pipe(zlib.createGzip()) : source).pipe(response);
    response.on("close", () => source.destroy());
  };
  const site = await listen((request, response) => endless(request.url === "/gzip.json")(request, response));
  try {
    const read = reader(`http://127.0.0.1:${site.port}/`);
    for (const file of ["plain.json", "gzip.json"]) {
      const started = Date.now();
      assert.equal(await read(file), null, file);
      assert.ok(Date.now() - started < 5000, `${file} was read until the timeout`);
    }
  } finally {
    site.server.closeAllConnections();
    site.server.close();
  }
});

test("a reader refuses a body of MAX_BYTES + 1 and reads one of MAX_BYTES", async () => {
  const { reader } = await import("../cli/static.mjs");
  const site = await listen((request, response) => response.end(Buffer.alloc(request.url === "/over.json" ? 2_000_001 : 2_000_000, 97)));
  try {
    const read = reader(`http://127.0.0.1:${site.port}/`);
    assert.equal(await read("over.json"), null);
    assert.equal((await read("exact.json"))?.length, 2_000_000);
  } finally {
    site.server.closeAllConnections();
    site.server.close();
  }
});

test("the browser run reaches only the site and the stub model, also from a Worker, WebRTC and a service worker", async () => {
  const hits = [];
  const sockets = new Set();
  const datagrams = [];
  const outside = await listen((request, response) => { hits.push(request.url); response.end(); });
  outside.server.on("connection", (socket) => sockets.add(socket));
  const stun = dgram.createSocket("udp4");
  stun.on("message", (message) => datagrams.push(message.length));
  await new Promise((resolve) => stun.bind(0, "127.0.0.1", resolve));
  const folder = scratch("leak");
  const home = scratch("leak-home");
  const log = path.join(home, "requests.jsonl");
  const site = spawn(process.execPath, [SERVE, folder, "--port", String(BASE + 7), "--log", log], { env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "inherit"] });
  try {
    cpSync(path.join(ROOT, "fixtures/site-prefix"), folder, { recursive: true });
    const there = `127.0.0.1:${outside.port}`;
    writeFileSync(path.join(folder, "probe.js"), [
      `new WebSocket("ws://${there}/ws");`,
      `fetch("http://${there}/fetch", { mode: "no-cors" }).catch(() => {});`,
      `navigator.serviceWorker?.register("/sw.js").catch(() => {});`,
      `const inWorker = 'new WebSocket("ws://${there}/worker-ws"); fetch("http://${there}/worker-fetch", { mode: "no-cors" }).catch(() => {});';`,
      `new Worker(URL.createObjectURL(new Blob([inWorker])));`,
      `new Worker("/w.js");`,
      `const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${stun.address().port}" }] });`,
      `peer.createDataChannel("x");`,
      `peer.createOffer().then((offer) => peer.setLocalDescription(offer));`,
    ].join("\n"));
    writeFileSync(path.join(folder, "w.js"), `new WebSocket("ws://${there}/file-worker-ws");\n`);
    // The service worker opens a socket and, when it runs at all, asks the site for /sw-ran.
    writeFileSync(path.join(folder, "sw.js"), [
      `self.addEventListener("install", () => { new WebSocket("ws://${there}/sw-ws"); fetch("/sw-ran").catch(() => {}); });`,
      `self.addEventListener("activate", () => { new WebSocket("ws://${there}/sw-ws"); fetch("/sw-ran").catch(() => {}); });`,
    ].join("\n"));
    const page = path.join(folder, "index.html");
    writeFileSync(page, readFileSync(page, "utf8").replace("</body>", '<script type="module" src="probe.js"></script></body>'));
    await once(site.stdout, "data");
    site.stdout.resume();
    const run = await opendoorAsync(["check", `http://127.0.0.1:${BASE + 7}/`, "--json", "--port", String(BASE + 3)]).done;
    assert.equal(run.status, 1, run.err);
    assert.ok(JSON.parse(run.out).findings.length);
    const seen = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line).path);
    assert.ok(seen.includes("/probe.js"), "the probe page was not loaded");
    assert.ok(!seen.includes("/sw-ran") && !seen.includes("/sw.js"), "a service worker ran");
    assert.equal(sockets.size, 0, "the listener got a connection");
    assert.deepEqual(hits, []);
    assert.deepEqual(datagrams, [], "the STUN listener got a datagram");
  } finally {
    site.kill();
    stun.close();
    outside.server.close();
    rmSync(folder, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("every proxy bypass rule carries a port, also for a URL target written without one", async () => {
  const { bypassList } = await import("../cli/browser.mjs");
  // A rule without a port lets a page, or a Worker, reach every other port of that host.
  assert.equal(bypassList(["http://127.0.0.1/", "http://127.0.0.1:8321"]), "<-loopback>;127.0.0.1:80;127.0.0.1:8321");
  assert.equal(bypassList(["https://shop.example/", "http://localhost:80/x", "https://shop.example:8443/"]), "<-loopback>;shop.example:443;localhost:80;shop.example:8443");
});

test("a target host with ; , or * is refused with exit 2 and a plain message", () => {
  for (const host of ["a;*;b.localhost:8753", "a,b.localhost:8753", "a*b.localhost:8753", "a;b.localhost"]) {
    const run = opendoor("check", `http://${host}/`, "--port", String(BASE + 3));
    assert.equal(run.status, 2, host);
    assert.match(run.err, /character that is not allowed \(; , or \*\)\. Nothing was checked\./, host);
    assert.doesNotMatch(run.err, /Usage:/);
  }
});

test("a URL that does not parse is named with exit 2, in both modes", () => {
  for (const flags of [[], ["--static"]]) {
    const run = opendoor("check", "http://a b/", ...flags, "--port", String(BASE + 3));
    assert.equal(run.status, 2, flags.join());
    assert.equal(run.err.trim(), "Cannot read the URL http://a b/. Nothing was checked.");
  }
});

test("--json escapes DEL and the C1 range; text mode and stderr drop them", () => {
  const folder = path.join(scratch("c1"), "a\u009bb\u007fc\u001bd");
  mkdirSync(folder);
  try {
    const json = opendoor("check", folder, "--static", "--json");
    assert.doesNotMatch(json.out, /[\u007f-\u009f]/);
    assert.match(json.out, /a\\u009bb\\u007fc\\u001bd/);
    assert.equal(JSON.parse(json.out).target, folder);
    const text = opendoor("check", folder, "--static");
    assert.doesNotMatch(text.out + text.err, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  } finally {
    rmSync(path.dirname(folder), { recursive: true, force: true });
  }
});

test("a page that throws prints a plain sentence, with no text or control character from the page", async () => {
  const folder = scratch("throwing");
  try {
    cpSync(path.join(ROOT, "fixtures/site-prefix"), folder, { recursive: true });
    const page = path.join(folder, "index.html");
    const evil = String.raw`\x1b]8;;http://evil.invalid/\x07CLICK HERE\x1b[2J\x1b[31m`;
    const hook = `<script>Object.defineProperty(window, "__nsweb", { configurable: true, get() { throw new Error("${evil}"); }, set() {} });</script>`;
    writeFileSync(page, readFileSync(page, "utf8").replace("<head>", `<head>${hook}`));
    const run = await opendoorAsync(["check", folder, "--port", String(BASE + 4)]).done;
    assert.equal(run.status, 2, run.err);
    assert.equal(run.err.trim(), "The page stopped the check with an error, so nothing was checked.");
    assert.doesNotMatch(run.err, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|evil|waitForFunction/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a page with no assistant widget is named, with no usage text", async () => {
  const folder = scratch("nowidget");
  try {
    writeFileSync(path.join(folder, "index.html"), "<!doctype html><title>x</title><p>No assistant here.</p>");
    const run = await opendoorAsync(["check", folder, "--port", String(BASE + 4)]).done;
    assert.equal(run.status, 2);
    assert.match(run.err, /No Open Door assistant widget \(#ns-input\) on this page, so nothing was checked\./);
    assert.doesNotMatch(run.err, /Usage:|waitForSelector|Call log/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

async function signalRun(signal, code, afterMs) {
  const port = BASE + 6;
  const temp = scratch("signal");
  const { child, exited } = opendoorAsync(["check", "fixtures/site-prefix", "--port", String(port)], { env: { ...process.env, TMPDIR: temp } });
  try {
    for (let tries = 0; !(await canConnect(port)); tries++) {
      assert.ok(tries < 600, "the site server never came up");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (afterMs) await new Promise((resolve) => setTimeout(resolve, afterMs));
    child.kill(signal);
    assert.equal(await exited, code);
    assert.equal(await canConnect(port), false, "the site server is still listening");
    assert.deepEqual(readdirSync(temp), []);
  } finally {
    child.kill("SIGKILL");
    // An orphaned server would hold these pipes and keep this test file from ending.
    child.stdout.destroy();
    child.stderr.destroy();
    rmSync(temp, { recursive: true, force: true });
  }
}

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  test(`${signal} to the CLI process alone stops the server, removes the temp folder and exits ${code}`, () => signalRun(signal, code, 0));
}

// A static server of one fixture that calls onRequest(path) before it answers. A signal sent from
// there lands on a request the browser made, so the moment follows the run, not a clock.
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const serveFixture = (folder, onRequest) => listen((request, response) => {
  const name = new URL(request.url, "http://x").pathname;
  onRequest(name);
  try {
    const file = path.join(folder, name.endsWith("/") ? `${name}index.html` : name);
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  } catch { response.writeHead(404).end(); }
});

// Signal the CLI when the browser first asks the site for `trigger`. Resolves with the paths seen.
async function signalOnRequest(trigger, signal, code) {
  const temp = scratch("signal-event");
  const seen = [];
  let child;
  let fired = false;
  const site = await serveFixture(path.join(ROOT, "fixtures/site-prefix"), (name) => {
    seen.push(name);
    if (name === trigger && !fired) { fired = true; child.kill(signal); }
  });
  const run = opendoorAsync(["check", `http://127.0.0.1:${site.port}/`, "--port", String(BASE + 3)], { env: { ...process.env, TMPDIR: temp } });
  child = run.child;
  try {
    const done = await run.done;
    assert.ok(fired, `the browser never asked for ${trigger}: ${seen.join(" ")}`);
    assert.equal(done.status, code, done.err);
    assert.equal(done.err, "");
    assert.deepEqual(readdirSync(temp), []);
    return seen;
  } finally {
    child.kill("SIGKILL");
    site.server.closeAllConnections();
    site.server.close();
    rmSync(temp, { recursive: true, force: true });
  }
}

test("a signal on the first request of the browser phase exits 130 or 143, never 2", async () => {
  // Each trigger is a request the page makes while the browser starts and drives, in this order.
  for (const trigger of ["/", "/runtime/index.js", "/site.js"]) await signalOnRequest(trigger, "SIGINT", 130);
  await signalOnRequest("/", "SIGTERM", 143);
  await signalOnRequest("/site.js", "SIGTERM", 143);
});

// Folder mode: the CLI starts the site server itself. A signal that lands on the first request to the
// stub model comes when the browser is running, and the site server must be gone afterwards. The hook
// is a preload in the CLI process only; the site server child has its own environment.
test("a signal on the first request to the stub model stops the site server too", async () => {
  const port = BASE + 6;
  const temp = scratch("signal-model");
  const hook = path.join(temp, "hook.mjs");
  writeFileSync(hook, [
    'import http from "node:http";',
    "let fired = false;",
    "const emit = http.Server.prototype.emit;",
    "http.Server.prototype.emit = function (name, ...rest) {",
    `  if (name === "request" && !fired && this.address()?.port === ${port + 1}) { fired = true; process.kill(process.pid, "SIGINT"); }`,
    "  return emit.call(this, name, ...rest);",
    "};",
  ].join("\n"));
  const work = path.join(temp, "work");
  mkdirSync(work);
  const run = opendoorAsync(["check", "fixtures/site-prefix", "--port", String(port)], { env: { ...process.env, TMPDIR: work, NODE_OPTIONS: `--import=${pathToFileURL(hook).href}` } });
  try {
    const done = await run.done;
    assert.equal(done.status, 130, done.err);
    assert.equal(done.err, "");
    assert.equal(await canConnect(port), false, "the site server is still listening");
    assert.deepEqual(readdirSync(work), []);
  } finally {
    run.child.kill("SIGKILL");
    rmSync(temp, { recursive: true, force: true });
  }
});

// A preload for the CLI process only. `body` runs in it; the site server child has its own environment.
function withHook(name, body, check) {
  return async () => {
    const temp = scratch(name);
    const work = path.join(temp, "work");
    mkdirSync(work);
    writeFileSync(path.join(temp, "hook.mjs"), body(temp));
    try {
      await check({ temp, work, env: { ...process.env, TMPDIR: work, NODE_OPTIONS: `--import=${pathToFileURL(path.join(temp, "hook.mjs")).href}` } });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  };
}

// The signal lands right after the site server is spawned, before it printed its ready line. The
// child must be stopped anyway: its PID is gone after the CLI exits.
test("a signal right after the site server is spawned does not leave the server running", withHook("signal-spawn", (temp) => [
  'import cp from "node:child_process";',
  'import { writeFileSync } from "node:fs";',
  'import { syncBuiltinESMExports } from "node:module";',
  "const spawn = cp.spawn;",
  "cp.spawn = function (...args) {",
  "  const child = spawn.apply(this, args);",
  `  if (String(args[1]?.[0]).endsWith("serve_site.mjs")) { writeFileSync(${JSON.stringify(path.join(temp, "pid"))}, String(child.pid)); process.kill(process.pid, "SIGINT"); }`,
  "  return child;",
  "};",
  "syncBuiltinESMExports();",
].join("\n"), async ({ temp, work, env }) => {
  const run = opendoorAsync(["check", "fixtures/site-prefix", "--port", String(BASE + 6)], { env });
  let pid;
  try {
    const done = await run.done;
    assert.equal(done.status, 130, done.err);
    pid = Number(readFileSync(path.join(temp, "pid"), "utf8"));
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let tries = 0; alive() && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(alive(), false, "the site server child is still running");
    assert.deepEqual(readdirSync(work), []);
  } finally {
    run.child.kill("SIGKILL");
    if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
}));

// The run ends by itself, and its own teardown stops the site server; a signal lands there. The
// CLI must wait for that teardown to finish: no temp folder is left and the exit code is the signal's.
{
  const [signal, code] = ["SIGINT", 130];
  test(`a ${signal} in the run's own teardown waits for it and leaves no temp folder`, withHook(`signal-teardown-${signal}`, () => [
    'import cp from "node:child_process";',
    "const kill = cp.ChildProcess.prototype.kill;",
    "let fired = false;",
    "cp.ChildProcess.prototype.kill = function (...args) {",
    `  if (!fired && String(this.spawnargs?.[1]).endsWith("serve_site.mjs")) { fired = true; process.kill(process.pid, "${signal}"); }`,
    "  return kill.apply(this, args);",
    "};",
  ].join("\n"), async ({ work, env }) => {
    const folder = scratch("nowidget-signal");
    try {
      writeFileSync(path.join(folder, "index.html"), "<!doctype html><title>x</title><p>No assistant here.</p>");
      const run = await opendoorAsync(["check", folder, "--port", String(BASE + 4)], { env }).done;
      assert.equal(run.status, code, run.err);
      assert.deepEqual(readdirSync(work), []);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }));
}

test("--static runs without playwright installed", () => {
  // A production-only install has no playwright: copy the CLI and the rules next to no node_modules.
  const copy = scratch("prod");
  try {
    for (const dir of ["cli", "rules"]) cpSync(path.join(ROOT, dir), path.join(copy, dir), { recursive: true });
    writeFileSync(path.join(copy, "package.json"), '{"type":"module"}');
    const run = spawnSync(process.execPath, [path.join(copy, "cli/opendoor.mjs"), "check", path.join(ROOT, "fixtures/site-fixed"), "--static"], { encoding: "utf8" });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /Findings: \d+/);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test("browser mode without playwright installed says so in one plain line", () => {
  const copy = scratch("no-playwright");
  try {
    for (const dir of ["cli", "rules"]) cpSync(path.join(ROOT, dir), path.join(copy, dir), { recursive: true });
    writeFileSync(path.join(copy, "package.json"), '{"type":"module"}');
    const run = spawnSync(process.execPath, [path.join(copy, "cli/opendoor.mjs"), "check", path.join(ROOT, "fixtures/site-fixed")], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(run.stderr.trim(), "Browser mode needs the dev dependency playwright (npm ci). Use --static to check without a browser.");
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test("an uncaught error or rejection exits 2, not 1", () => {
  for (const crash of ["throw new Error('boom')", "Promise.reject(new Error('boom'))"]) {
    const preload = `data:text/javascript,setImmediate(() => { ${encodeURIComponent(crash)} })`;
    const run = spawnSync(process.execPath, ["--import", preload, CLI, "check", "fixtures/site-fixed", "--static"], { cwd: ROOT, encoding: "utf8" });
    assert.equal(run.status, 2, `${crash}: ${run.stderr}`);
    assert.match(run.stderr, /boom/);
  }
});

test("the stub model answers a body that is not JSON with 400 and keeps running", async () => {
  const { startStubModel } = await import("../cli/stub-llm.mjs");
  const stub = await startStubModel(0);
  const url = `http://127.0.0.1:${stub.address().port}/v1/chat/completions`;
  try {
    assert.equal((await fetch(url, { method: "POST", body: "not json" })).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${stub.address().port}/v1/models`)).status, 200);
  } finally {
    stub.close();
  }
});
