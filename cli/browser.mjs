// "opendoor check" with a browser: serve a site folder (or take a URL), drive its assistant
// through every state a rule needs with real key presses, and let rules/rules.js judge each
// state. The probes below only record what the page did; they never decide a finding.
// Reachable: the site, the stub model and rules.js. The browser runs behind a proxy that
// answers 403 to everything. Only the site and the stub model bypass it, each by host and
// port (an implicit port is written out: 80 for http, 443 for https), and a target host
// that holds ";", "," or "*" is refused. So a page, a Worker or an iframe cannot reach any
// other host or port. WebRTC may use no direct UDP.
// Requests outside those two origins are also aborted in the page, page web sockets are
// closed, and service workers are blocked.
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { checkPublicFiles, PAGE_IDS } from "../rules/rules.js";
import { clean } from "./clean.mjs";
import { pinTarget, resolverArgs } from "./pin.mjs";
import { isUrl, reader, readPublicFiles } from "./static.mjs";
import { startStubModel } from "./stub-llm.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SERVE = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs");
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const WIDGET = "#agent-app, #assistant, .ns-widget, #ns-msgs, dialog";

// A message that holds no text from the page.
class Stop extends Error {}

// The proxy bypass list for these origins: "<-loopback>" first, then one "host:port" rule each.
// A rule without a port would let a page reach every port of that host.
export function bypassList(origins) {
  const rules = origins.map((item) => {
    const url = new URL(item);
    if (/[;,*]/.test(url.hostname)) throw new Stop("The target host holds a character that is not allowed (; , or *). Nothing was checked.");
    return `${url.hostname}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
  });
  return `<-loopback>;${rules.join(";")}`;
}

// What a signal handler has to undo: one entry per run in progress.
const running = new Set();
export const stopAll = () => Promise.all([...running].map((stop) => stop()));

// onSpawn gets the child at once, so a teardown that starts before the ready line can still stop it.
async function serve(folder, home, port, onSpawn) {
  const server = spawn(process.execPath, [SERVE, path.resolve(folder), "--port", String(port)], {
    env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  onSpawn(server);
  server.stderr.setEncoding("utf8").on("data", (text) => process.stderr.write(clean(text)));
  try {
    await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(15000) }).catch(() => { throw new Error("The site server printed nothing in 15 seconds."); }),
      once(server, "exit").then(([code]) => { throw new Error(`The site server exited with ${code}.`); }),
    ]);
  } catch (error) {
    server.kill();
    throw error;
  }
  server.stdout.resume();
  return server;
}

// The proxy the browser sits behind: it answers every request, and every CONNECT, with 403.
const startRefusingProxy = () => new Promise((resolve) => {
  const proxy = http.createServer((request, response) => response.writeHead(403).end());
  proxy.on("connect", (request, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
  proxy.listen(0, "127.0.0.1", () => resolve(proxy));
});

const stopServer = async (server) => {
  if (!server || server.exitCode !== null || server.signalCode) return;
  server.kill();
  await once(server, "exit");
};

// Runs in the page from load: every text change in the widget, and whether a live region
// already held it.
function recordLive(widget) {
  window.__live = [];
  const LIVE = '[aria-live]:not([aria-live="off"]),[role="status"],[role="log"],[role="alert"],output';
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (!target?.closest(widget)) continue;
        const text = (record.type === "characterData" ? record.target.textContent : [...record.addedNodes].map((n) => n.textContent).join(" ")).trim();
        if (text) window.__live.push({ into: target.id ? `#${target.id}` : target.tagName.toLowerCase(), text: text.replace(/\s+/g, " ").slice(0, 100), inLiveRegion: !!target.closest(LIVE) });
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
}

const describe = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return "body";
  const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 40);
  return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} "${name}"`;
};

// ports: { site, model, partner }. pin: the address of a URL target, from pinTarget(), or null.
// Calls onState(page, name) in each state.
async function drive(target, ports, pin, onState) {
  const origin = isUrl(target) ? new URL(target).origin : `http://127.0.0.1:${ports.site}`;
  const allowed = [origin, `http://127.0.0.1:${ports.model}`];
  const bypass = bypassList(allowed);
  const outerTmp = process.env.TMPDIR;
  const home = mkdtempSync(path.join(tmpdir(), "opendoor-"));
  const start = isUrl(target) ? target : `${origin}/`;
  let model, server, browser, proxy, launching;
  // One teardown per run: a signal and the end of the run both ask for it, and the second asker waits for the first.
  let stopping;
  const stop = () => (stopping ??= teardown());
  const teardown = async () => {
    // A signal can land while Chromium is starting: wait for the launch, so Chromium is closed before home is removed.
    await launching?.then((launched) => launched.close()).catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(server);
    model?.close();
    proxy?.closeAllConnections();
    proxy?.close();
    // Restore before removing home: nothing after this may ask os.tmpdir() for a folder in home.
    if (outerTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = outerTmp;
    rmSync(home, { recursive: true, force: true });
  };
  running.add(stop);
  try {
    model = await startStubModel(ports.model);
    if (!isUrl(target)) await serve(target, home, ports.site, (child) => { server = child; });
    // The CLI owns the signals: Playwright's own handlers would exit before the server child is stopped.
    proxy = await startRefusingProxy();
    // The list starts with "<-loopback>": Chromium bypasses loopback by default, so without it the proxy would never be asked.
    // Playwright's own proxy option does not take this order, so the flags are passed directly.
    // Playwright makes its artifacts and profile folders in os.tmpdir() before it starts Chromium. In home,
    // stop() removes them even when a signal arrives while the launch is still preparing.
    process.env.TMPDIR = home;
    launching = chromium.launch({
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      args: [
        ...resolverArgs(pin),
        `--proxy-server=http://127.0.0.1:${proxy.address().port}`,
        `--proxy-bypass-list=${bypass}`,
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
    });
    browser = await launching;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/__opendoor/rules.js") return route.fulfill({ path: path.join(ROOT, "rules/rules.js"), contentType: "text/javascript" });
      return allowed.includes(url.origin) ? route.continue() : route.abort();
    });
    // context.route does not see web sockets: close every one that leaves the allowed origins.
    await context.routeWebSocket(/.*/, (socket) => {
      const url = new URL(socket.url());
      url.protocol = url.protocol === "wss:" ? "https:" : "http:";
      return allowed.includes(url.origin) ? socket.connectToServer() : socket.close();
    });
    await context.addInitScript(recordLive, WIDGET);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);

    const load = async () => {
      await page.waitForSelector("#ns-input").catch((error) => {
        if (error.name === "TimeoutError") throw new Stop("No Open Door assistant widget (#ns-input) on this page, so nothing was checked.");
        throw error;
      });
      await page.waitForFunction(() => window.__nsweb?.engine?.top?.network);
      await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important }" });
      await page.addScriptTag({ path: AXE });
      await page.evaluate(async () => {
        window.__rules = await import("/__opendoor/rules.js");
        window.__watch = window.__rules.watchPage(document);
      });
    };
    const turn = async (begin) => {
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
      await begin();
      await page.waitForFunction(() => window.__turnDone);
    };
    const send = (text) => turn(async () => {
      await page.fill("#ns-input", text);
      await page.press("#ns-input", "Enter");
    });
    // A state the site may not offer is skipped and named, never fatal.
    const optional = async (name, body) => {
      try { await body(); } catch (error) { await onState(null, name, String(error.message).split("\n")[0]); }
    };

    // Text from the page never reaches the user: a page error becomes a plain sentence.
    try {
      await page.goto(start).catch(() => { throw new Stop(`Cannot reach ${start}; nothing was checked.`); });
      await load();
      await optional("settings model error", async () => {
        await page.locator(".ns-settings-advanced > summary").click();
        await page.fill("#ns-key", "stub-not-a-real-key");
        await page.fill("#ns-router", `http://127.0.0.1:${ports.model}/v1`);
        await page.fill("#ns-model", "no-such-model");
        await page.locator("#ns-apply").press("Enter");
        await page.waitForFunction(() => /model/i.test(document.querySelector("#ns-profile-hint").textContent) && document.activeElement.id === "ns-model");
        await onState(page, "settings model error");
        await page.fill("#ns-model", "gpt-4o-mini");
        await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").press("Enter")]);
        await load();
      });
      await onState(page, "ready");
      await optional("reply", async () => { await send("hello"); await onState(page, "reply"); });
      await optional("form", async () => {
        await send("form please");
        await page.waitForSelector(".ns-w-choice");
        await onState(page, "form");
        await turn(() => page.locator(".ns-w-choice").first().press("Enter"));
        await page.waitForFunction(() => window.__watch.locks > 0);
        await onState(page, "choice picked");
      });
      await optional("model error", async () => { await send("fail please"); await onState(page, "model error"); });
      await optional("agent details open", async () => {
        await page.locator(".ns-anode").first().click();
        await page.waitForSelector("#ns-modal:not([hidden])");
        await onState(page, "agent details open");
        await page.keyboard.press("Escape");
        await onState(page, "agent details after Escape");
        if (await page.locator("#ns-modal:not([hidden])").count()) await page.locator(".ns-modal-close").click();
      });
      await optional("developer log", async () => {
        await page.locator("#ns-devtoggle").press("Enter");
        await page.locator("#ns-rows .ns-row").first().waitFor();
        await onState(page, "developer log");
        await page.locator("#ns-devtoggle").press("Enter");
      });
      await optional("partner window card", async () => {
        const partner = `http://127.0.0.1:${ports.partner}/bridge/action-bridge.html`;
        await page.evaluate(async (url) => {
          const { ActionBridgeClient } = await import("/runtime/action-transport.js");
          new ActionBridgeClient(url, "Stub partner").connect(true).catch(() => {});
        }, partner);
        await page.waitForSelector(".ns-action-window .ns-consent-actions");
        await onState(page, "partner window card");
        await page.locator('.ns-action-window button[data-d="cancel"]').click();
      });
      // The consent card as this site shows it (its own patch), then as the runtime shows it.
      for (const [state, runtimeOnly] of [["consent card, site patch", false], ["consent card, runtime only", true]]) {
        await optional(state, async () => {
          await page.evaluate(async (runtimeOnly) => {
            const { AssistantMount } = await import("/site.js");
            const ask = runtimeOnly ? AssistantMount.defaultConsent : window.__nsweb.engine.onConsent;
            if (typeof ask !== "function") throw new Error("No consent hook.");
            ask({ peerLabel: "Stub partner", peerOrigin: "127.0.0.1", requestText: "Any rooms free?" });
          }, runtimeOnly);
          await page.waitForSelector('.ns-consent:not(.ns-action-window) button[data-d="decline"]');
          await onState(page, state);
          await page.locator('.ns-consent:not(.ns-action-window) button[data-d="decline"]').click();
        });
      }
    } catch (error) {
      if (error instanceof Stop) throw error;
      throw new Stop(error?.name === "TimeoutError"
        ? "The page did not reach a state the check waits for, so nothing was checked."
        : "The page stopped the check with an error, so nothing was checked.");
    }
  } finally {
    // The run stays registered until its teardown is done: a signal now waits for it and does not exit in the middle.
    await stop();
    running.delete(stop);
  }
}

// Probes: what the page did, per state. Rules decide findings; probes only show evidence.
async function probe(page) {
  const [focus, live, tree] = await Promise.all([
    page.evaluate(describe),
    page.evaluate(() => window.__live.splice(0)),
    page.locator(WIDGET.split(", ")[0]).first().ariaSnapshot({ timeout: 2000 }).catch(() =>
      page.locator("body").ariaSnapshot({ timeout: 2000 }).catch(() => "")),
  ]);
  return { focus, live, tree: tree.slice(0, 3000) };
}

// Tab from the chat input and note where focus goes, and whether the agent cards are reached.
async function tabWalk(page, steps = 12) {
  await page.focus("#ns-input");
  const sequence = [];
  const cards = new Set();
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press("Tab");
    sequence.push(await page.evaluate(describe));
    if (await page.evaluate(() => document.activeElement?.matches(".ns-anode"))) cards.add(i);
  }
  return { sequence, agentCards: await page.locator(".ns-anode").count(), agentCardsReached: cards.size };
}

// options: { port, allowPrivate, lookup }. The last two are for pinTarget().
export async function checkBrowser(target, { port = 8320, ...pinOptions } = {}) {
  const ports = { site: port, model: port + 1, partner: port + 2 };
  // The host is checked for ; , and * before it is looked up, and looked up once: the browser and the reader both use that answer.
  if (isUrl(target)) bypassList([new URL(target).origin]);
  const pin = await pinTarget(target, pinOptions);
  const found = {};
  const passed = new Set();
  const probes = { states: {}, keyboard: {}, skipped: [] };
  await drive(target, ports, pin, async (page, state, skipped) => {
    if (!page) return probes.skipped.push({ state, why: skipped });
    const result = await page.evaluate(() => window.__rules.checkPage(document, { watch: window.__watch }));
    for (const item of result.findings) found[item.id] ||= { ...item, state };
    result.passed.forEach((id) => passed.add(id));
    probes.states[state] = await probe(page);
    if (state === "ready") probes.keyboard.tabOrder = await tabWalk(page);
  });
  const read = reader(target, pin);
  const files = checkPublicFiles(await readPublicFiles(read));
  const findings = [...Object.values(found), ...files.findings];
  const seen = new Set([...findings.map((item) => item.id), ...passed, ...files.passed]);
  return {
    target,
    mode: "browser",
    findings,
    passed: [...new Set([...passed, ...files.passed])].filter((id) => !findings.some((item) => item.id === id)),
    notChecked: [...PAGE_IDS, ...files.notChecked].filter((id) => !seen.has(id)),
    probes,
  };
}
