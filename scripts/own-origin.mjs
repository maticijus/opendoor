// The gate's check that no partner shares the origin of the site itself. A partner on the
// same origin gets no consent card, shares the site's key store and may read any folder on
// it through the bridge.

/**
 * List the partners of a site that have the site's own origin.
 *
 * :param siteOrigin: The origin the site is served from, such as https://example.org.
 * :param manifest: The parsed agent-manifest.json.
 * :param network: The parsed open_door.network.json.
 * :return: The allowed_peers entries and partner URLs with that origin.
 */
export function ownOriginPartners(siteOrigin, manifest, network) {
  const urls = [
    ...(manifest.allowed_peers || []),
    ...Object.keys(network.link_labels || {}),
    ...(network.tools || []).flatMap((tool) => tool.tools || []).filter((ref) => /^https?:\/\//.test(ref)),
  ];
  const own = new URL(siteOrigin).origin;
  return [...new Set(urls.filter((url) => new URL(url).origin === own))];
}
