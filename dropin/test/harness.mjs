// Serve the pre-fix fixture on loopback (ports OPENDOOR_TEST_PORT + 5 and + 6), set its assistant up against
// a stub model and load the built drop-in with a plain script tag. A missing browser or a
// taken port fails the test. Nothing is skipped.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { BASE } from "../../test/helpers/ports.mjs";
import { startStubModel } from "../../test/helpers/stub_model.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const SITE_PORT = BASE + 5;
const MODEL_PORT = BASE + 6;
export const ORIGIN = `http://127.0.0.1:${SITE_PORT}`;

export async function startSite(folder = "fixtures/site-prefix") {
  const home = mkdtempSync(path.join(tmpdir(), "opendoor-dropin-"));
  const model = await startStubModel(MODEL_PORT);
  const server = spawn(process.execPath, [SERVE, path.join(ROOT, folder), "--port", String(SITE_PORT)], {
    env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`The server exited with ${code}.`); }),
  ]);
  server.stdout.resume();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/__opendoor/dropin.js") return route.fulfill({ path: path.join(ROOT, "dropin/opendoor-dropin.js"), contentType: "text/javascript" });
    return [ORIGIN, `http://127.0.0.1:${MODEL_PORT}`].includes(url.origin) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const close = async () => {
    await browser.close();
    server.kill();
    model.close();
    rmSync(home, { recursive: true, force: true });
  };
  return { page, close };
}

// Settings that let the chat talk to the stub model, then the drop-in as a classic script.
export async function setUp(page) {
  await page.goto(`${ORIGIN}/`);
  await page.waitForSelector("#ns-input");
  await page.locator(".ns-settings-advanced > summary").click();
  await page.fill("#ns-key", "stub-not-a-real-key");
  await page.fill("#ns-router", `http://127.0.0.1:${MODEL_PORT}/v1`);
  await page.fill("#ns-model", "gpt-4o-mini");
  await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").press("Enter")]);
  await page.waitForSelector("#ns-input");
  await page.waitForFunction(() => window.__nsweb?.engine?.top?.network);
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important }" });
  await page.addScriptTag({ url: `${ORIGIN}/__opendoor/dropin.js` });
  await page.evaluate(() => window.OpenDoorDropin.ready);
}

// Run an action that starts a chat turn and wait until the turn ends.
export async function turn(page, start) {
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
  await start();
  await page.waitForFunction(() => window.__turnDone);
}

export const send = (page, text) => turn(page, async () => {
  await page.fill("#ns-input", text);
  await page.press("#ns-input", "Enter");
});

// Record where focus is 120 ms after each card lock, apart from the drop-in's own watch.
// A second call replaces the first probe: two live probes would record each lock twice.
export const probeLocks = (page) => page.evaluate(() => {
  window.__bodyAfterLock = [];
  window.__lockProbe?.disconnect();
  const probe = new MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      if (!target.matches?.(".ns-widget.done") || /\bdone\b/.test(oldValue || "")) continue;
      setTimeout(() => window.__bodyAfterLock.push(document.activeElement === document.body), 120);
    }
  });
  probe.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  window.__lockProbe = probe;
});

// The action by name, straight into its execute. Nothing asks the visitor on this path, so
// use it for read actions and for refusals only.
export const callAction = (page, name, args = {}) => page.evaluate(async ({ name, args }) => {
  const entry = [...window.__nsweb.engine.actions.entries.values()].find((item) => item.name === name);
  return entry.execute(args, {});
}, { name, args });

// The action by name through the registry, as the runtime runs it: prepare checks the
// schema, then actions.execute asks the visitor through engine.onActionConfirm and starts
// the action's timer after the answer. "form" is the chat form path (always asks). "tool"
// is the model's website_<name> path, where runner.js asks only for an irreversible action
// (runner.js: `registered.effect === "irreversible" && ctx.isTop ? confirm : async () => true`).
// A decline gives the receipt runner.js gives: status "cancelled".
export const runAction = (page, name, args, { path = "form", timeoutMs } = {}) => page.evaluate(async ({ name, args, path, timeoutMs }) => {
  const { engine } = window.__nsweb;
  const entry = [...engine.actions.entries.values()].find((item) => item.name === name);
  if (timeoutMs) entry.timeoutMs = timeoutMs;
  const plan = engine.actions.prepare({ kind: "action", action: entry.ref, arguments: args });
  const confirm = path === "tool" && entry.effect !== "irreversible" ? async () => true : engine.onActionConfirm;
  const receipts = await engine.actions.execute(plan, confirm, "test-" + Math.random());
  return receipts?.[0] || { action: entry.ref, status: "cancelled" };
}, { name, args, path, timeoutMs });

export const approveDialog = async (page, label) => {
  await page.getByRole("button", { name: label }).click();
};

// Count the dialogs the runtime opens from now on.
export const countDialogs = (page) => page.evaluate(() => {
  window.__dialogs = 0;
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeName === "DIALOG") window.__dialogs += 1;
  }).observe(document.body, { childList: true });
});
