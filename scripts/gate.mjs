// The Stage One gate. There is no official conformance validator yet, so this runs the
// pinned upstream build check and partner check, the site tests and the spec section 6
// tests. It stops at the first failure.
//
// With OPENDOOR_URL unset it serves site/ on loopback and checks that. To check a hosted
// site, set OPENDOOR_URL (the folder that holds agent-manifest.json) and CALLER_ORIGIN
// (the origin of a site that calls it).
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { globSync, readFileSync } from "node:fs";
import { ownOriginPartners } from "./own-origin.mjs";

const SCRIPTS = "vendor/agentic-web/skills/agentify-website/scripts";
const PORT = process.env.OPENDOOR_PORT || "8220";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));

function run(command, args) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Gate failed: ${command} ${args.join(" ")} (exit ${result.status ?? result.signal})`);
  }
}

// "node --test" exits 0 when its pattern matches no file, so count the files first.
function runTests(pattern, minFiles) {
  const files = globSync(pattern);
  if (files.length < minFiles) {
    throw new Error(`Gate failed: ${pattern} matched ${files.length} files, expected at least ${minFiles}.`);
  }
  run(process.execPath, ["--test", pattern]);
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

let url = process.env.OPENDOOR_URL?.replace(/\/+$/, "");
let caller = process.env.CALLER_ORIGIN;
if (url && !caller) {
  throw new Error("Set CALLER_ORIGIN together with OPENDOOR_URL.");
}
// check_partner only sends this as the Origin header, so nothing has to listen there.
caller ||= `http://localhost:${Number(PORT) + 1}`;
// check_partner skips the CORS check for the site's own origin and still exits 0.
if (url && new URL(url).origin === new URL(caller).origin) {
  throw new Error("CALLER_ORIGIN must be another site's origin.");
}

let server;
try {
  run(process.execPath, [`${SCRIPTS}/build_network.mjs`, "site/open_door.hocon", "--manifest", "site/agent-manifest.json", "--check"]);
  runTests("site/tests/*.test.mjs", 1);
  if (!url) {
    server = await serve();
    url = `http://127.0.0.1:${PORT}`;
  }
  // Without OPENDOOR_URL the site is served from this loopback address.
  const shared = ownOriginPartners(url, JSON.parse(readFileSync("site/agent-manifest.json", "utf8")), JSON.parse(readFileSync("site/open_door.network.json", "utf8")));
  if (shared.length) {
    throw new Error(`Gate failed: a partner has the site's own origin (${new URL(url).origin}): ${shared.join(", ")}. Give the demo its own origin.`);
  }
  run(process.execPath, [`${SCRIPTS}/check_partner.mjs`, `${url}/open_door`]);
  run(process.execPath, [`${SCRIPTS}/check_partner.mjs`, `${url}/open_door`, "--origin", caller]);
  run("npm", ["run", "e2e:spec6"]);
  console.log("\nGate passed.");
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  server?.kill();
}
