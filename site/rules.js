// Open Door rules for the assistant widget of an agentic website. One file with no imports
// and no work at load time, so it runs in a page and in Node.
//
// Three kinds of evidence:
//   checkPage()          the live DOM                      "seen in page"
//   checkRuntimeSource() the text of runtime/ui.js         "from source"
//   checkPublicFiles()   agent-manifest.json, network JSON "from public file"
//
// Each returns { findings, passed, notChecked }. "passed" means the rule looked and found
// no defect. "notChecked" means it could not look: the state was not on screen, or the
// code or file it reads was not there. A rule never proves what a screen reader speaks.

// Success criteria are WCAG 2.2. Which criterion a defect falls under is our judgment.
export const CATALOG = {
  D1: {
    wcag: ["4.1.3 (AA)"],
    fix: 'Give the message list role="log" in the first markup. Give error messages role="alert". Keep one status element in the page and change only its text.',
  },
  D2: {
    wcag: ["2.1.1 (A)", "4.1.2 (A)"],
    fix: 'Make each agent card a <button type="button">, so Tab reaches it and Enter or Space opens it. Put the agent state in the button text, hidden visually if needed.',
  },
  D3: {
    wcag: ["4.1.2 (A)", "2.4.3 (A)"],
    fix: 'Build the agent details panel as a <dialog> opened with showModal(). Name it from its heading with aria-labelledby. Check that the close button has a name, Escape closes the panel and focus returns to the card.',
  },
  D4: {
    wcag: ["2.4.3 (A)"],
    fix: 'Before you disable the controls of a form or choice card, move focus to an element that stays usable, such as the card (with tabindex="-1") or the chat input.',
  },
  D5: {
    wcag: ["4.1.3 (AA)", "2.4.3 (A)"],
    fix: 'Give the partner window card role="group" and a name. Move focus to its title when it appears. Move focus to the chat input after the answer.',
  },
  D6: {
    wcag: ["2.1.1 (A)"],
    fix: "Build each log row that has hidden detail as <details> with a <summary>, so the keyboard can open it.",
  },
  D7: {
    wcag: ["4.1.2 (A)"],
    fix: "Set aria-pressed (or aria-expanded, since it shows a panel) on the developer toggle each time its state changes.",
  },
  D8: {
    wcag: ["1.3.1 (A)"],
    fix: "Wrap each group of checkboxes in a <fieldset> and put the field title in its <legend>.",
  },
  D9: {
    wcag: ["1.4.3 (AA)"],
    fix: "Give developer log text a contrast of at least 4.5 to 1 against its background. Style error text with a class whose colour fits that background.",
  },
  D10: {
    wcag: ["4.1.3 (AA)"],
    fix: 'Give the settings message element role="status". On an invalid field set aria-invalid="true" and point aria-describedby at the message.',
  },
  D11: {
    wcag: ["1.3.1 (A)"],
    fix: 'Start each chat message with text that names its author, such as "You:" or "Assistant:", hidden visually if needed.',
  },
  D12: {
    wcag: ["3.3.2 (A)", "4.1.2 (A)"],
    borderline: true,
    fix: "Give the chat input a <label> whose text stays the same during a turn. A visible label also helps sighted visitors; a visually hidden one fixes only the name a screen reader reads.",
  },
  CONSENT: {
    wcag: ["4.1.3 (AA)", "2.4.3 (A)"],
    fix: 'Give the consent card role="group" and a name from its title. Move focus to the title when the card appears, unless the visitor is typing elsewhere on the page.',
  },
  F1: {
    wcag: ["2.4.6 (AA)"],
    fix: "Add a link_labels entry with a clear name for each partner URL. The consent card shows that name.",
  },
  F2: {
    wcag: ["2.4.6 (AA)"],
    fix: "Give each partner its own name in link_labels, so the visitor can tell the consent cards apart.",
  },
  F3: {
    wcag: ["3.3.2 (A)", "2.4.6 (AA)"],
    fix: "Add a plain language title to each form field in the schema. Without one the visible label is the raw field key.",
  },
  F4: {
    wcag: ["1.3.1 (A)", "2.4.6 (AA)"],
    fix: "Add a title to the widget, so its heading and its group name say what it is for.",
  },
};

export const PAGE_IDS = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "CONSENT"];
const SOURCE_IDS = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D10", "D12", "CONSENT"];
const FILE_IDS = ["F1", "F2", "F3", "F4"];
const MAX_SOURCE = 2_000_000;

// Text from a checked site goes into results: one line, no control characters, short.
const clip = (value) => String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 100);

function finding(id, evidence, where, detail) {
  const { wcag, fix, borderline = false } = CATALOG[id];
  return { id, where, evidence, wcag: { criteria: [...wcag], basis: "our judgment" }, fix, detail, borderline };
}

// outcomes: id -> undefined (could not look), null (no defect) or [where, detail].
function report(ids, evidence, outcomes) {
  const result = { findings: [], passed: [], notChecked: [] };
  for (const id of ids) {
    const outcome = outcomes[id];
    if (outcome === undefined) result.notChecked.push(id);
    else if (outcome === null) result.passed.push(id);
    else result.findings.push(finding(id, evidence, ...outcome));
  }
  return result;
}

// ---- live page ---------------------------------------------------------------------

const named = (el) => !!(el.getAttribute("aria-label")?.trim() || el.getAttribute("aria-labelledby")?.trim());
const namedGroup = (el) => ["group", "region", "dialog", "alertdialog", "article"].includes(el.getAttribute("role")) && named(el);

// D4 happens in a moment, so watch from page load and pass the result to checkPage().
export function watchPage(doc) {
  const seen = { locks: 0, lost: 0 };
  let focused = null;
  doc.addEventListener("focusin", (event) => { focused = event.target; }, true);
  new doc.defaultView.MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      const locked = target.matches?.(".ns-widget.done") && !/\bdone\b/.test(oldValue || "");
      if (!locked || !target.contains(focused)) continue;
      // The browser moves focus off a disabled control a moment after it is disabled.
      doc.defaultView.setTimeout(() => {
        seen.locks += 1;
        if (doc.activeElement === doc.body) seen.lost += 1;
      }, 100);
    }
  }).observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  return seen;
}

// A rule on a set of elements: none on screen, all fine, or some bad. The detail ends in
// the count, so it reads the same for one element and for many.
const each = (elements, where, isBad, what, note = "") => {
  if (!elements.length) return undefined;
  const bad = elements.filter(isBad).length;
  return bad ? [where, `${what}: ${bad} of ${elements.length}.${note}`] : null;
};

const NOT_FOCUS = " Focus and announcement are not checked.";

// The agent details panel is judged only while it is on screen. A closed native dialog
// has no hidden attribute, so its open state is what counts.
function detailsPanel(doc) {
  const el = doc.querySelector("#ns-modal:not([hidden])");
  if (!el) return undefined;
  const selector = 'dialog,[role="dialog"]';
  const dialog = el.closest(selector) || el.querySelector(selector);
  if (dialog?.matches("dialog:not([open])") || !el.getClientRects().length) return undefined;
  const modal = dialog && (dialog.getAttribute("aria-modal") === "true" || dialog.matches(":modal"));
  return modal && named(dialog) ? null : ["#ns-modal", "The open agent details panel is not a named modal dialog."];
}

function pageRules(doc, watch) {
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const one = (selector, isBad, detail) => {
    const el = $(selector);
    if (!el) return undefined;
    return isBad(el) ? [selector, detail] : null;
  };
  const hint = $("#ns-profile-hint");
  const model = $("#ns-model");
  const modelError = hint && model && /model/i.test(hint.textContent) && doc.activeElement === model;

  return {
    D1: one("#ns-msgs", (el) => !el.closest('[aria-live]:not([aria-live="off"]),[role="log"],[role="status"],[role="alert"]'),
      "The message list is in no live region. Screen reader output is not tested."),
    D2: each(all(".ns-anode"), ".ns-anode",
      (el) => el.tagName !== "BUTTON" && !(el.getAttribute("role") === "button" && el.tabIndex >= 0),
      "Agent cards the keyboard cannot operate"),
    D3: detailsPanel(doc),
    D4: watch?.locks
      ? (watch.lost ? [".ns-widget", `Card locks after which focus fell to the page body: ${watch.lost} of ${watch.locks}.`] : null)
      : undefined,
    D5: each(all(".ns-action-window").filter((el) => el.querySelector(".ns-consent-actions")), ".ns-action-window",
      (el) => !namedGroup(el), "Waiting partner window cards with no group role and name", NOT_FOCUS),
    D6: each(all("#ns-rows .ns-row").filter((row) => row.querySelector("pre")), "#ns-rows .ns-row",
      (row) => !row.matches("[tabindex]") && !row.querySelector("summary,button,[tabindex]"),
      "Log rows with hidden detail the keyboard cannot reach"),
    D7: one("#ns-devtoggle", (el) => !el.hasAttribute("aria-pressed") && !el.hasAttribute("aria-expanded"),
      "The developer toggle exposes no state."),
    D8: each(all(".ns-w-multi"), ".ns-w-multi",
      (el) => !el.closest("fieldset")?.querySelector("legend")?.textContent.trim() && !namedGroup(el),
      "Checkbox groups with no group name"),
    D10: modelError
      ? (model.hasAttribute("aria-invalid") && model.hasAttribute("aria-describedby")) || hint.closest('[aria-live],[role="status"],[role="alert"]')
        ? null
        : ["#ns-model", "The model error is not tied to the field and is not in a live region. Screen reader output is not tested."]
      : undefined,
    D11: each(all("#ns-msgs > .ns-msg").filter((el) => /\b(user|bot)\b/.test(el.className) && !el.matches(".ns-consent,.ns-turn-status")),
      "#ns-msgs > .ns-msg",
      (el) => !namedGroup(el) && !/^\s*(you|assistant)\s*:/i.test(el.textContent),
      "Messages that do not say who wrote them", ' The check accepts a named group or the English words "You:" and "Assistant:" only.'),
    D12: one("#ns-input", (el) => !el.labels?.length && !named(el), "The chat input has a placeholder and no label."),
    CONSENT: each(all(".ns-consent:not(.ns-action-window)").filter((el) => el.querySelector(".ns-consent-actions")), ".ns-consent",
      (el) => !namedGroup(el), "Waiting consent cards with no group role and name", NOT_FOCUS),
  };
}

// D9 uses the colour contrast rule of axe-core. Pass the axe object that runs in the page.
// Without it, or while the developer log is not on screen, D9 is not checked.
async function logContrast(doc, axe) {
  const rows = doc.querySelector("#ns-rows");
  if (!axe || !rows?.getClientRects().length || !rows.textContent.trim()) return undefined;
  const { violations, passes } = await axe.run(rows, { runOnly: { type: "rule", values: ["color-contrast"] } });
  const low = violations.flatMap((violation) => violation.nodes);
  if (low.length) return ["#ns-rows", `Developer log texts below the contrast minimum: ${low.length}.`];
  return passes.length ? null : undefined;
}

export async function checkPage(doc, { watch, axe = doc.defaultView?.axe } = {}) {
  // Without the widget's message list, no rule has anything to judge.
  if (!doc.querySelector("#ns-msgs")) return report(PAGE_IDS, "seen in page", {});
  const outcomes = { ...pageRules(doc, watch), D9: await logContrast(doc, axe) };
  return report(PAGE_IDS, "seen in page", outcomes);
}

// ---- runtime source ----------------------------------------------------------------

// Each rule finds the code it reads (find), then looks for the defect in it, or for the
// absence of the repair the page rule asks for (bad). Code that is not found means an
// unknown version, so the rule reports "not checked". A passed source rule means the
// code shows the repair, not that the behaviour works.
const GROUP_ROLE = /\bel\.setAttribute\("role", "(group|region|dialog|alertdialog|article)"\)/;
const GROUP_NAME = /\bel\.setAttribute\("aria-label(ledby)?",/;
const LIVE_TAG = /\srole="(log|status|alert)"|\saria-live="(polite|assertive)"/;
// A card passes when the code gives its own element, el, a group role and a name.
const unnamedCard = (code) => !(GROUP_ROLE.test(code) && GROUP_NAME.test(code));

const SOURCE_RULES = {
  D1: { find: /<[a-z]+\b[^<>]{0,200}\bid="ns-msgs"[^<>]{0,200}>/, bad: (code) => !LIVE_TAG.test(code) },
  D2: { find: /function renderANodes\(\)[\s\S]{0,3000}?\n {2}\}/, bad: (code) => /createElement\("div"\);\s*el\.className = "ns-anode /.test(code) },
  D3: {
    find: /<[a-z]+\b[^<>]{0,200}\bid="ns-modal"[^<>]{0,200}>/,
    bad: (tag, all) => {
      const dialog = /^<dialog\b|\srole="dialog"/.test(tag);
      const modal = /\saria-modal="true"/.test(tag) || /\bmodal\.showModal\(/.test(all);
      const name = /\saria-label(ledby)?="/.test(tag) || /\bmodal\.setAttribute\("aria-label(ledby)?",/.test(all);
      return !(dialog && modal && name);
    },
  },
  D4: { find: /function lockWidget\([^)]{0,80}\)\s*\{[\s\S]{0,1200}?\n\}/, bad: (code) => !code.includes(".focus(") },
  D5: { find: /setActionWindowPrompt\(\([\s\S]{0,5000}?\n {2}\}\)\);/, bad: unnamedCard },
  D6: { find: /function addRow\([\s\S]{0,2000}?\n\}/, bad: (code) => code.includes('addEventListener("click"') && !/tabindex|tabIndex|summary|createElement\("button"\)|<button/.test(code) },
  D7: { find: /const applyDev = \(\) => \{[\s\S]{0,800}?\n {2}\};/, bad: (code) => !/aria-pressed|aria-expanded|ariaPressed|ariaExpanded/.test(code) },
  D8: { find: /function renderField\([\s\S]{0,6000}?\n\}/, bad: (code) => /const rowTag = radio \? "fieldset" : "div";/.test(code) && !/class="ns-w-multi"[^>\n]{0,80}role="group"/.test(code) },
  D10: {
    find: /<[a-z]+\b[^<>]{0,200}\bid="ns-profile-hint"[^<>]{0,200}>/,
    bad: (tag, all) => !LIVE_TAG.test(tag) &&
      !(/\bmodelEl\.setAttribute\("aria-invalid",/.test(all) && /\bmodelEl\.setAttribute\("aria-describedby",/.test(all)),
  },
  D12: { find: /<input\b[^<>]{0,200}\bid="ns-input"[^<>]{0,300}>/, bad: (code, all) => !/aria-label/.test(code) && !/for="ns-input"/.test(all) },
  CONSENT: { find: /className = "ns-msg bot ns-consent";[\s\S]{0,4000}?\n {2}\}\);/, bad: unnamedCard },
};

// text is the fetched runtime/ui.js, or null when it could not be read. It is only matched
// against patterns, never run.
export function checkRuntimeSource(text) {
  const readable = typeof text === "string" && text.length > 0 && text.length <= MAX_SOURCE;
  const outcomes = {};
  for (const [id, { find, bad }] of readable ? Object.entries(SOURCE_RULES) : []) {
    const match = find.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split("\n").length;
    outcomes[id] = bad(match[0], text) ? [`runtime/ui.js:${line}`, "The runtime code has the known defect pattern or lacks the repair this rule looks for."] : null;
  }
  return report(SOURCE_IDS, "from source", outcomes);
}

// ---- public agent files ------------------------------------------------------------

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const hasText = (value) => typeof value === "string" && !!value.trim();

function partnerRules(network) {
  const agents = Array.isArray(network?.tools) ? network.tools : [];
  const urls = [...new Set(agents.flatMap((agent) => (Array.isArray(agent?.tools) ? agent.tools : []))
    .filter((tool) => typeof tool === "string" && /^https?:\/\//.test(tool)))];
  if (!urls.length) return {};
  const labels = urls.map((url) => [url, network.link_labels?.[url]]);
  const missing = labels.filter(([, label]) => !hasText(label)).map(([url]) => url);
  const names = labels.map(([, label]) => label).filter(hasText).map((label) => label.trim().toLowerCase());
  const repeated = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  return {
    F1: missing.length ? ["network file link_labels", `Partners with no name: ${missing.length}. First: ${clip(missing[0])}`] : null,
    F2: repeated.length ? ["network file link_labels", `More than one partner is named: ${clip(repeated[0])}`] : null,
  };
}

function welcomeRules(manifest) {
  const widget = manifest?.welcome?.widget;
  if (!isObject(widget)) return {};
  const at = "agent-manifest.json welcome.widget";
  const outcomes = { F4: hasText(widget.title) ? null : [at, "The welcome widget has no title."] };
  const properties = widget.schema?.properties;
  if (isObject(properties) && Object.keys(properties).length) {
    const bare = Object.entries(properties).filter(([, field]) => !hasText(field?.title)).map(([key]) => key);
    outcomes.F3 = bare.length ? [`${at}.schema.properties.${clip(bare[0])}`, `Form fields with no title: ${bare.length}.`] : null;
  }
  return outcomes;
}

// manifest and network are the parsed JSON files, or null when they could not be read.
export function checkPublicFiles({ manifest = null, network = null } = {}) {
  return report(FILE_IDS, "from public file", { ...partnerRules(network), ...welcomeRules(manifest) });
}

// What a caller can learn about another site from the files it can fetch. notice says in
// plain words what was not checked; show it to the user with the findings.
export function checkSite({ manifest = null, network = null, runtimeSource = null } = {}) {
  const source = checkRuntimeSource(runtimeSource);
  const files = checkPublicFiles({ manifest, network });
  const looked = source.findings.length + source.passed.length;
  const scope = "The public agent files do not describe the assistant widget, so they check nothing in D1 to D12 or the consent card.";
  const sourceNote = !hasText(runtimeSource)
    ? "runtime/ui.js was not readable. None of D1 to D12 or the consent card was checked."
    : looked
      ? `runtime/ui.js was read. Not checked from it: ${[...source.notChecked, "D9", "D11"].join(", ")}.`
      : "runtime/ui.js was read but is an unknown version. None of D1 to D12 or the consent card was checked.";
  const checked = new Set([...source.findings.map((item) => item.id), ...source.passed]);
  return {
    findings: [...source.findings, ...files.findings],
    passed: [...source.passed, ...files.passed],
    notChecked: [...PAGE_IDS.filter((id) => !checked.has(id)), ...files.notChecked],
    notice: `${sourceNote} ${scope}`,
  };
}
