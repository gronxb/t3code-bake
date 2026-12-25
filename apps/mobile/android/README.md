# Android shell

The standard Android host of BakeNative 0.13.0 (`create-bake-app`), for the app in `apps/mobile`. The runtime comes from
the published `bake-native` package, so a build needs no BakeNative checkout.

Needs JDK 17 and an Android SDK with platform 37 (`ANDROID_HOME`). Install the packages from the repository root first:

```sh
pnpm install --filter '@t3tools/mobile...' --ignore-scripts
```

The app, from `apps/mobile` (debug APK in `android/app/build/outputs/apk/debug`):

```sh
pnpm exec bake build --target android
cd android && ./gradlew :app:assembleDebug
```

Only the shell, with one line of text instead of the app:

```sh
cd android/placeholder && ../../node_modules/.bin/bake build --target android
cd .. && ./gradlew :app:assembleDebug -Pthreaddesk.app=placeholder
```

- **ABIs:** `bakenative.abis` in `gradle.properties`.
- **Minimum Android version:** API 29, the lowest that BakeNative 0.13.0 supports (`android.minSdk` in `bake.config.ts`).
- **Name, application ID and icon:** `app` in `bake.config.ts`. Without an icon the APK has Android's default one.
- **Clear text:** a debug build may use `http://` and `ws://`; which addresses the app accepts is `checkClearTextAddress`
  in `src/lib/clearTextAddress.ts`. A release is HTTPS only: `./gradlew :app:checkReleaseHttpsOnly` reads the merged
  manifest, and every release build runs it.
