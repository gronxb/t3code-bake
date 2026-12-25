import { type MarkedText, markedTextEnglish } from "@t3tools/client-runtime/errors";
import type * as Socket from "effect/socket/Socket";
import { msg } from "gt-react";

import { checkClearTextAddress, type ClearTextRefusal } from "./clearTextAddress";

const REFUSALS = {
  invalid: msg("This address is not valid."),
  scheme: msg("This address is not valid."),
  "public-ip": msg(
    "This connection is not encrypted, and the address is not in your own network. Use an address that starts with https://.",
  ),
  "public-name": msg(
    "This connection is not encrypted, and the address is not in your own network. Use an address that starts with https://.",
  ),
  unconfirmed: msg("This connection is not encrypted. Pair with this address again to allow it."),
  redirect: msg("The server sent the app to another address. Use the final address instead."),
} satisfies Record<ClearTextRefusal | "unconfirmed" | "redirect", unknown>;

/** Never names the address: the text reaches logs and screens. */
export class ClearTextRefusedError extends Error {
  readonly i18nMessage: MarkedText;
  constructor(readonly reason: keyof typeof REFUSALS) {
    const text = [REFUSALS[reason]];
    super(markedTextEnglish(text));
    this.name = "ClearTextRefusedError";
    this.i18nMessage = text;
  }
}

/** The servers whose notice the user confirmed, as `host:port`. */
export interface ConfirmedServers {
  readonly has: (server: string) => boolean;
  /** Settles when the saved servers are read. */
  readonly ready: () => Promise<unknown>;
}

/** The server of an `http:` or `ws:` address, null for any other address. Throws on a refused one. */
export function clearTextServer(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    // Another parser may still read it, so clear text that this one cannot read is refused.
    if (/^\s*(?:http|ws):/i.test(address)) throw new ClearTextRefusedError("invalid");
    // A relative address, which only the web has: it stays on the page's own server.
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "ws:") return null;
  const check = checkClearTextAddress(address);
  if (!check.accepted) throw new ClearTextRefusedError(check.reason);
  return url.host;
}

function carriesSecret(method: string, headers: Headers): boolean {
  // The pairing code is in the body of a POST; a ticket in a query comes from such a request.
  return !/^(?:GET|HEAD)$/i.test(method) || headers.has("authorization") || headers.has("dpop");
}

/**
 * `fetch` that sends clear text only to an accepted address, and a token or pairing code in clear
 * text only to a server the user confirmed. A redirect is refused when the request is in clear
 * text or carries a secret, and when it ends in clear text.
 */
export function guardFetch(
  fetch: typeof globalThis.fetch,
  confirmed: ConfirmedServers,
): typeof globalThis.fetch {
  return async (input, init) => {
    const request = typeof input === "string" || input instanceof URL ? null : input;
    const server = clearTextServer(request === null ? String(input) : request.url);
    const secret = carriesSecret(
      init?.method ?? request?.method ?? "GET",
      new Headers(init?.headers ?? request?.headers),
    );
    if (server !== null && secret) {
      await confirmed.ready();
      if (!confirmed.has(server)) throw new ClearTextRefusedError("unconfirmed");
    }
    const stays = server !== null || secret;
    const response = await fetch(
      // An address with user info or odd spelling goes out as it was checked.
      server !== null && request === null ? new URL(String(input)).href : input,
      stays ? { ...init, redirect: "error" } : init,
    );
    // BakeNative 0.13.0 follows a redirect even so, and only says that it did.
    if (response.redirected && (stays || /^http:/i.test(response.url))) {
      void response.body?.cancel().catch(() => undefined);
      throw new ClearTextRefusedError("redirect");
    }
    return response;
  };
}

/** `WebSocket` that opens clear text only to an accepted address. A socket follows no redirect. */
export function guardWebSocket(Socket: typeof globalThis.WebSocket): typeof globalThis.WebSocket {
  return new Proxy(Socket, {
    construct(target, args: [url: string | URL, protocols?: string | string[]], newTarget) {
      clearTextServer(String(args[0]));
      return Reflect.construct(target, args, newTarget) as WebSocket;
    },
  });
}

/** A socket that fails as one whose server does not answer, so that the caller's own retry applies. */
class RefusedSocket extends EventTarget implements Socket.WebSocketLike {
  readonly readyState = 3;
  constructor() {
    super();
    setTimeout(() => this.dispatchEvent(new Event("error")));
  }
  send(): void {}
  close(): void {}
}

/** Opens a clear-text socket, whose address holds a ticket, only to a server the user confirmed. */
export function guardSocketConstructor(
  open: Socket.WebSocketConstructor["Service"],
  confirmed: ConfirmedServers,
): Socket.WebSocketConstructor["Service"] {
  return (url, options) => {
    try {
      const server = clearTextServer(url);
      if (server !== null && !confirmed.has(server)) return new RefusedSocket();
    } catch {
      return new RefusedSocket();
    }
    return open(url, options);
  };
}
