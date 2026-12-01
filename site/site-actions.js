// Open Door: modified from the agentify-website template site-actions.js. See NOTICE.
// Registers this website's operations with the agent runtime.
import { SiteData } from "./site-data.js";

/**
 * Register every site action with the runtime.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  actions.register({
    name: "get_site_state",
    description: "Read what Open Door is and which checks this build can run. Changes nothing. Call it before answering about Open Door or about a check.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute: SiteData.state,
  });
}
