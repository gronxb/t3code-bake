import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// The parser that the app has on Android and iOS. Not an export of the package, so by its path.
// @ts-expect-error -- it has no types
import { BakeURL } from "../../node_modules/@bake-native/core/src/web-url.js";
import { checkClearTextAddress } from "./clearTextAddress";

const accepted = [
  // Loopback
  ["http://localhost:3773", "http://localhost:3773/"],
  ["http://LOCALHOST", "http://localhost/"],
  ["http://localhost.", "http://localhost./"],
  ["ws://127.0.0.1:3773/ws", "ws://127.0.0.1:3773/ws"],
  ["http://127.255.255.254", "http://127.255.255.254/"],
  ["http://[::1]:3773", "http://[::1]:3773/"],
  ["http://[0:0:0:0:0:0:0:1]", "http://[::1]/"],
  // The first and the last address of each range
  ["http://10.0.0.0", "http://10.0.0.0/"],
  ["http://10.255.255.255", "http://10.255.255.255/"],
  ["http://172.16.0.0", "http://172.16.0.0/"],
  ["http://172.31.255.255", "http://172.31.255.255/"],
  ["http://192.168.0.0", "http://192.168.0.0/"],
  ["http://192.168.255.255", "http://192.168.255.255/"],
  ["http://169.254.0.0", "http://169.254.0.0/"],
  ["http://169.254.255.255", "http://169.254.255.255/"],
  ["http://100.64.0.0", "http://100.64.0.0/"],
  ["http://100.127.255.255", "http://100.127.255.255/"],
  ["http://[fe80::1]", "http://[fe80::1]/"],
  ["http://[febf:ffff::1]", "http://[febf:ffff::1]/"],
  ["http://[fc00::]", "http://[fc00::]/"],
  ["http://[FDFF:ffff::1]:80", "http://[fdff:ffff::1]/"],
  // Other ways to write the same addresses
  ["http://10.0.0.1.", "http://10.0.0.1/"],
  ["http://167772161", "http://10.0.0.1/"],
  ["http://0x0a000001", "http://10.0.0.1/"],
  ["http://0xC0.0xA8.1.1", "http://192.168.1.1/"],
  ["http://012.0.0.1", "http://10.0.0.1/"],
  ["http://10.1", "http://10.0.0.1/"],
  ["http://%31%30.0.0.1", "http://10.0.0.1/"],
  ["http://[::ffff:10.0.0.1]", "http://[::ffff:a00:1]/"],
  ["http://[::ffff:127.0.0.1]", "http://[::ffff:7f00:1]/"],
  ["http://[::ffff:c0a8:101]", "http://[::ffff:c0a8:101]/"],
  ["  HTTP://10.0.0.1:3773  ", "http://10.0.0.1:3773/"],
  // The user info is not the host
  ["http://example.com@10.0.0.1", "http://example.com@10.0.0.1/"],
  // Bonjour names
  ["http://printer.local:631", "http://printer.local:631/"],
  ["ws://My-Mac.LOCAL.", "ws://my-mac.local./"],
  ["http://a.b.local", "http://a.b.local/"],
  // TLS passes for every host
  ["https://example.com", "https://example.com/"],
  ["wss://8.8.8.8/ws", "wss://8.8.8.8/ws"],
] as const;

const refused = {
  "public-ip": [
    // One address before and after each range
    "http://9.255.255.255",
    "http://11.0.0.0",
    "http://126.255.255.255",
    "http://128.0.0.0",
    "http://172.15.255.255",
    "http://172.32.0.0",
    "http://192.167.255.255",
    "http://192.169.0.0",
    "http://169.253.255.255",
    "http://169.255.0.0",
    "http://100.63.255.255",
    "http://100.128.0.0",
    "http://[fe7f::1]",
    "http://[fec0::1]",
    "http://[fbff::1]",
    "http://[fe00::1]",
    "http://[::2]",
    // Every network interface, not an address to connect to
    "http://0.0.0.0",
    "http://[::]",
    "http://134744072", // 8.8.8.8
    "http://0x08080808",
    "ws://8.8.8.8:3773",
    "http://10.0.0.1@8.8.8.8",
    "http://[2001:db8::1]",
    "http://[fc::1]", // 00fc::1
    // IPv4 inside IPv6: judged by the IPv4 address, and only in the mapped form
    "http://[::ffff:8.8.8.8]",
    "http://[::ffff:0:10.0.0.1]",
    "http://[::10.0.0.1]",
    "http://[64:ff9b::10.0.0.1]",
    "http://[2002:a00:1::]",
  ],
  "public-name": [
    "http://10.0.0.1.example.com",
    "http://127.0.0.1.nip.io",
    "http://192.168.1.1example.com",
    "http://10.example.com",
    "http://fe80.example.com",
    "http://localhost.example.com",
    "http://localhost.@example.com",
    "http://notlocalhost",
    "http://example.com",
    "http://10.0.0.1@example.com",
    "http://10.0.0.1:80@example.com",
    "http://user:localhost@example.com/",
    "http://example.com\\@10.0.0.1",
    "http://example.com#@10.0.0.1",
    "http://example.com?.local",
    "http://example.com/.local",
    "http://a.local.example.com",
    "http://examplelocal",
    "http://example.notlocal",
    "http://local",
    "http://.local",
    "http://a..local",
    "http://a.local..",
    "http://localhost..",
    "http://a.localhost",
    "http://my-mac",
    "http://my-mac.tailnet.ts.net",
  ],
  scheme: ["ftp://10.0.0.1", "file:///10.0.0.1", "javascript:alert(1)", "localhost:3773"],
  invalid: [
    "",
    "10.0.0.1",
    "10.0.0.1:3773",
    "//10.0.0.1",
    "http://",
    "http://10.0.0.1:99999",
    "http://10.0.0.256",
    "http://10.0.0.0.1",
    "http://[::1",
    "http://[fe80::1%25en0]",
    "http://a b.local",
  ],
} as const;

describe.each([
  ["Node's URL", globalThis.URL],
  ["BakeNative's URL", BakeURL as typeof URL],
])("checkClearTextAddress with %s", (_, parser) => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(accepted)("accepts %s", (address, url) => {
    vi.stubGlobal("URL", parser);
    expect(checkClearTextAddress(address)).toEqual({ accepted: true, url });
  });

  it.each(
    Object.entries(refused).flatMap(([reason, list]) => list.map((address) => [address, reason])),
  )("refuses %s: %s", (address, reason) => {
    vi.stubGlobal("URL", parser);
    expect(checkClearTextAddress(address!)).toEqual({ accepted: false, reason });
  });
});
