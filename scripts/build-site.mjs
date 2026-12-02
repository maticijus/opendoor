// Builds what the site serves from the rest of the repository.
//  - rules/rules.js as site/rules.js (the site's own check and the bridge read import it) and
//    dropin/opendoor-dropin.js as site/opendoor-dropin.js (the script other sites load).
//  - The four files that depend on the demo address, from site-src/ and site-src/config.json:
//    open_door.hocon, agent-manifest.json, index.html and site-data.js. The address is set in
//    that one place. With no address the build ships no demo_asker, no allowed peer and no
//    demo step on the page.
//  - site/open_door.network.json, from site/open_door.hocon, by the pinned upstream script.
// A test fails when a copy is old. Run: node scripts/build-site.mjs
import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const COPIES = [
  ["rules/rules.js", "site/rules.js"],
  ["dropin/opendoor-dropin.js", "site/opendoor-dropin.js"],
];
export const TEMPLATES = ["open_door.hocon", "agent-manifest.json", "index.html", "site-data.js"];
const BUILD_NETWORK = "vendor/agentic-web/skills/agentify-website/scripts/build_network.mjs";

/**
 * Fill one template.
 *
 * :param text: The template. {{#demo}}...{{/demo}} stays only when a demo address is set.
 * :param demoUrl: The folder address of the demo site, or "" for none.
 * :return: The file text.
 */
export function render(text, demoUrl) {
  if (!demoUrl) return text.replace(/\{\{#demo\}\}[\s\S]*?\{\{\/demo\}\}/g, "").replace("{{DEMO_JSON}}", "null");
  const url = new URL(demoUrl.endsWith("/") ? demoUrl : `${demoUrl}/`);
  const values = {
    DEMO_URL: url.href,
    DEMO_ORIGIN: url.origin,
    DEMO_NETWORK: `${url.href}little_oven_pizza`,
    DEMO_JSON: JSON.stringify({ name: "Demo pizza site", url: url.href }),
  };
  return text
    .replace(/\{\{\/?#?demo\}\}/g, "")
    .replace(/\{\{(\w+)\}\}/g, (all, key) => values[key] ?? all);
}

/** Write the four demo-dependent files into `outDir` (default site/). Return nothing. */
export function writeTemplates(demoUrl, outDir = `${ROOT}site/`) {
  for (const name of TEMPLATES) {
    writeFileSync(`${outDir}${name}`, render(readFileSync(`${ROOT}site-src/${name}`, "utf8"), demoUrl));
  }
}

export const configuredDemoUrl = () => JSON.parse(readFileSync(`${ROOT}site-src/config.json`, "utf8")).demoUrl || "";

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  for (const [from, to] of COPIES) {
    copyFileSync(`${ROOT}${from}`, `${ROOT}${to}`);
    console.log(`copied ${from} to ${to}`);
  }
  writeTemplates(configuredDemoUrl());
  console.log(`wrote ${TEMPLATES.join(", ")} (demo: ${configuredDemoUrl() || "none"})`);
  const built = spawnSync(process.execPath, [`${ROOT}${BUILD_NETWORK}`, `${ROOT}site/open_door.hocon`, "--manifest", `${ROOT}site/agent-manifest.json`], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
