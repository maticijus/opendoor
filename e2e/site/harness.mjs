// Servers and a browser for the site e2e. Ports OPENDOOR_TEST_PORT + 7 to + 15 (the base is
// 8300 when it is not set). A missing browser or a taken port fails the run. Nothing is skipped.
//
//   +7   Open Door (a copy of site/), opened as localhost, calls the demo at +8
//   +8   the demo caller: fixtures/site-prefix (the pre-fix runtime) plus the lines that
//        let it call Open Door; it sends no CORS header on runtime/ui.js, as serve_site.mjs
//   +9   the stub model
//   +10  the same demo, behind a proxy that adds CORS on runtime/ui.js, as a host would
//   +11  Open Door whose allowed_peers list is empty when it runs
//   +12  Open Door with a demo address that names no network
//   +13  the same demo with the Open Door script tag and its two action names, no CORS on ui.js
//   +14  a folder that holds the demo as app/, so the site is not at the root of its origin
//   +15  the same folder, behind the proxy that adds CORS on runtime/ui.js
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { writeTemplates } from "../../scripts/build-site.mjs";
import { BASE } from "../../test/helpers/ports.mjs";
import { startStubModel } from "./stub_model.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts");
export const PORTS = { door: BASE + 7, demo: BASE + 8, model: BASE + 9, demoCors: BASE + 10, doorDenied: BASE + 11, doorInvalid: BASE + 12, demoScript: BASE + 13, folder: BASE + 14, folderCors: BASE + 15 };
export const DOOR = `http://localhost:${PORTS.door}`;
export const DEMO = `http://127.0.0.1:${PORTS.demo}`;
export const DEMO_CORS = `http://127.0.0.1:${PORTS.demoCors}`;
export const DEMO_SCRIPT = `http://127.0.0.1:${PORTS.demoScript}`;
export const FOLDER = `http://127.0.0.1:${PORTS.folderCors}`;
const MODEL = `http://127.0.0.1:${PORTS.model}`;

function edit(file, from, to) {
  const text = readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error(`The edit anchor is missing in ${file}: ${from}`);
  writeFileSync(file, text.split(from).join(to));
}

function build(dir, hocon) {
  const args = [path.join(SKILL, "build_network.mjs"), path.join(dir, hocon), "--manifest", path.join(dir, "agent-manifest.json")];
  const done = spawn(process.execPath, args, { stdio: ["ignore", "ignore", "inherit"] });
  return once(done, "exit").then(([code]) => { if (code !== 0) throw new Error(`build_network failed for ${dir}`); });
}

// The demo caller: the pre-fix pizza example with the entries a site adds to call Open Door.
async function makeDemo(work) {
  const dir = path.join(work, "demo");
  cpSync(path.join(ROOT, "fixtures/site-prefix"), dir, { recursive: true });
  const hocon = path.join(dir, "little_oven_pizza.hocon");
  edit(hocon, `"link_labels": {`, `"link_labels": {\n        "${DOOR}/open_door": "Open Door",`);
  edit(hocon, `"tools": [\n                "http://127.0.0.1:8080/tidewhistle_guesthouse"`, `"tools": [\n                "${DOOR}/open_door",\n                "http://127.0.0.1:8080/tidewhistle_guesthouse"`);
  edit(hocon, `{partner_rules}\n`, `- To check this assistant for accessibility problems, ask open_door.\n{partner_rules}\n`);
  edit(path.join(dir, "agent-manifest.json"), `"allowed_peers": [`, `"allowed_peers": [\n    "${DOOR}",`);
  await build(dir, "little_oven_pizza.hocon");
  return dir;
}

// The demo caller with what a site adds for the script: the tag, and the two names in the
// manifest (the script does not add them itself).
function addScript(demo, work) {
  const dir = path.join(work, "demo-script");
  cpSync(demo, dir, { recursive: true });
  edit(path.join(dir, "index.html"), `<script type="module" src="site.js"></script>`, `<script type="module" src="site.js"></script>\n    <script src="${DOOR}/opendoor-dropin.js"></script>`);
  edit(path.join(dir, "agent-manifest.json"), `"agentTools": [`, `"agentTools": [\n      "check_assistant",\n      "apply_assistant_fixes",`);
  return dir;
}

// A copy of site/ built for a demo at `demoUrl`, the way build:site does it.
// The build refuses a partner that is not allowed, so a copy that must refuse it at run time
// is built with the partner allowed and the list is emptied afterwards.
async function makeDoor(work, name, { demoUrl, noNetwork = false, emptyAfterBuild = false }) {
  const dir = path.join(work, name);
  cpSync(path.join(ROOT, "site"), dir, { recursive: true });
  writeTemplates(demoUrl, dir + path.sep);
  const hocon = path.join(dir, "open_door.hocon");
  if (noNetwork) edit(hocon, "little_oven_pizza", "no_such_network");
  await build(dir, "open_door.hocon");
  const manifestFile = path.join(dir, "agent-manifest.json");
  if (emptyAfterBuild) writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, "utf8")), allowed_peers: [] }, null, 2));
  return dir;
}

async function serve(dir, port, home, openAs) {
  const args = [path.join(SKILL, "serve_site.mjs"), dir, "--port", String(port), ...(openAs ? ["--open-as", openAs] : [])];
  const server = spawn(process.execPath, args, { env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "inherit"] });
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`The server on port ${port} exited with ${code}.`); }),
  ]);
  server.stdout.resume();
  return server;
}

// A host that lets other origins read runtime/ui.js: it passes every request to the plain
// server and adds one header on that file (on every file for the folder, which the plain
// server does not serve to other origins).
async function corsProxy(port, target, everyFile = false) {
  const server = http.createServer((request, response) => {
    const upstream = http.request({ host: "127.0.0.1", port: target, path: request.url, method: request.method, headers: request.headers }, (reply) => {
      const headers = { ...reply.headers };
      if (new URL(request.url, "http://x").pathname .endsWith("/runtime/ui.js") || everyFile) headers["access-control-allow-origin"] = "*";
      response.writeHead(reply.statusCode, headers);
      reply.pipe(response);
    });
    upstream.on("error", () => response.writeHead(502).end());
    request.pipe(upstream);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

export async function start() {
  const work = mkdtempSync(path.join(tmpdir(), "opendoor-site-"));
  const home = path.join(work, "home");
  cpSync(ROOT + "package.json", path.join(work, "package.json"));
  const closers = [];
  try {
    const demo = await makeDemo(work);
    const door = await makeDoor(work, "door", { demoUrl: `${DEMO}/` });
    const withScript = addScript(demo, work);
    const folder = path.join(work, "folder");
    cpSync(demo, path.join(folder, "app"), { recursive: true });
    const denied = await makeDoor(work, "door-denied", { demoUrl: `${DEMO}/`, emptyAfterBuild: true });
    const invalid = await makeDoor(work, "door-invalid", { demoUrl: `${DEMO}/`, noNetwork: true });
    const model = await startStubModel(PORTS.model);
    closers.push(() => model.close());
    for (const [dir, port, openAs] of [[door, PORTS.door, "localhost"], [demo, PORTS.demo], [denied, PORTS.doorDenied, "localhost"], [invalid, PORTS.doorInvalid, "localhost"], [withScript, PORTS.demoScript], [folder, PORTS.folder]]) {
      const server = await serve(dir, port, home, openAs);
      closers.push(() => server.kill());
    }
    for (const [port, target] of [[PORTS.demoCors, PORTS.demo], [PORTS.folderCors, PORTS.folder]]) {
      const proxy = await corsProxy(port, target, port === PORTS.folderCors);
      closers.push(() => proxy.close());
    }
    const browser = await chromium.launch();
    closers.push(() => browser.close());
    const allowed = [DEMO_SCRIPT, `http://localhost:${PORTS.door}`, `http://localhost:${PORTS.doorDenied}`, `http://localhost:${PORTS.doorInvalid}`, DEMO, DEMO_CORS, FOLDER, MODEL];
    const newPage = async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      // Only the sites and the stub model are reachable.
      await context.route("**/*", (route) => (allowed.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()));
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      return page;
    };
    const close = async () => {
      for (const closer of closers.reverse()) await closer();
      rmSync(work, { recursive: true, force: true });
    };
    return { newPage, close };
  } catch (error) {
    for (const closer of closers.reverse()) await closer();
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

// Open a site, give its settings the stub model, and wait for the chat.
export async function openSite(page, origin) {
  await page.goto(origin.endsWith("/") ? origin : `${origin}/`);
  await page.waitForSelector("#ns-input");
  await page.locator(".ns-settings-advanced > summary").click();
  await page.fill("#ns-key", "stub-not-a-real-key");
  await page.fill("#ns-router", `${MODEL}/v1`);
  await page.fill("#ns-model", "gpt-4o-mini");
  await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").press("Enter")]);
  await page.waitForSelector("#ns-input");
  await page.waitForFunction(() => window.__nsweb?.engine?.top?.network);
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important }" });
}

// Send a chat message. Calls `during` while the turn runs (to answer a card), then waits
// until the turn ends.
export async function send(page, text, during) {
  await page.evaluate(() => {
    const bar = document.querySelector(".ns-inputbar");
    window.__turnDone = false;
    const observer = new MutationObserver((records) => {
      if (bar.dataset.turnActive !== "false" || !records.some((record) => record.oldValue === "true")) return;
      window.__turnDone = true;
      observer.disconnect();
    });
    observer.observe(bar, { attributeFilter: ["data-turn-active"], attributeOldValue: true });
  });
  await page.fill("#ns-input", text);
  await page.press("#ns-input", "Enter");
  await during?.();
  await page.waitForFunction(() => window.__turnDone);
}

// Answer the next consent card for a site that is not this page's own.
export async function answerCard(page, decision) {
  const button = page.locator(`.ns-consent:not(.ns-action-window) button[data-d="${decision}"]`).first();
  await button.waitFor();
  await button.click();
}

export const chatText = (page) => page.locator("#ns-msgs").innerText();
