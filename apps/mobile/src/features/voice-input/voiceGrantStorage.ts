import { VoiceTranscriptionDestination } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { File, Paths } from "../../platform/file-system";
import * as SecureStore from "../../platform/secure-store";
import { whenProtectedDataAvailable } from "../../lib/protectedData";

const key = "t3code.voice.audio-grant.v1";
const deviceOnly = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY } as const;
// Both stores must name the same grant; clearing either one revokes it on the next launch.
const markerFile = () => new File(Paths.document, "voice-audio-grant-id");
const Grant = Schema.Struct({
  id: Schema.NonEmptyString,
  destination: VoiceTranscriptionDestination,
});
export type VoiceGrant = typeof Grant.Type;
const decodeGrant = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.NullOr(Grant)));

export async function readVoiceGrant() {
  await whenProtectedDataAvailable();
  try {
    const raw = await SecureStore.getItemAsync(key, deviceOnly);
    const grant = raw ? decodeGrant(raw) : null;
    return grant && (await markerFile().text()) === grant.id ? grant : null;
  } catch {
    return null;
  }
}

async function store(grant: VoiceGrant | null) {
  try {
    await markerFile().write(grant?.id ?? "");
  } catch (cause) {
    await SecureStore.setItemAsync(key, "null", deviceOnly);
    if (grant) throw cause;
    return;
  }
  try {
    await SecureStore.setItemAsync(key, JSON.stringify(grant), deviceOnly);
  } catch (cause) {
    if (grant) throw cause;
  }
}

// Two choices that mix their writes could leave the stores naming different grants.
let writing: Promise<void> = Promise.resolve();
export function writeVoiceGrant(grant: VoiceGrant | null): Promise<void> {
  const written = writing.then(() => store(grant));
  writing = written.catch(() => {});
  return written;
}
