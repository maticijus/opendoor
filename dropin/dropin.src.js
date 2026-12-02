// Open Door drop-in: the part that is not rules.js. scripts/build-dropin.mjs puts rules.js
// above this code and wraps both in one classic script, dropin/opendoor-dropin.js. Names
// from rules.js (checkPage, watchPage) are in scope here.
//
// What a site adds: <script src=".../opendoor-dropin.js"></script> after the page loads the
// assistant, and the two action names in agent-manifest.json actions.agentTools.
//   check_assistant         read   runs the page rules on the live widget.
//   apply_assistant_fixes   irreversible  patches the live widget for ids on a fixed list.
//                                  The runtime asks the visitor in its own dialog first,
//                                  on the chat form path and on the model tool path.
// A patch lasts until the page reloads. Nothing here runs text from a peer or inserts it as markup.

// The only ids this script will patch, each with the sentence the visitor sees when asked.
const FIXES = {
  D1: "Mark the message list as a live log and mark error messages as alerts.",
  D2: "Make each agent card a keyboard button: Tab reaches it, Enter or Space opens it.",
  D4: "When a form or choice locks, move focus to it, so focus does not stay on the page.",
  CONSENT: "Name each consent card as a group and move focus to its title when it appears.",
};
const ALLOWED = Object.keys(FIXES);
const READY_MS = 30000;

const enabled = new Set();
const watch = watchPage(document);
let lastFocus = null;
let lastCard = -1;
const cardIndex = (el) => [...document.querySelectorAll(".ns-anode")].indexOf(el.closest?.(".ns-anode"));
document.addEventListener("focusin", (event) => { lastFocus = event.target; lastCard = cardIndex(event.target); }, true);

function patchLog() {
  const log = document.querySelector("#ns-msgs");
  if (!log) return;
  if (!log.hasAttribute("role")) log.setAttribute("role", "log");
  for (const el of log.querySelectorAll(":scope > .ns-msg.bot:not([role])")) {
    if (el.textContent.trimStart().startsWith("⚠")) el.setAttribute("role", "alert");
  }
}

function patchCards() {
  for (const el of document.querySelectorAll(".ns-anode:not(button)")) {
    if (el.dataset.odKey) continue;
    el.dataset.odKey = "1";
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    el.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      el.click();
    });
  }
}

// moveFocus is true only for cards that appear while the visitor is looking at the chat.
function patchConsent(moveFocus) {
  for (const el of document.querySelectorAll(".ns-consent:not(.ns-action-window):not([data-od-seen])")) {
    const title = el.querySelector(".ns-consent-title");
    if (!title) continue;
    el.dataset.odSeen = "1";
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", title.textContent.trim().slice(0, 200));
    title.tabIndex = -1;
    const active = document.activeElement;
    const chat = el.closest(".ns-chat") || el.parentElement;
    if (moveFocus && (!active || active === document.body || chat.contains(active))) title.focus({ preventScroll: true });
  }
}

// A card locks by disabling its controls, and the browser then drops focus to the body.
// Known limit: lastFocus is the last element focused anywhere, so a click on bare page just
// before a lock can pull focus into the card. Track focusout if that shows up.
function keepFocus(records) {
  for (const { target, oldValue } of records) {
    if (!target.matches?.(".ns-widget.done") || /\bdone\b/.test(oldValue || "")) continue;
    if (!lastFocus || !target.contains(lastFocus)) continue;
    const active = document.activeElement;
    if (active && active !== document.body && !target.contains(active)) continue;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
}

// Some runtimes rebuild every agent card on a status change, and a focused card is
// removed with the rest, so focus drops to the body. Give it to the card now at the same place.
function keepCardFocus() {
  if (lastCard < 0 || !lastFocus || lastFocus.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  document.querySelectorAll(".ns-anode")[lastCard]?.focus({ preventScroll: true });
}

function patchAll(moveFocus) {
  if (enabled.has("D1")) patchLog();
  if (enabled.has("D2")) patchCards();
  if (enabled.has("CONSENT")) patchConsent(moveFocus);
}

// The runtime draws the widget again (cards on every status change, messages on every
// turn), so every change in the page is a reason to patch again. The patches are cheap
// and skip what they already did.
new MutationObserver((records) => {
  if (!enabled.size) return;
  if (enabled.has("D4")) keepFocus(records);
  patchAll(true);
  if (enabled.has("D2")) keepCardFocus();
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });

const NOTE = "Findings come from the live page. A patch lasts until the page reloads, and the rules do not test what a screen reader says.";

async function runCheck() {
  const { findings, passed, notChecked } = await checkPage(document, { watch });
  return {
    findings: findings.map((item) => ({ ...item, canApply: ALLOWED.includes(item.id) })),
    passed,
    notChecked,
    appliable: ALLOWED,
    applied: [...enabled],
    notice: NOTE,
  };
}

function actions() {
  const check = {
    name: "check_assistant",
    description: "Check this page's assistant widget for accessibility defects with the Open Door rules and return the findings, with the fix text for each. Read only.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: runCheck,
  };
  const apply = {
    name: "apply_assistant_fixes",
    // The runtime shows this text in the approval dialog, so it lists what each id changes.
    description: `Patch this page's assistant widget, for the finding ids given. The visitor is asked to approve first. The change affects the live page only, and a reload undoes it. What each id does:\n${ALLOWED.map((id) => `${id}: ${FIXES[id]}`).join("\n")}`,
    effect: "irreversible",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", minItems: 1, maxItems: ALLOWED.length, items: { type: "string", enum: ALLOWED } } },
      required: ["ids"],
      additionalProperties: false,
    },
    async execute({ ids }) {
      // The registry checks the schema first. This check stays, so a change to the schema
      // alone cannot let another id through. The runtime has already asked the visitor.
      const list = Array.isArray(ids) ? [...new Set(ids)] : [];
      if (!list.length || list.some((id) => !ALLOWED.includes(id))) throw new Error(`Refused: ids must be from ${ALLOWED.join(", ")}.`);
      for (const id of list) enabled.add(id);
      // Locks before the patch are history. D4 counts the locks after it.
      if (enabled.has("D4")) Object.assign(watch, { locks: 0, lost: 0 });
      patchAll(false);
      const after = await runCheck();
      return {
        applied: list,
        stillFound: after.findings.map((item) => item.id).filter((id) => list.includes(id)),
        notChecked: after.notChecked.filter((id) => list.includes(id)),
        notice: NOTE,
      };
    },
  };
  return [check, apply];
}

// The runtime puts window.__nsweb up once it has booted. Its source calls that object a
// debugging aid, so upstream could remove it. When it is not there the drop-in does
// nothing and says so in the console.
function whenBooted() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const look = () => {
      const engine = window.__nsweb?.engine;
      if (engine?.top?.network && engine.actions) return resolve(engine);
      if (Date.now() - started > READY_MS) return reject(new Error("window.__nsweb.engine did not appear."));
      setTimeout(look, 100);
    };
    look();
  });
}

if (!window.OpenDoorDropin) {
  const ready = whenBooted().then((engine) => {
    const scope = { base: engine.top.base, network: engine.top.network.name };
    for (const definition of actions()) engine.actions.register(scope, definition);
    engine.actions.onChange?.();
    return engine;
  });
  ready.catch((error) => console.warn(`Open Door drop-in is not active: ${error.message}`));
  window.OpenDoorDropin = { ready, allowed: Object.freeze([...ALLOWED]), applied: () => [...enabled] };
}
