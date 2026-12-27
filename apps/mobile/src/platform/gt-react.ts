// What differs from `gt-react`'s server file on native targets: the provider loads the
// translations itself, and the language is kept in memory. The app stores the choice.
// `scripts/bake-plugins.ts` puts this file in the place of `gt-react` there.
import { SelfLoadingGTProvider } from "@generaltranslation/react-core/components";
import { internalInitializeGTSRA, setConditionStore } from "@generaltranslation/react-core/pure";
import { ConditionStore, getI18nConfig } from "gt-i18n/internal";

export * from "gt-react";
export { getLocale, onLocaleChange, setLocale } from "gt-i18n";
export { SelfLoadingGTProvider as GTProvider };

type Config = Parameters<typeof internalInitializeGTSRA>[0];

export function initializeGT(config: Config): void {
  internalInitializeGTSRA({ ...config, cacheExpiryTime: null });
  setConditionStore(
    new ConditionStore({ locale: getI18nConfig().resolveSupportedLocale(undefined) }),
  );
}
