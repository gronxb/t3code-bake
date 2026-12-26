import {
  ConnectionOnboarding,
  connectionRouteId,
  connectionRoutes,
  EnvironmentRegistry,
} from "@t3tools/client-runtime/connection";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { target } from "../platform/host-platform";
import { confirmClearText } from "./clearTextNotice";
import { namesLocalNetworkQuestion } from "./localNetworkQuestion";
import { connectionAtomRuntime } from "./runtime";

/** The server a pairing link leads to, which for a hosted link is not the link's own. */
const pairingServer = (pairingUrl: string) =>
  Effect.option(Effect.try(() => resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl));

const confirmPairingUrl = (pairingUrl: string) =>
  pairingServer(pairingUrl).pipe(
    // A link that cannot be read is not sent either: pairing refuses it with its own words.
    Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: confirmClearText })),
  );

const confirmRoute = Effect.fnUntraced(function* (input: ConnectionOnboarding.DirectPairingInput) {
  const { entries } = yield* EnvironmentRegistry.EnvironmentRegistry;
  const saved = (yield* SubscriptionRef.get(entries)).get(input.environmentId);
  const profile = (saved === undefined ? [] : connectionRoutes(saved)).find(
    (route) => connectionRouteId(route.target) === input.routeId,
  )?.profile;
  if (profile === undefined || Option.isNone(profile)) return;
  if (profile.value._tag === "BearerConnectionProfile") {
    yield* confirmClearText(profile.value.httpBaseUrl);
  }
});

const onboardingScheduler = createAtomCommandScheduler();

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:connect-pairing-url",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "singleFlight",
    // The same link used for another machine needs its own expected-machine check.
    key: (input: { readonly pairingUrl: string; readonly expectedEnvironmentId?: EnvironmentId }) =>
      JSON.stringify([input.pairingUrl, input.expectedEnvironmentId ?? null]),
  },
  execute: (input: {
    readonly pairingUrl: string;
    readonly expectedEnvironmentId?: EnvironmentId;
  }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing(input)),
      Effect.catch((error) =>
        Effect.flatMap(pairingServer(input.pairingUrl), (server) =>
          Effect.fail(
            namesLocalNetworkQuestion(
              error,
              Option.getOrElse(server, () => ""),
              target,
            ),
          ),
        ),
      ),
      (pair) => Effect.andThen(confirmPairingUrl(input.pairingUrl), pair),
    ),
});

export const updateBearerConnection = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:update-bearer",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "serial",
    key: (input: { readonly environmentId: EnvironmentId }) => input.environmentId,
  },
  execute: (input: { readonly environmentId: EnvironmentId; readonly httpBaseUrl: string }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.updateBearer(input)),
      (update) => Effect.andThen(confirmClearText(input.httpBaseUrl), update),
    ),
});

export const reachesEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:reaches-environment",
  execute: (input: { readonly host: string; readonly environmentId: EnvironmentId }) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.reaches(input)),
    ),
});

export const pairRouteDirectly = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:connection:pair-route-directly",
  scheduler: onboardingScheduler,
  concurrency: {
    mode: "singleFlight",
    key: (input: ConnectionOnboarding.DirectPairingInput) => input.routeId,
  },
  execute: (input: ConnectionOnboarding.DirectPairingInput) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.pairDirectly(input)),
      (pair) => Effect.andThen(confirmRoute(input), pair),
    ),
});
