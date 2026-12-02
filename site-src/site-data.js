// The facts about Open Door that the page's action and the bridge's action both return.
// A test checks that index.html shows the same sentence.
export class SiteData {
  static ABOUT = "Open Door checks the assistant of an agentic website for accessibility problems and gives the fix text for each one.";

  /**
   * The demo site: an agent site kept at an old version of the agentic-web runtime on
   * purpose, so the problems are still there to find. Null when no demo address is set.
   * Set in site-src/config.json; node scripts/build-site.mjs writes this file.
   */
  static DEMO = {{DEMO_JSON}};

  static CHECKS = [
    { name: "check_assistant", what: "Runs the page rules on the live assistant of the page it runs on. It sees only what is on screen." },
    { name: "check_agent_interface", what: "Reads the public agent files and runtime/ui.js of a site and runs the file and source rules. A partner call reads the site that asked." },
    { name: "get_fix_text", what: "Gives the fix text for finding ids, from the same rules." },
  ];

  static CANNOT = [
    "It does not test what a screen reader says.",
    "A clean result records what the rules saw at that moment. It is not a conformance claim.",
    "When the agent files or runtime/ui.js of a site cannot be read from another origin, the checks that need them do not run.",
  ];

  /**
   * Return a fresh copy of the site's state.
   *
   * :return: What Open Door is, the checks this build can run, what it cannot do and the demo site.
   */
  static state() {
    return {
      name: "Open Door",
      about: SiteData.ABOUT,
      checks: SiteData.CHECKS.map((item) => ({ ...item })),
      cannot: [...SiteData.CANNOT],
      ...(SiteData.DEMO && { demo: { ...SiteData.DEMO } }),
    };
  }
}
