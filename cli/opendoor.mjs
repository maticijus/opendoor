#!/usr/bin/env node
// opendoor check <site folder or URL> [--json] [--static] [--allow-private] [--port N]
// Exit 0: something was checked and nothing was found. Exit 1: findings. Exit 2: bad
// arguments, or nothing was checked (with --static: none of D1 to D12 and the consent card was
// checked). Exit 130 and 143: interrupted by SIGINT or SIGTERM.
// Findings come from rules/rules.js. This file only drives, prints and sets the exit code.
import { PAGE_IDS } from "../rules/rules.js";
import { clean, toJson } from "./clean.mjs";
import { checkStatic, isUrl } from "./static.mjs";

const USAGE = `Usage: node cli/opendoor.mjs check <site folder or URL> [--json] [--static] [--allow-private] [--port N]
  --json    Print the result as JSON.
  --static  Read agent-manifest.json, the network file and runtime/ui.js, with no browser.
  --allow-private  Check a URL whose host resolves to an internal address (loopback, private, link-local, multicast or reserved). Without it such a URL is refused. A host typed as localhost, *.localhost, 127.x or ::1 is always allowed.
  --port N  First of three loopback ports: the site server, the stub model, and a third kept for the partner address. Default 8320.
Exit 0 when something was checked and nothing is found, 1 when there are findings.
Exit 2 when nothing was checked (the target cannot be read or reached, or it has no assistant widget) or the arguments are wrong.
With --static, exit 2 also when none of D1 to D12 and the consent card was checked, for example when runtime/ui.js cannot be read: the manifest and the network file alone do not count.
Exit 130 after SIGINT and 143 after SIGTERM.`;

class UsageError extends Error {}

function parse(argv) {
  const options = { json: false, static: false, allowPrivate: false, port: 8320, target: null };
  const args = [...argv];
  if (args[0] === "--help" || args[0] === "-h") return { help: true };
  if (args.shift() !== "check") throw new UsageError("The only command is check.");
  while (args.length) {
    const arg = args.shift();
    if (arg === "--json") options.json = true;
    else if (arg === "--static") options.static = true;
    else if (arg === "--allow-private") options.allowPrivate = true;
    else if (arg === "--port") options.port = Number(args.shift());
    else if (arg.startsWith("--") || options.target) throw new UsageError(`Unexpected argument: ${arg}`);
    else options.target = arg;
  }
  if (!options.target) throw new UsageError("Give a site folder or URL.");
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65530) throw new UsageError("--port needs a number from 1024 to 65530.");
  return options;
}

const list = (ids) => (ids.length ? ids.join(", ") : "none");

function print(result) {
  const lines = [`Open Door check of ${result.target} (${result.mode})`, ""];
  for (const item of result.findings) {
    lines.push(`${item.id}  ${item.where}${item.state ? ` [${item.state}]` : ""}  (${item.evidence}; WCAG ${item.wcag.criteria.join(", ")}, our judgment)`, `    ${item.detail}`, `    Fix: ${item.fix}`);
  }
  if (result.notice) lines.push(result.notice, "");
  lines.push(`Findings: ${result.findings.length}`, `Passed: ${list(result.passed)}`, `Not checked: ${list(result.notChecked)}`);
  if (result.probes?.skipped.length) lines.push(`States this site did not offer: ${result.probes.skipped.map((item) => item.state).join(", ")}`);
  return clean(lines.join("\n"));
}

// A run that checked nothing is not a clean run: no finding and no passed id.
// With --static the runtime source is the check: the public files alone do not count.
const nothingChecked = (result) => result.mode === "static"
  ? ![...result.findings.map((item) => item.id), ...result.passed].some((id) => PAGE_IDS.includes(id))
  : !result.findings.length && !result.passed.length;

let browser = null;
// After a signal the first exit code stands: the browser closing makes the run fail, and that
// failure must not change the code.
let stopping = false;
const fail = async (message, code) => {
  if (stopping) return;
  if (code === 130 || code === 143) stopping = true;
  if (message) console.error(clean(message));
  await browser?.stopAll().catch(() => {});
  process.exit(code);
};
process.on("SIGINT", () => fail("", 130));
process.on("SIGTERM", () => fail("", 143));
process.on("uncaughtException", (error) => fail(`${error?.message ?? error}`, 2));
process.on("unhandledRejection", (error) => fail(`${error?.message ?? error}`, 2));

try {
  const options = parse(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
  } else {
    if (!options.static) {
      browser = await import("./browser.mjs").catch((error) => {
        if (error?.code === "ERR_MODULE_NOT_FOUND" && /package 'playwright'/.test(error.message)) throw new Error("Browser mode needs the dev dependency playwright (npm ci). Use --static to check without a browser.");
        throw error;
      });
    }
    if (isUrl(options.target)) {
      try { new URL(options.target); } catch { throw new Error(`Cannot read the URL ${options.target}. Nothing was checked.`); }
    }
    const result = options.static ? await checkStatic(options.target, options) : await browser.checkBrowser(options.target, options);
    console.log(options.json ? toJson(result) : print(result));
    process.exitCode = nothingChecked(result) ? 2 : result.findings.length ? 1 : 0;
  }
} catch (error) {
  await fail(error instanceof UsageError ? `${error.message}\n\n${USAGE}` : error.message, 2);
}
