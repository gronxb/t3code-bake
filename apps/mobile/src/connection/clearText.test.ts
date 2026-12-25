import { type AddressInfo, createServer as createSocketServer } from "node:net";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  ConnectionOnboarding,
  EnvironmentRegistry,
} from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { executeEnvironmentHttpRequest, layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as NodeUtil from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ClearTextRefusedError,
  guardFetch,
  guardSocketConstructor,
  guardWebSocket,
} from "../lib/clearTextGuard";
import { createClearTextServers } from "./clearTextServers";

const TOKEN = "made-up-token";
const CODE = "MADEUPCODE";
const environmentId = EnvironmentId.make("environment-1");

const app = vi.hoisted(() => ({
  servers: null as unknown,
  runtime: null as unknown,
  answer: true,
  notices: [] as string[],
}));
vi.mock("./clearTextServers", async (original) => ({
  ...(await original<typeof import("./clearTextServers")>()),
  get clearTextServers() {
    return app.servers;
  },
}));
vi.mock("./runtime", () => ({
  get connectionAtomRuntime() {
    return app.runtime;
  },
}));
vi.mock("../components/ui/Dialog", () => ({
  confirm: (options: { message: string; onConfirm: () => void; onCancel: () => void }) => {
    app.notices.push(options.message);
    if (app.answer) options.onConfirm();
    else options.onCancel();
  },
}));

/** The app started with `saved` on the phone. A new one is a new start of the app. */
function start(saved: string[]) {
  const servers = createClearTextServers();
  servers.connect({
    load: async () => saved,
    save: async (server) => {
      saved.push(server);
    },
  });
  app.servers = servers;
  return { servers, fetch: guardFetch(globalThis.fetch, servers) };
}

const open: Server[] = [];
async function madeUpServer(
  answer: (request: IncomingMessage, response: ServerResponse) => void = (_, response) =>
    response.end("{}"),
) {
  const requests: { method: string; authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    requests.push({
      method: request.method ?? "",
      authorization: request.headers.authorization,
    });
    answer(request, response);
  });
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { host, base: `http://${host}`, requests };
}

const pair = (fetch: typeof globalThis.fetch, base: string) =>
  fetch(`${base}/oauth/token`, { method: "POST", body: CODE });

beforeEach(() => {
  app.answer = true;
  app.notices = [];
});
afterEach(() => {
  for (const server of open.splice(0)) server.close();
});

describe("fetch", () => {
  it("reaches a server in the own network, and sends a secret only after the notice", async () => {
    const server = await madeUpServer();
    const { fetch, servers } = start([]);

    expect((await fetch(`${server.base}/descriptor`)).status).toBe(200);
    await expect(pair(fetch, server.base)).rejects.toMatchObject({ reason: "unconfirmed" });
    await expect(
      fetch(server.base, { headers: { Authorization: `Bearer ${TOKEN}` } }),
    ).rejects.toMatchObject({ reason: "unconfirmed" });
    await expect(
      fetch(new Request(server.base, { headers: { DPoP: TOKEN } })),
    ).rejects.toMatchObject({ reason: "unconfirmed" });
    expect(server.requests).toEqual([{ method: "GET", authorization: undefined }]);

    await servers.confirm(server.host);
    await fetch(server.base, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(server.requests.at(-1)).toEqual({ method: "GET", authorization: `Bearer ${TOKEN}` });
  });

  it.each([
    ["http://8.8.8.8/", "public-ip"],
    ["http://134744072/", "public-ip"],
    ["http://example.com/", "public-name"],
    ["http://127.0.0.1.example.com/", "public-name"],
    ["http://[::1/", "invalid"],
  ])("sends nothing to %s", async (address, reason) => {
    const native = vi.fn(async (_input: string | URL | Request) => new Response());
    const guarded = guardFetch(native, start(["8.8.8.8", "example.com"]).servers);
    await expect(guarded(address)).rejects.toMatchObject({ reason });
    expect((await guarded(new URL("https://a.example"))).ok).toBe(true);
    expect(native.mock.calls.map(([input]) => String(input))).toEqual(["https://a.example/"]);
  });

  it("follows no redirect from a private address, to a public or to another private one", async () => {
    const other = await madeUpServer();
    for (const target of ["http://8.8.8.8/", "https://example.com/", other.base]) {
      const server = await madeUpServer((_, response) =>
        response.writeHead(307, { location: target }).end(),
      );
      const { fetch } = start([server.host, other.host]);
      await expect(pair(fetch, server.base)).rejects.toThrow();
      expect(server.requests).toHaveLength(1);
    }
    expect(other.requests).toHaveLength(0);
  });

  it("refuses a redirected answer also where the platform follows redirects itself", async () => {
    const other = await madeUpServer();
    const server = await madeUpServer((_, response) =>
      response.writeHead(302, { location: other.base }).end(),
    );
    const follows: typeof fetch = (input, init) =>
      globalThis.fetch(input, { ...init, redirect: "follow" });
    await expect(guardFetch(follows, start([]).servers)(server.base)).rejects.toMatchObject({
      reason: "redirect",
    });
  });

  it("lets an encrypted request with a secret follow no redirect", async () => {
    const asked: (string | undefined)[] = [];
    let redirected = false;
    const native = async (_input: string | URL | Request, init?: RequestInit) => {
      asked.push(init?.redirect);
      return Object.defineProperty(new Response(), "redirected", { value: redirected });
    };
    const guarded = guardFetch(native, start([]).servers);
    const secrets: RequestInit[] = [
      { method: "POST", body: CODE },
      { headers: { Authorization: `Bearer ${TOKEN}` } },
      { headers: { DPoP: TOKEN } },
    ];
    for (const init of secrets) await guarded("https://a.example/", init);
    expect(asked).toEqual(["error", "error", "error"]);

    redirected = true;
    for (const init of secrets) {
      await expect(guarded("https://a.example/", init)).rejects.toMatchObject({
        reason: "redirect",
      });
    }
    // A file or picture without a secret may still move.
    expect((await guarded("https://a.example/")).ok).toBe(true);
    expect(asked.at(-1)).toBeUndefined();
  });

  it("refuses the answer of an encrypted request that was led to clear text", async () => {
    const native = vi.fn(async () =>
      Object.defineProperties(new Response(TOKEN), {
        url: { value: "http://192.168.1.5/" },
        redirected: { value: true },
      }),
    );
    await expect(guardFetch(native, start([]).servers)("https://a.example")).rejects.toMatchObject({
      reason: "redirect",
    });
  });
});

it("guards the app's own fetch and WebSocket", async () => {
  const native = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", native);
  vi.stubGlobal("WebSocket", class {});
  try {
    start([]);
    await import("./installClearTextGuard");
    await expect(fetch("http://example.com/")).rejects.toMatchObject({ reason: "public-name" });
    expect(() => new WebSocket("ws://example.com/")).toThrow("not in your own network");
    expect(native).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("WebSocket", () => {
  class FakeSocket extends EventTarget {
    static readonly OPEN = 1;
    constructor(readonly url: string) {
      super();
    }
  }
  const Guarded = guardWebSocket(FakeSocket as unknown as typeof WebSocket);

  it("opens ws: in the own network and wss: anywhere", () => {
    expect(new Guarded("ws://192.168.1.5:3000/").url).toBe("ws://192.168.1.5:3000/");
    expect(new Guarded("wss://example.com/").url).toBe("wss://example.com/");
    expect(Guarded.OPEN).toBe(1);
    expect(() => new Guarded("ws://example.com/")).toThrow(ClearTextRefusedError);
    expect(() => new Guarded("ws://8.8.8.8/")).toThrow(ClearTextRefusedError);
  });

  it("opens the server's own socket, whose address has a ticket, only after the notice", async () => {
    const { servers } = start([]);
    const native = vi.fn((url: string) => new FakeSocket(url));
    const connect = guardSocketConstructor(native as never, servers);
    for (const address of ["ws://127.0.0.1:1/?wsTicket=t", "ws://example.com/?wsTicket=t"]) {
      const socket = connect(address);
      await new Promise<unknown>((resolve) => socket.addEventListener("error", resolve));
    }
    expect(native).not.toHaveBeenCalled();
    await servers.confirm("127.0.0.1:1");
    connect("ws://127.0.0.1:1/?wsTicket=t");
    expect(native).toHaveBeenCalledOnce();
  });
});

describe("notice", () => {
  const learnedRoute = (httpBaseUrl: string) => ({
    target: new BearerConnectionTarget({ environmentId, label: "Server", connectionId: "learned" }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: "learned",
        environmentId,
        label: "Server",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl,
      }),
    ),
    enabled: true,
  });

  /** The app's own commands, with a pairing that sends the code to the link's server. */
  async function connectWith(started: ReturnType<typeof start>, link: string, server: string) {
    app.runtime = Atom.runtime(
      Layer.mergeAll(
        Layer.effect(
          EnvironmentRegistry.EnvironmentRegistry,
          Effect.map(
            SubscriptionRef.make(new Map([[environmentId, learnedRoute(server)]])),
            (entries) => ({ entries }) as never,
          ),
        ),
        Layer.succeed(ConnectionOnboarding.ConnectionOnboarding, {
          registerPairing: () =>
            Effect.promise(() => pair(started.fetch, server)).pipe(Effect.as(environmentId)),
          updateBearer: () => Effect.promise(() => pair(started.fetch, server)),
          pairDirectly: () => Effect.promise(() => pair(started.fetch, server)),
        } as never),
      ),
    );
    vi.resetModules();
    const commands = await import("./onboarding");
    const registry = AtomRegistry.make();
    return {
      pair: () => runAtomCommand(registry, commands.connectPairingUrl, { pairingUrl: link }),
      pairFoundRoute: () =>
        runAtomCommand(registry, commands.pairRouteDirectly, { environmentId, routeId: "learned" }),
      update: () =>
        runAtomCommand(registry, commands.updateBearerConnection, {
          environmentId,
          httpBaseUrl: server,
        }),
    };
  }

  it("asks before the code goes out, once for each server, also after a new start", async () => {
    const [first, second] = [await madeUpServer(), await madeUpServer()];
    const saved: string[] = [];

    const link = `${first.base}/pair#token=${CODE}`;
    const commands = await connectWith(start(saved), link, first.base);
    expect(AsyncResult.isSuccess(await commands.pair())).toBe(true);
    expect(app.notices).toHaveLength(1);
    expect(app.notices[0]).toContain(first.host);
    expect(app.notices[0]).not.toContain(CODE);
    await commands.pair();
    await commands.update();
    expect(app.notices).toHaveLength(1);

    const again = await connectWith(start(saved), link, first.base);
    expect(AsyncResult.isSuccess(await again.pair())).toBe(true);
    expect(app.notices).toHaveLength(1);

    // A hosted link: the server is the one in its `host`, not the page's.
    const hosted = `https://app.example/pair?host=${encodeURIComponent(second.base)}#token=${CODE}`;
    const other = await connectWith(start(saved), hosted, second.base);
    expect(AsyncResult.isSuccess(await other.pair())).toBe(true);
    expect(app.notices).toHaveLength(2);
    expect(app.notices[1]).toContain(second.host);
    expect(saved).toEqual([first.host, second.host]);
  });

  it("asks before pairing with an address T3 Connect found", async () => {
    const server = await madeUpServer();
    const commands = await connectWith(start([]), "", server.base);
    expect(AsyncResult.isSuccess(await commands.pairFoundRoute())).toBe(true);
    expect(app.notices).toHaveLength(1);
    expect(app.notices[0]).toContain(server.host);
  });

  it("sends nothing when the user says no, and nothing to a public address", async () => {
    app.answer = false;
    const server = await madeUpServer();
    const saved: string[] = [];
    const refused = await connectWith(
      start(saved),
      `${server.base}/pair#token=${CODE}`,
      server.base,
    );
    const outside = await connectWith(
      start(saved),
      `http://example.com/pair#token=${CODE}`,
      server.base,
    );
    for (const result of [await refused.pair(), await refused.update(), await outside.pair()]) {
      if (!AsyncResult.isFailure(result)) throw new Error("connected");
      expect(Cause.squash(result.cause)).toMatchObject({
        _tag: "ConnectionBlockedError",
        reason: "configuration",
      });
      const text = NodeUtil.inspect(result.cause, { depth: 20 });
      for (const secret of [CODE, server.host, "example.com"]) expect(text).not.toContain(secret);
    }
    expect(app.notices).toHaveLength(2);
    expect(server.requests).toHaveLength(0);
    expect(saved).toEqual([]);
  });
});

describe("error texts and logs", () => {
  const failure = (fetch: typeof globalThis.fetch, base: string) => {
    const url = `${base}/oauth/token?wsTicket=${TOKEN}`;
    return HttpClient.execute(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeader("authorization", `Bearer ${TOKEN}`),
        HttpClientRequest.bodyText(CODE),
      ),
    ).pipe(
      Effect.flatMap((response) => response.json),
      (request) => executeEnvironmentHttpRequest(url, 5_000, request),
      Effect.flip,
      Effect.provide(layerRemoteHttpClient(fetch)),
      Effect.runPromise,
    );
  };

  it("name no token, address or pairing code", async () => {
    const closed = createSocketServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedHost = `127.0.0.1:${(closed.address() as AddressInfo).port}`;
    await new Promise((resolve) => closed.close(resolve));
    const broken = await madeUpServer((_, response) => response.end(`{"token":"${TOKEN}`));
    const redirect = await madeUpServer((_, response) =>
      response.writeHead(302, { location: "http://8.8.8.8/" }).end(),
    );
    const { fetch } = start([closedHost, broken.host, redirect.host]);
    const native = async (): Promise<Response> => {
      throw new Error("Failed to connect to my-mac.local/192.168.1.5:3000 (fd00::1%wlan0)");
    };

    const errors = [
      await failure(fetch, `http://${closedHost}`),
      await failure(fetch, broken.base),
      await failure(fetch, redirect.base),
      await failure(fetch, "http://example.com"),
      await failure(fetch, "http://192.168.1.5:3000"),
      await failure(
        guardFetch(native, start(["my-mac.local:3000"]).servers),
        "http://my-mac.local:3000",
      ),
    ];
    for (const error of errors) {
      const logged = [
        errorDisplayMessage(error),
        NodeUtil.inspect(error, { depth: 20, showHidden: true }),
        JSON.stringify(error),
        Cause.pretty(Cause.fail(error)),
      ].join("\n");
      expect(logged).not.toMatch(
        /made-up-token|MADEUPCODE|127\.0\.0\.1|8\.8\.8\.8|192\.168|example\.com|my-mac|fd00/,
      );
    }
    // Only the two addresses that this app would not send to are its own refusals.
    expect(errors.map((error) => "refused" in error && error.refused === true)).toEqual([
      false,
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(errorDisplayMessage(errors[3])).toContain("not in your own network");
    expect(errorDisplayMessage(errors[4])).toContain("Pair with this address again");
    expect(errorDisplayMessage(errors[5])).toContain("Failed to connect to …");
  });
});
