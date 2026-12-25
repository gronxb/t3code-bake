import { ConnectionBlockedError } from "@t3tools/client-runtime/connection";
import { detailFromError, translatableDetail } from "@t3tools/client-runtime/errors";
import * as Effect from "effect/Effect";
import { getMessages, msg } from "gt-react";

import * as Dialog from "../components/ui/Dialog";
import { clearTextServer } from "../lib/clearTextGuard";
import { clearTextServers } from "./clearTextServers";

const blocked = (detail: Pick<ConnectionBlockedError, "detail" | "i18nMessage">) =>
  new ConnectionBlockedError({ reason: "configuration", ...detail, hop: "device" });

async function askToSendClearText(server: string): Promise<boolean> {
  const m = await getMessages();
  return new Promise((resolve) => {
    void Dialog.confirm({
      title: m(msg("Connection not encrypted")),
      message: m(
        msg`The connection to ${{ server }} is not encrypted. Others in the same network can read what you send and receive, and can use your access to this server.`,
      ),
      confirmText: m(msg("Connect anyway")),
      destructive: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

/**
 * Runs before anything goes to `httpBaseUrl`: refuses a clear-text address outside the user's own
 * network, and asks once for each other server.
 */
export const confirmClearText = Effect.fn("mobile.connection.confirmClearText")(function* (
  httpBaseUrl: string,
) {
  const server = yield* Effect.try({
    try: () => clearTextServer(httpBaseUrl),
    catch: (error) => blocked(detailFromError(error as Error)),
  });
  if (server === null) return;
  yield* Effect.tryPromise({
    try: async () => {
      await clearTextServers.ready();
      if (clearTextServers.has(server)) return true;
      if (!(await askToSendClearText(server))) return false;
      await clearTextServers.confirm(server);
      return true;
    },
    catch: () => blocked(translatableDetail(msg("Your choice could not be saved. Try again."))),
  }).pipe(
    Effect.flatMap((confirmed) =>
      confirmed
        ? Effect.void
        : Effect.fail(
            blocked(
              translatableDetail(
                msg("Not connected, because you did not allow the connection without encryption."),
              ),
            ),
          ),
    ),
  );
});
