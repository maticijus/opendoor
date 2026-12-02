// The Stage One gate. There is no official conformance validator yet, so this runs the
// unit tests, the pinned upstream build check and partner check, the site tests and the
// spec section 6 tests. It stops at the first failure.
//
// With OPENDOOR_URL unset it serves site/ on loopback and checks that. To check a hosted
// site, set OPENDOOR_URL (the folder that holds agent-manifest.json) and CALLER_ORIGIN
// (the origin of a site that calls it).
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { globSync, readFileSync } from "node:fs";
import { BASE } from "../test/helpers/ports.mjs";
import { ownOriginPartners } from "./own-origin.mjs";

const SCRIPTS = "vendor/agentic-web/skills/agentify-website/scripts";
// The tests the gate expects to pass. A lost or emptied test file fails the gate. Raise a
// number when tests are added. Lower it only when a test is removed on purpose.
const MIN_SITE_TESTS = 19;
const MIN_UNIT_TESTS = 39; // the rules, fixtures, dom and drop-in tests that `npm test` runs
const MIN_SPEC6_TESTS = 7; // one for each check in SPEC section 6
// The origin check_partner uses when it is given none. A caller check with it repeats the first one.
const ANY_SITE = "https://caller.example";
// What serve_site.mjs sends on runtime/sandbox-worker.js. A host that serves a coded tool sends it too.
const WORKER_POLICY = ["default-src 'none'", "script-src blob:", "connect-src 'none'", "worker-src 'none'"];
const PORT = process.env.OPENDOOR_PORT || String(BASE + 3);

process.chdir(fileURLToPath(new URL("../", import.meta.url)));

function run(command, args) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Gate failed: ${command} ${args.join(" ")} (exit ${result.status ?? result.signal})`);
  }
}

// "node --test" exits 0 when its patterns match no file and when a file holds no test, so
// the gate reads the TAP summary and demands a floor of passed tests, with none failed,
// skipped or marked todo.
function runTests(patterns, minPass) {
  const files = patterns.flatMap((pattern) => globSync(pattern));
  if (files.length === 0) {
    throw new Error(`Gate failed: ${patterns.join(" ")} matched no file.`);
  }
  const args = ["--test", "--test-timeout=120000", "--test-reporter=tap", ...patterns];
  console.log(`\n> node ${args.join(" ")}`);
  const result = spawnSync(process.execPath, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 });
  // Show the result of each test and the summary. Show everything when the run failed.
  const keep = (line) => /^(ok|not ok|# (tests|pass|fail|skipped|todo)\b)/.test(line);
  process.stdout.write(result.status === 0 ? `${result.stdout.split("\n").filter(keep).join("\n")}\n` : result.stdout);
  const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, "m").exec(result.stdout)?.[1] ?? NaN);
  if (result.status !== 0) {
    throw new Error(`Gate failed: node --test ${patterns.join(" ")} (exit ${result.status ?? result.signal})`);
  }
  const [pass, fail, skipped, todo] = ["pass", "fail", "skipped", "todo"].map(count);
  if (!(pass >= minPass) || fail !== 0 || skipped !== 0 || todo !== 0) {
    throw new Error(`Gate failed: ${patterns.join(" ")} gave ${pass} passed, ${fail} failed, ${skipped} skipped, ${todo} todo. Expected at least ${minPass} passed and none of the others.`);
  }
}

async function serve() {
  const server = spawn(process.execPath, [`${SCRIPTS}/serve_site.mjs`, "site", "--port", PORT], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  // The server prints one line once it listens, and exits without it when it cannot.
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => {
      throw new Error(`The local server on port ${PORT} exited with ${code}.`);
    }),
  ]);
  server.stdout.resume();
  return server;
}

// The worker that would run a coded tool must come with the policy that keeps it from the
// network. No site tool is coded today, so this guards the day one is added.
async function checkWorkerPolicy(base) {
  const response = await fetch(`${base}/runtime/sandbox-worker.js`);
  const policy = response.headers.get("content-security-policy") || "";
  const missing = WORKER_POLICY.filter((directive) => !policy.split(";").map((part) => part.trim()).includes(directive));
  if (!response.ok || missing.length) {
    throw new Error(`Gate failed: runtime/sandbox-worker.js answered ${response.status} with the policy "${policy}"; missing ${missing.join(", ") || "nothing"}.`);
  }
  console.log("\n> runtime/sandbox-worker.js carries its Content-Security-Policy");
}

let url = process.env.OPENDOOR_URL?.replace(/\/+$/, "");
let caller = process.env.CALLER_ORIGIN;
if (url && !caller) {
  throw new Error("Set CALLER_ORIGIN together with OPENDOOR_URL.");
}
// check_partner only sends this as the Origin header, so nothing has to listen there.
caller ||= `http://localhost:${Number(PORT) + 1}`;
if (url && new URL(caller).origin === ANY_SITE) {
  throw new Error(`CALLER_ORIGIN must be the origin of a real caller site, not the check's default ${ANY_SITE}.`);
}

let server;
try {
  run(process.execPath, [`${SCRIPTS}/build_network.mjs`, "site/open_door.hocon", "--manifest", "site/agent-manifest.json", "--check"]);
  runTests(["test/*.test.mjs", "dropin/test/*.test.mjs"], MIN_UNIT_TESTS);
  runTests(["site/tests/*.test.mjs"], MIN_SITE_TESTS);
  if (!url) {
    server = await serve();
    url = `http://127.0.0.1:${PORT}`;
  }
  // check_partner skips the CORS check for the site's own origin and still exits 0.
  if (new URL(url).origin === new URL(caller).origin) {
    throw new Error("CALLER_ORIGIN must be another site's origin.");
  }
  // Without OPENDOOR_URL the site is served from this loopback address.
  const shared = ownOriginPartners(url, JSON.parse(readFileSync("site/agent-manifest.json", "utf8")), JSON.parse(readFileSync("site/open_door.network.json", "utf8")));
  if (shared.length) {
    throw new Error(`Gate failed: a partner has the site's own origin (${new URL(url).origin}): ${shared.join(", ")}. Give the demo its own origin.`);
  }
  // Only on loopback: a static host such as GitHub Pages cannot set response headers.
  if (!process.env.OPENDOOR_URL) await checkWorkerPolicy(url);
  run(process.execPath, [`${SCRIPTS}/check_partner.mjs`, `${url}/open_door`]);
  run(process.execPath, [`${SCRIPTS}/check_partner.mjs`, `${url}/open_door`, "--origin", caller]);
  runTests(["e2e/spec6/*.test.mjs"], MIN_SPEC6_TESTS);
  console.log("\nGate passed.");
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  server?.kill();
}
