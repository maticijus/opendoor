// "opendoor check --static": read the public files and runtime/ui.js of a site and judge
// them with checkSite() from the rules. No browser, no model. The target is a site folder
// or the URL of a site; only that folder or that origin is read.
import { readFile, realpath, stat } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";
import { checkSite } from "../rules/rules.js";
import { pinnedLookup, pinTarget } from "./pin.mjs";

const MAX_BYTES = 2_000_000;
const HOPS = 3;

export const isUrl = (target) => /^https?:\/\//i.test(target);

// The body as text, or null when it is longer than MAX_BYTES after decoding (gzip included).
// It stops reading at the cap, so a body that never ends or inflates without end costs MAX_BYTES.
async function readCapped(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const DECODERS = { gzip: zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

// One GET that connects to the pinned address (when there is a pin) and keeps the URL's name for
// the Host header and the TLS name. Resolves with { status, location, body }; body is the decoded stream.
function get(url, pin) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).request(url, {
      agent: false,
      headers: { "accept-encoding": "gzip, deflate, br" },
      signal: AbortSignal.timeout(15000),
      ...(pin && { lookup: pinnedLookup(pin) }),
    }, (response) => {
      const decode = DECODERS[String(response.headers["content-encoding"]).trim().toLowerCase()];
      const body = decode ? response.pipe(decode()) : response;
      response.on("error", (error) => body.destroy(error));
      // Stopping at the cap or at a redirect must also end the connection, or an endless body keeps the process alive.
      body.once("close", () => response.destroy());
      resolve({ status: response.statusCode, location: response.headers.location, body });
    });
    request.on("error", reject).end();
  });
}

// A reader for one site: read("runtime/ui.js") gives the text, or null when it cannot be
// read. A redirect is followed only inside the origin that was asked for, so the pin of that
// host covers every hop.
export function reader(target, pin = null) {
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
        const response = await get(url, pin);
        if (response.status >= 300 && response.status < 400 && response.location) {
          response.body.destroy();
          url = new URL(response.location, url);
          if (url.origin !== base.origin) return null;
          continue;
        }
        if (response.status < 200 || response.status > 299) { response.body.destroy(); return null; }
        return await readCapped(response.body);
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

// options: { allowPrivate, lookup } as for pinTarget().
export async function checkStatic(target, options = {}) {
  if (!isUrl(target) && !(await stat(target).then((info) => info.isDirectory(), () => false))) {
    throw new Error(`Cannot read ${target}: it is not a folder. Nothing was checked.`);
  }
  const read = reader(target, await pinTarget(target, options));
  const { manifest, network } = await readPublicFiles(read);
  const result = checkSite({ manifest, network, runtimeSource: await read("runtime/ui.js") });
  return { target, mode: "static", ...result };
}
