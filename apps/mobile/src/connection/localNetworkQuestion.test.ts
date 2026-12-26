import {
  ConnectionBlockedError,
  ConnectionTransientError,
} from "@t3tools/client-runtime/connection";
import { describe, expect, it } from "vite-plus/test";

import { namesLocalNetworkQuestion } from "./localNetworkQuestion";

const LOCAL = "http://192.168.1.20:3773/";
const offline = new ConnectionTransientError({
  reason: "network",
  detail: "The Internet connection appears to be offline.",
  hop: "server",
  via: "direct",
});

describe("a first request that iOS fails while it asks for the local network", () => {
  it("names the question instead of the internet", () => {
    const named = namesLocalNetworkQuestion(offline, LOCAL, "ios");
    expect(named.message).toMatch(/local network, allow it and try again/);
    expect(named).toMatchObject({ reason: "network", hop: "server", via: "direct" });
  });

  it.each([
    ["another system", offline, LOCAL, "android"],
    ["a server over TLS", offline, "https://example.com/", "ios"],
    [
      "a server that was too slow",
      new ConnectionTransientError({ reason: "timeout", detail: "Too slow." }),
      LOCAL,
      "ios",
    ],
    [
      "a wrong code",
      new ConnectionBlockedError({ reason: "authentication", detail: "Wrong code." }),
      LOCAL,
      "ios",
    ],
  ])("leaves the words for %s", (_case, error, url, target) => {
    expect(namesLocalNetworkQuestion(error, url, target)).toBe(error);
  });
});
