import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import { translatableDetail } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react";

import { checkClearTextAddress } from "../lib/clearTextAddress";

/**
 * iOS asks once whether the app may reach the local network, and fails the request that made it ask,
 * with the words of a phone without internet. Nothing tells an app that the question is open. So a
 * first failure to a server in the own network names it.
 */
export function namesLocalNetworkQuestion<E>(
  error: E,
  httpBaseUrl: string,
  target: string,
): E | ConnectionTransientError {
  if (target !== "ios" || !(error instanceof ConnectionTransientError)) return error;
  if (error.reason !== "network" || !httpBaseUrl.startsWith("http:")) return error;
  if (!checkClearTextAddress(httpBaseUrl).accepted) return error;
  return new ConnectionTransientError({
    ...error,
    ...translatableDetail(
      msg(
        "The server did not answer. If your device asks whether this app may find devices on your local network, allow it and try again.",
      ),
    ),
  });
}
