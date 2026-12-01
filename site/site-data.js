// The facts about Open Door that the page's action and the bridge's action both return.
// A test checks that index.html shows the same sentence.
export class SiteData {
  static ABOUT = "Open Door is an accessibility agent for agentic websites. This early build has no checks yet.";

  /**
   * Return a fresh copy of the site's state.
   *
   * :return: What Open Door is, and the checks this build can run.
   */
  static state() {
    return {
      name: "Open Door",
      about: SiteData.ABOUT,
      checks: [],
    };
  }
}
