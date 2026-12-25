import { getMessages, msg } from "gt-react";

import * as Dialog from "../components/ui/Dialog";
import { target } from "../platform/host-platform";
import { databaseFailure } from "./mobile-database";

/** Says once that the device's storage is not there: without it the app forgets what it caches. */
export function installDatabaseNotice(): () => void {
  let active = true;
  // Engine gap (#1170): there is no Sqlite in the browser, so there it never answers.
  if (target !== "web")
    void databaseFailure.then(async () => {
      const m = await getMessages();
      if (!active) return;
      Dialog.alert(
        m(msg("Storage is not available")),
        m(
          msg(
            "This device's storage did not answer. Settings and saved threads are missing until you restart the app.",
          ),
        ),
      );
    });
  return () => {
    active = false;
  };
}
