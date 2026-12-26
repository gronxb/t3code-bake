/** This app. "T3 Code" stays only where a text means the program on the computer. */
export const APP_NAME = "T3 Code by Bake Native";
/** The part of the name beside the wordmark. */
export const APP_MAKER = "by Bake Native";

export type MobileStageLabel = "Dev" | "Nightly";

export function resolveMobileStageLabel(appVariant: unknown): MobileStageLabel | null {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "development") return "Dev";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "preview") return "Nightly";
  return null;
}
