// Open Door: modified from the agentify-website template bridge/bridge-actions.js. See NOTICE.
// The actions this site shares with other agent sites, through its action bridge. Each one
// is a read. check_agent_interface reads only the public files of the site that called, from
// this frame, with no cookies.
import { SiteData } from "../site-data.js";
import { checkAgentInterface, getFixText, FIX_IDS } from "../check-interface.js";

const SHARED = { effect: "read", availability: "bridge", callerOrigins: ["*"] };

/**
 * Register the shared reads. Every site may call them: they return only what Open Door's own
 * page shows, or what the rules find in the public files of the site that asks.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    ...SHARED,
    name: "get_site_state",
    description: "Read what Open Door is and which checks this build can run. Changes nothing. Call it before answering about Open Door or about a check.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: SiteData.state,
  });
  actions.register({
    ...SHARED,
    name: "check_agent_interface",
    description: "Check the assistant of the site that is asking, from its public agent files and its runtime file. Changes nothing and reads no other site. Give base only when the site's agent-manifest.json is not at the root of its address.",
    inputSchema: {
      type: "object",
      properties: { base: { type: "string", maxLength: 500, description: "The folder address of the asking site's agent-manifest.json. It must be on the asking site's origin." } },
      additionalProperties: false,
    },
    execute: ({ base }, { callerOrigin }) => checkAgentInterface({ base }, callerOrigin),
  });
  actions.register({
    ...SHARED,
    name: "get_fix_text",
    description: "Read the fix text for finding ids from the Open Door rules. Changes nothing.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", minItems: 1, maxItems: FIX_IDS.length, items: { type: "string", enum: FIX_IDS } } },
      required: ["ids"],
      additionalProperties: false,
    },
    execute: getFixText,
  });
}
