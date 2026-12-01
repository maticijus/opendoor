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

let server;
try {
  run(process.execPath, [`${SCRIPTS}/build_network.mjs`, "site/open_door.hocon", "--manifest", "site/agent-manifest.json", "--check"]);
  run(process.execPath, ["--test", "site/tests/*.test.mjs"]);
  if (!url) {
    server = await serve();
    url = `http://127.0.0.1:${PORT}`;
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
