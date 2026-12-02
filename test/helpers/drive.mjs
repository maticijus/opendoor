// Serve a fixture on loopback and take its assistant through every state a rule needs.
// A missing browser or a taken port fails the test. Nothing is skipped.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { BASE } from "./ports.mjs";
import { startStubModel } from "./stub_model.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const SITE_PORT = BASE;
const MODEL_PORT = BASE + 1;
const PARTNER_HOST = `127.0.0.1:${BASE + 2}`;
const PARTNER = `http://${PARTNER_HOST}/bridge/action-bridge.html`;

async function serve(folder, home) {
  const server = spawn(process.execPath, [SERVE, path.join(ROOT, folder), "--port", String(SITE_PORT)], {
    env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`The server for ${folder} exited with ${code}.`); }),
  ]);
  server.stdout.resume();
  return server;
}

// Calls collect(page, state) in each state, with rules.js watching from page load and
// axe-core in the page.
export async function drive(folder, collect) {
  const home = mkdtempSync(path.join(tmpdir(), "opendoor-"));
  const origin = `http://127.0.0.1:${SITE_PORT}`;
  let model;
  let server;
  let browser;
  try {
    model = await startStubModel(MODEL_PORT);
    server = await serve(folder, home);
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    // Only the site and the stub model are reachable.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/__opendoor/rules.js") return route.fulfill({ path: path.join(ROOT, "rules/rules.js"), contentType: "text/javascript" });
      return [origin, `http://127.0.0.1:${MODEL_PORT}`].includes(url.origin) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);

    const load = async () => {
      await page.waitForSelector("#ns-input");
      await page.waitForFunction(() => window.__nsweb?.engine?.top?.network);
      // Colours are measured at rest, not halfway through a fade.
      await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important }" });
      await page.addScriptTag({ path: AXE });
      await page.evaluate(async () => {
        window.__rules = await import("/__opendoor/rules.js");
        window.__watch = window.__rules.watchPage(document);
      });
    };
    // Run an action that starts a chat turn and wait for the turn to end. The observer is
    // in place first, so a turn that ends at once is not missed.
    const turn = async (start) => {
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
    };
    const send = (text) => turn(async () => {
      await page.fill("#ns-input", text);
      await page.press("#ns-input", "Enter");
    });

    await page.goto(`${origin}/`);
    await load();
    await page.locator(".ns-settings-advanced > summary").click();
    await page.fill("#ns-key", "stub-not-a-real-key");
    await page.fill("#ns-router", `http://127.0.0.1:${MODEL_PORT}/v1`);
    await page.fill("#ns-model", "no-such-model");
    await page.locator("#ns-apply").press("Enter");
    await page.waitForFunction(() => /model/i.test(document.querySelector("#ns-profile-hint").textContent) && document.activeElement.id === "ns-model");
    await collect(page, "settings model error");
    await page.fill("#ns-model", "gpt-4o-mini");
    await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").press("Enter")]);
    await load();
    await collect(page, "ready");

    await send("hello");
    await collect(page, "reply");

    await send("form please");
    await page.waitForSelector(".ns-w-choice");
    await collect(page, "form");
    await turn(() => page.locator(".ns-w-choice").first().press("Enter"));
    await page.waitForFunction(() => window.__watch.locks > 0);
    await collect(page, "choice picked");

    await send("fail please");
    await collect(page, "model error");
    await page.locator(".ns-anode").first().click();
    await page.waitForSelector("#ns-modal:not([hidden])");
    await collect(page, "agent details open");
    await page.locator(".ns-modal-close").click();
    await page.locator("#ns-devtoggle").press("Enter");
    await page.locator("#ns-rows .ns-row").first().waitFor();
    await collect(page, "developer log");
    await page.locator("#ns-devtoggle").press("Enter");

    // The runtime's own card for a partner's window, opened the way a partner write opens it.
    await page.evaluate(async (url) => {
      const { ActionBridgeClient } = await import("/runtime/action-transport.js");
      new ActionBridgeClient(url, "Stub partner").connect(true).catch(() => {});
    }, PARTNER);
    await page.waitForSelector(".ns-action-window .ns-consent-actions");
    await collect(page, "partner window card");
    await page.locator('.ns-action-window button[data-d="cancel"]').click();

    // The consent card twice: as this site shows it (site.js names the card) and as the
    // runtime shows it on a site without that patch.
    for (const [state, ownCard] of [["consent card, site patch", false], ["consent card, runtime only", true]]) {
      await page.evaluate(async ([runtimeOnly, partnerHost]) => {
        const { AssistantMount } = await import("/site.js");
        const ask = runtimeOnly ? AssistantMount.defaultConsent : window.__nsweb.engine.onConsent;
        if (typeof ask !== "function") throw new Error("No consent hook.");
        ask({ peerLabel: "Stub partner", peerOrigin: partnerHost, requestText: "Any rooms free?" });
      }, [ownCard, PARTNER_HOST]);
      await page.waitForSelector('.ns-consent:not(.ns-action-window) button[data-d="decline"]');
      await collect(page, state);
      await page.locator('.ns-consent:not(.ns-action-window) button[data-d="decline"]').click();
    }
  } finally {
    await browser?.close();
    server?.kill();
    model?.close();
    rmSync(home, { recursive: true, force: true });
  }
}
