// "opendoor check --static": read the public files and runtime/ui.js of a site and judge
// them with checkSite() from the rules. No browser, no model. The target is a site folder
// or the URL of a site; only that folder or that origin is read.
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { checkSite } from "../rules/rules.js";

const MAX_BYTES = 2_000_000;
const HOPS = 3;

export const isUrl = (target) => /^https?:\/\//i.test(target);

// The body as text, or null when it is longer than MAX_BYTES after decoding (gzip included).
// It stops reading at the cap, so a body that never ends or inflates without end costs MAX_BYTES.
async function readCapped(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// A reader for one site: read("runtime/ui.js") gives the text, or null when it cannot be
// read. A redirect is followed only inside the origin that was asked for.
export function reader(target) {
  if (!isUrl(target)) {
    // A file name comes from the site's own manifest: it must stay inside the folder, also through symlinks.
    return async (file) => {
      try {
        const root = await realpath(target);
        const full = await realpath(path.resolve(root, file));
        if (path.relative(root, full).startsWith("..") || path.isAbsolute(path.relative(root, full))) return null;
        return (await readFile(full, "utf8")).slice(0, MAX_BYTES);
      } catch { return null; }
    };
  }
  const base = new URL(target.endsWith("/") ? target : `${target}/`);
  return async (file) => {
    try {
      let url = new URL(file, base);
      if (url.origin !== base.origin) return null;
      for (let hop = 0; hop <= HOPS; hop++) {
        const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) });
        const next = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && next) {
          url = new URL(next, url);
          if (url.origin !== base.origin) return null;
          continue;
        }
        return response.ok ? await readCapped(response) : null;
      }
    } catch { /* an unreachable file is "not read", and the rules say what that leaves unchecked */ }
    return null;
  };
}

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

// The manifest and the network file it names, parsed, or null for each that is not readable.
export async function readPublicFiles(read) {
  const manifest = parse(await read("agent-manifest.json") ?? "null");
  const named = manifest?.networks?.[0]?.hocon;
  const network = typeof named === "string" ? parse(await read(named.replace(/^\.\//, "")) ?? "null") : null;
  return { manifest, network };
}

export async function checkStatic(target) {
  if (!isUrl(target) && !(await stat(target).then((info) => info.isDirectory(), () => false))) {
    throw new Error(`Cannot read ${target}: it is not a folder. Nothing was checked.`);
  }
  const read = reader(target);
  const { manifest, network } = await readPublicFiles(read);
  const result = checkSite({ manifest, network, runtimeSource: await read("runtime/ui.js") });
  return { target, mode: "static", ...result };
}
