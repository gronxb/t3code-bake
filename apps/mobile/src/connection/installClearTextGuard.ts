import { guardFetch, guardWebSocket } from "../lib/clearTextGuard";
import { clearTextServers } from "./clearTextServers";

// Features also call these two directly, so the check sits on the globals.
globalThis.fetch = guardFetch(globalThis.fetch, clearTextServers);
if (typeof WebSocket === "function") globalThis.WebSocket = guardWebSocket(WebSocket);
