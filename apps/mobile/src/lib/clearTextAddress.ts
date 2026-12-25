export type ClearTextRefusal =
  /** Not an address that can be read. */
  | "invalid"
  /** Neither `http:` nor `ws:` (nor their TLS forms). */
  | "scheme"
  /** An IP address outside the private ranges. */
  | "public-ip"
  /** A name that is not `localhost` or `*.local`; it may lead anywhere. */
  | "public-name";

export type ClearTextCheck =
  | {
      readonly accepted: true;
      /** The address as it was read. Connect to this one: another parser may read the input differently. */
      readonly url: string;
    }
  | { readonly accepted: false; readonly reason: ClearTextRefusal };

/**
 * Whether the app may connect to `address`. `https:` and `wss:` always pass. `http:` and `ws:` pass
 * only inside the device or its own network: a public address must not get a token in clear text.
 *
 * This is narrower than `isPrivateNetworkHost`, which also takes `*.ts.net`, `*.localhost`, names
 * without a dot and 0.0.0.0/8: a DNS server decides where such a name leads.
 *
 * The URL parser does the reading: it turns decimal, hex and octal IPv4 into dotted form, drops the
 * user info, lowers the case and shortens IPv6. A check on the text itself would miss those.
 */
export function checkClearTextAddress(address: string): ClearTextCheck {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { accepted: false, reason: "invalid" };
  }
  const { protocol, hostname } = url;
  const accepted = { accepted: true, url: url.href } as const;
  if (protocol === "https:" || protocol === "wss:") return accepted;
  if (protocol !== "http:" && protocol !== "ws:") return { accepted: false, reason: "scheme" };

  if (hostname.startsWith("["))
    return isLocalIpv6(hostname.slice(1, -1)) ? accepted : { accepted: false, reason: "public-ip" };
  // The parser refuses a host that ends in a number and is no IPv4 address, so four numbers are one.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname))
    return isLocalIpv4(hostname.split(".").map(Number))
      ? accepted
      : { accepted: false, reason: "public-ip" };
  return /^(?:localhost|(?:[^.]+\.)+local)\.?$/.test(hostname)
    ? accepted
    : { accepted: false, reason: "public-name" };
}

function isLocalIpv4([a = -1, b = -1]: readonly number[]): boolean {
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** `host` is in the short form that the URL parser writes. */
function isLocalIpv6(host: string): boolean {
  if (host === "::1") return true;
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(host);
  if (mapped) {
    const high = Number.parseInt(mapped[1]!, 16);
    return isLocalIpv4([high >> 8, high & 0xff]);
  }
  const first = Number.parseInt(host, 16); // NaN for "::…", which starts with zeros.
  return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00;
}
