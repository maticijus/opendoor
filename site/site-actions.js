// Open Door: modified from the agentify-website template site-actions.js. See NOTICE.
// Registers this website's operations with the agent runtime. All of them read.
import { SiteData } from "./site-data.js";
import { checkPage, watchPage } from "./rules.js";
import { checkAgentInterface, getFixText, reportText, FIX_IDS } from "./check-interface.js";

const NOTE = "The rules read the page as it is on screen now and do not test what a screen reader says. A clean result records what the rules saw at that moment. It is not a conformance claim.";

// The rules watch focus from page load for D4, so the watch starts when the actions load.
let watch;

/**
 * Run the page rules on this page's own assistant.
 *
 * :return: The findings with fix text, what passed, what was not checked and a report text.
 */
async function checkAssistant() {
  const { findings, passed, notChecked } = await checkPage(document, { watch });
  const checked = { findings: findings.map(({ id, evidence, where, detail, fix, wcag, borderline }) => ({ id, evidence, where, detail, fix, wcag, borderline })), passed, notChecked, notice: NOTE };
  return { ok: true, ...checked, report: reportText(checked) };
}

/**
 * Register every site action with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  if (!watch && typeof MutationObserver === "function") watch = watchPage(document);
  actions.register({
    name: "get_site_state",
    description: "Read what Open Door is and which checks this build can run. Changes nothing. Call it before answering about Open Door or about a check.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: SiteData.state,
  });
  actions.register({
    name: "check_assistant",
    description: "Check the assistant on this page with the Open Door page rules and return the findings with their fix text. Changes nothing.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: checkAssistant,
  });
  actions.register({
    name: "check_agent_interface",
    description: "Check this site's own public agent files and runtime file with the Open Door rules. Changes nothing and reads no other site.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => checkAgentInterface({ base: new URL("./", document.URL).href }, new URL(document.URL).origin),
  });
  actions.register({
    name: "get_fix_text",
    description: "Read the fix text for finding ids from the Open Door rules. Changes nothing.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", minItems: 1, maxItems: FIX_IDS.length, items: { type: "string", enum: FIX_IDS } } },
      required: ["ids"],
      additionalProperties: false,
    },
    execute: getFixText,
  });
}
