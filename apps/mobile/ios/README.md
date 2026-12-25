# iOS shell

The standard iOS host of BakeNative 0.13.0 (`create-bake-app`), for the app in `apps/mobile`. The runtime comes from the
published `bake-native` package, so a build needs no BakeNative checkout.

Needs Xcode and XcodeGen. Install the packages from the repository root first:

```sh
pnpm install --filter '@t3tools/mobile...' --ignore-scripts
```

The debug app on a simulator, from `apps/mobile`:

```sh
pnpm exec bake run ios --no-dev --simulator "<name>"
```

- **Name, application ID and icon:** `app` in `bake.config.ts`.
- **Clear text:** only the debug app of `bake run ios` may use `http://` and `ws://`, and only in the local network
  (`scripts/ios-info-plist.ts`). `check-https-only.sh` reads the finished `Info.plist` and runs in every build: a build
  that is not Debug fails when it permits clear text.
