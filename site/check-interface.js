// What the bridge read check_agent_interface and the page's own copy of it do. It reads
// public files of one origin, runs the Open Door rules (rules.js) on them and returns the
// findings with the fix text the rules hold. No model writes any of it.
import { CATALOG, checkSite } from "./rules.js";

const TIMEOUT_MS = 10000;
const MAX_BYTES = 2_000_000;

/**
 * Fetch one text file with no cookies and no redirect. A failure is a reason, not an error.
 *
 * :param url: The file's address.
 * :return: {text} or {error}.
 */
async function read(url) {
  try {
    const response = await fetch(url, { credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    if (Number(response.headers.get("content-length")) > MAX_BYTES) return { error: "file too large" };
    // Count while reading, so a body that never ends is cut off at the cap.
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return { error: "file too large" };
      }
      chunks.push(part.value);
    }
    return { text: await new Blob(chunks).text() };
  } catch (error) {
    return { error: String(error?.message || error).slice(0, 120) };
  }
}

async function readJson(url) {
  const file = await read(url);
  if (file.error) return file;
  try {
    return { json: JSON.parse(file.text) };
  } catch {
    return { error: "not valid JSON" };
  }
}

const wording = (finding) => `${finding.id} (${finding.evidence}, ${finding.where}): ${finding.fix}`;

/**
 * The result of a check as plain lines: one per finding with its fix text, then what
 * passed and what was not checked. The model repeats these lines and adds nothing.
 *
 * :param result: findings, passed, notChecked and notice.
 * :return: The text.
 */
export function reportText({ findings, passed, notChecked, notice }) {
  return [...findings.map(wording), `Passed: ${passed.join(", ") || "none"}.`, `Not checked: ${notChecked.join(", ") || "none"}.`, notice].join("\n");
}

/**
 * Read the public agent files and the runtime file of a site and check them.
 *
 * :param args: {base}, the folder of the site's agent-manifest.json when it is not at the
 *   root of the origin. It must be on the same origin.
 * :param origin: The origin to read: the page that called, or this page's own origin.
 * :return: {ok: false, reason} when nothing could be read, else the findings, what passed,
 *   what was not checked, a notice and a plain report text.
 */
export async function checkAgentInterface({ base } = {}, origin) {
  let root;
  try {
    const url = new URL(base || "/", origin);
    if (!/^https?:$/.test(url.protocol) || url.origin !== origin) throw new Error("not the same origin");
    root = url.href.replace(/[?#].*$/, "").replace(/\/?$/, "/");
  } catch {
    return { ok: false, reason: `base must be a folder on ${origin}, the site that asked.` };
  }
  const manifest = await readJson(`${root}agent-manifest.json`);
  if (manifest.error) {
    const folder = manifest.error === "HTTP 404" && root === `${origin}/` ? " If the site is in a folder, give its folder address." : "";
    return { ok: false, reason: `Could not read ${root}agent-manifest.json: ${manifest.error}.${folder}` };
  }
  let network = { error: "the manifest names no network file" };
  const named = manifest.json?.networks?.[0]?.hocon;
  if (typeof named === "string") {
    try {
      const url = new URL(named, root);
      network = url.origin === origin ? await readJson(url.href) : { error: "the network file is on another origin" };
    } catch {
      network = { error: "the network file address is not valid" };
    }
  }
  const source = await read(`${root}runtime/ui.js`);
  const result = checkSite({ manifest: manifest.json, network: network.json ?? null, runtimeSource: source.text ?? null });
  const findings = result.findings.map(({ id, evidence, where, detail, fix, wcag, borderline }) => ({ id, evidence, where, detail, fix, wcag, borderline }));
  const notice = source.error ? `${result.notice} (runtime/ui.js: ${source.error}.)` : result.notice;
  const checked = { findings, passed: result.passed, notChecked: result.notChecked, notice };
  return { ok: true, checked: root, ...checked, report: reportText(checked) };
}

/**
 * The fix text for finding ids, from the rules' catalog. Unknown ids get no entry.
 *
 * :param args: {ids}.
 * :return: The fixes and a plain report text.
 */
export function getFixText({ ids } = {}) {
  const known = (Array.isArray(ids) ? [...new Set(ids)] : []).filter((id) => Object.hasOwn(CATALOG, id));
  const fixes = known.map((id) => ({ id, fix: CATALOG[id].fix, wcag: CATALOG[id].wcag }));
  return { ok: true, fixes, report: fixes.map((item) => `${item.id}: ${item.fix}`).join("\n") || "No known id was given." };
}

export const FIX_IDS = Object.keys(CATALOG);
