// What differs from `gt-react`'s server file on native targets: the provider loads the
// translations itself, and the language is kept in memory. The app stores the choice.
// `scripts/bake-plugins.ts` puts it in the place of gt-react's browser file, which writes to
// cookies and to `<html lang>`. Engine gap (#1170): native targets resolve `browser` files.
import { SelfLoadingGTProvider } from "@generaltranslation/react-core/components";
import { internalInitializeGTSRA, setConditionStore } from "@generaltranslation/react-core/pure";
import { ConditionStore } from "gt-i18n/internal";

export { getLocale, onLocaleChange, setLocale } from "gt-i18n";
export { SelfLoadingGTProvider as GTProvider };

type Config = Parameters<typeof internalInitializeGTSRA>[0];

export function initializeGT(config: Config & { readonly defaultLocale: NonNullable<Config["defaultLocale"]> }): void {
  internalInitializeGTSRA({ ...config, cacheExpiryTime: null });
  setConditionStore(new ConditionStore({ locale: config.defaultLocale }));
}
