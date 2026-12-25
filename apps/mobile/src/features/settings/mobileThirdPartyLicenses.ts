import {
  decodeThirdPartyLicenseManifest,
  type ThirdPartyLicenseManifest,
} from "@t3tools/shared/thirdPartyLicenses";

import generatedManifest from "@t3tools/mobile-third-party-licenses";
import { type M } from "gt-react";

let cachedManifest: ThirdPartyLicenseManifest | undefined;

export function getMobileThirdPartyLicenses(m: M): ThirdPartyLicenseManifest {
  if (cachedManifest) return cachedManifest;
  cachedManifest = decodeThirdPartyLicenseManifest(generatedManifest, m);
  return cachedManifest;
}
