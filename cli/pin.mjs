// Address pinning for a URL target. The browser and the static reader compare names, so a
// name that resolves, or later rebinds, to a loopback, private or link-local address would
// reach the internal hosts of whoever runs the CLI. pinTarget() resolves the host once, refuses
// those answers, and returns the one address that browser and reader both connect to.
import dns from "node:dns/promises";
import { isIP } from "node:net";

// The default lookup: every A and AAAA answer, in the order the system gives them.
const systemLookup = (host) => dns.lookup(host, { all: true, verbatim: true });

// An IPv6 address as eight 16-bit numbers. Takes "::", "::1", a dotted tail and a zone id.
function groups6(text) {
  let [head, tail = null] = text.split("%")[0].split("::");
  const side = (part) => (part ? part.split(":") : []);
  const words = (list) => list.flatMap((item) => {
    if (!item.includes(".")) return [parseInt(item, 16)];
    const [a, b, c, d] = item.split(".").map(Number);
    return [a * 256 + b, c * 256 + d];
  });
  const front = words(side(head));
  const back = tail === null ? [] : words(side(tail));
  return tail === null ? front : [...front, ...Array(8 - front.length - back.length).fill(0), ...back];
}

// The four bytes of an IPv4 address held inside an IPv6 one (::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d), or null.
// "::" and "::1" count as ::a.b.c.d, so both come out as 0.x addresses.
function embedded4(words) {
  const zeros = (from, to) => words.slice(from, to).every((word) => word === 0);
  // Mapped ::ffff:a.b.c.d, compatible ::a.b.c.d, NAT64 64:ff9b::/96, local-use NAT64 64:ff9b:1::/48 (last 32 bits), and translated ::ffff:0:a.b.c.d.
  const inside = (zeros(0, 5) && words[5] === 0xffff) || zeros(0, 6) || (words[0] === 0x64 && words[1] === 0xff9b && zeros(2, 6))
    || (words[0] === 0x64 && words[1] === 0xff9b && words[2] === 1) || (zeros(0, 4) && words[4] === 0xffff && words[5] === 0);
  return inside ? [words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255] : null;
}

// 0/8, 10/8, 127/8, 169.254/16, 172.16/12, 192.168/16, 100.64/10, 192.0.0/24, 198.18/15, and 224/3 (multicast, reserved, broadcast).
const ranges4 = ([a, b, c]) => a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b < 128);

// True for an address a page must not reach: unspecified, loopback, private (RFC 1918, ULA, CGNAT),
// link-local, and any IPv4 address inside an IPv6 one that is one of those.
export function isInternal(address) {
  const kind = isIP(address);
  if (kind === 4) return ranges4(address.split(".").map(Number));
  if (kind !== 6) return true; // not an address at all: refuse
  const words = groups6(address);
  const four = embedded4(words);
  if (four) return ranges4(four);
  if (words[0] === 0x2002) return ranges4([words[1] >> 8, words[1] & 255, words[2] >> 8, words[2] & 255]); // 6to4
  // ULA fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8.
  return (words[0] & 0xfe00) === 0xfc00 || (words[0] & 0xffc0) === 0xfe80 || (words[0] & 0xffc0) === 0xfec0 || words[0] >> 8 === 0xff;
}

// Loopback only: what the user may type as the target without a flag.
export function isLoopback(address) {
  const kind = isIP(address);
  if (kind === 4) return address.startsWith("127.");
  if (kind !== 6) return false;
  const words = groups6(address);
  if (words.slice(0, 7).every((word) => word === 0)) return words[7] === 1;
  return embedded4(words)?.[0] === 127;
}

// null for a folder, and for a host the user typed as loopback (localhost, *.localhost, 127.x, ::1):
// that is the user's own machine, so there is nothing to pin. Otherwise { host, address }: resolved
// once, every answer checked, the first answer returned. Throws a plain sentence when the host is
// refused or does not resolve.
export async function pinTarget(target, { lookup = systemLookup, allowPrivate = false } = {}) {
  if (!/^https?:\/\//i.test(target)) return null;
  const host = new URL(target).hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || isLoopback(host)) return null;
  const literal = isIP(host) !== 0;
  let answers;
  try {
    answers = literal ? [{ address: host }] : await lookup(host);
  } catch { answers = []; }
  if (!answers.length) throw new Error(`Cannot resolve ${host}. Nothing was checked.`);
  const internal = answers.find((answer) => isInternal(answer.address));
  if (internal && !allowPrivate) {
    throw new Error(`${literal ? `${host} is` : `${host} resolves to ${internal.address},`} an internal address (loopback, private, link-local, multicast or reserved). Nothing was checked. Use --allow-private to check a site on your own network.`);
  }
  return { host, address: answers[0].address };
}

// The http.request "lookup" option for a pin: every name goes to the pinned address.
export const pinnedLookup = (pin) => (name, options, callback) => {
  const done = typeof options === "function" ? options : callback;
  const family = isIP(pin.address);
  if (options?.all) done(null, [{ address: pin.address, family }]);
  else done(null, pin.address, family);
};

// The Chromium flag for a pin, or none.
export const resolverArgs = (pin) => (pin ? [`--host-resolver-rules=MAP ${pin.host} ${isIP(pin.address) === 6 ? `[${pin.address}]` : pin.address}`] : []);
