// Open Door: modified from the agentify-website template bridge/bridge-actions.js. See NOTICE.
// The actions this site shares with other agent sites, through its action bridge.
import { SiteData } from "../site-data.js";

/**
 * Register the shared read. Every site may call it: it returns only what the public page
 * shows.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "get_site_state",
    description: "Read what Open Door is and which checks this build can run. Changes nothing. Call it before answering about Open Door or about a check.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute: SiteData.state,
  });
}
