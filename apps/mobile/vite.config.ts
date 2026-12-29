import * as NodeURL from "node:url";
import { defineConfig, normalizePath } from "vite-plus";
import "vite-plus/test/config";

import { testWorkerLimit } from "../../packages/shared/src/testing/workerLimit.ts";
import { compiler } from "./scripts/bake-plugins.ts";

const reactTests = [
  "src/platform/absent/pdf-desktop-view.test.tsx",
  "src/platform/absent/pdf.web.test.tsx",
  "src/platform/absent/video-desktop-view.test.tsx",
  "src/platform/absent/video-native-view.test.tsx",
  "src/platform/absent/video.web.test.tsx",
  "src/native/keyboard-command.web.test.tsx",
  "src/native/hardware-shortcuts.web.test.tsx",
  "src/features/threads/thread-list-shelf-anchor.test.tsx",
  "src/platform/date-time-picker.test.tsx",
  "src/platform/gestures.test.tsx",
  "src/platform/list-follow.test.tsx",
  "src/platform/list-initial.test.tsx",
  "src/platform/list-navigation.test.tsx",
  "src/platform/markdown.test.tsx",
  "src/platform/native-stack.test.tsx",
  "src/platform/navigation.test.tsx",
  "src/platform/image-viewing.web.test.tsx",
  "src/platform/image.web.test.tsx",
  "src/platform/leaving.web.test.tsx",
  "src/platform/modal.web.test.tsx",
  "src/platform/page-leave.web.test.tsx",
  "src/platform/audio-output.web.test.ts",
  "src/platform/audio-lifecycle.web.test.tsx",
  "src/platform/reanimated.test.tsx",
  "src/platform/text-input.web.test.tsx",
  "src/platform/continuous-corner.web.test.tsx",
  "src/platform/keyboard-animation.test.tsx",
  "src/platform/views.web.test.tsx",
  "src/features/browser/LocalPreviewRouteScreen.test.tsx",
  "src/features/settings/ReadAloudSection.test.tsx",
  "src/features/threads/ThreadGuestShareSheet.test.tsx",
  "src/features/threads/useStartSideChat.test.tsx",
  "src/features/review/ReviewCommentComposerSheet.test.tsx",
  "src/features/threads/useSubmitAfterNativeImages.test.tsx",
  "src/features/threads/useHandoffProject.test.tsx",
  "src/features/threads/git/GitBranchesSheet.test.tsx",
  "src/features/threads/git/GitConfirmSheet.test.tsx",
  "src/features/threads/git/GitCommitSheet.test.tsx",
  "src/features/threads/new-task-flow-provider.test.tsx",
  "src/features/layout/workspace/workspace-tabs-state.test.ts",
  "src/state/use-thread-pr.demand.test.tsx",
  "src/features/threads/git/GitBranchesSheet.occupancy.test.tsx",
  "src/features/threads/git/GitBranchesSheet.pagination.test.tsx",
  "src/features/files/useFileTreeEntries.test.tsx",
  "src/features/files/source-file-document.test.ts",
  "src/features/files/workspace-file-mode.test.ts",
  "src/features/projects/AddProjectScreen.test.ts",
  "src/lib/useMediaVideoPlayback.test.tsx",
  "src/features/pull-requests/usePullRequestEnvironmentFallback.test.tsx",
  "src/features/pull-requests/PullRequestCompletionSuggestions.test.tsx",
  "src/lib/filePreview.test.ts",
  "src/features/threads/thread-inspector-navigation.test.tsx",
  "src/features/diffs/nativeReviewDiffSurface.test.tsx",
  "src/features/diffs/ReviewDiffSurface.test.tsx",
  "src/features/diffs/review-navigation.test.tsx",
  "src/features/pull-requests/usePullRequestDiff.test.tsx",
  "src/components/ui/Dialog.android.test.tsx",
  "src/features/pull-requests/usePullRequestList.test.tsx",
  "src/features/pull-requests/PullRequestInlineCommentScreen.test.tsx",
  "src/components/ui/AppBar.android.test.tsx",
  "src/components/ui/AppBar.test.tsx",
  "src/components/ui/SheetPages.web.test.tsx",
  "src/components/ui/SearchField.test.tsx",
  "src/components/ui/menu-press.test.tsx",
  "src/features/files/ZipArchiveView.test.tsx",
  "src/features/files/SourceFileSurface.test.tsx",
  "src/features/files/WorkspaceFileWebPreview.test.tsx",
  "src/features/pull-requests/guide/useReviewGuide.test.tsx",
  "src/features/settings/SettingsServerControlsRouteScreen.test.tsx",
  "src/features/settings/SettingsScheduledTasksRouteScreen.test.tsx",
  "src/features/settings/components/BranchNamingSettings.test.tsx",
  "src/features/threads/ThreadMarkdownImage.test.tsx",
  "src/components/ui/FilePreviewSession.test.tsx",
  "src/features/threads/UsageLimitRecoveryCard.test.tsx",
  "src/features/threads/NewTaskDraftRouteScreen.test.tsx",
  "src/native/NativeHeaderToolbar.test.tsx",
  "src/native/page-bar.test.tsx",
  "src/native/useRetryingImageSource.test.tsx",
  "src/state/queries.debounce.test.tsx",
  "src/state/use-vcs-action-state.test.tsx",
  "src/features/terminal/useTerminalExitNavigation.test.tsx",
  "src/features/threads/use-composer-command-menu.select.test.tsx",
  "src/features/threads/ThreadScreenHost.test.tsx",
  "src/features/threads/useThreadList.test.tsx",
  "src/features/home/home-route-visibility.test.tsx",
  "src/features/layout/workspace-dock.test.tsx",
  "src/features/connection/ConnectionsNewRouteScreen.test.tsx",
  "src/features/devices/device-stream.browser.test.ts",
  "src/features/keyboard/keyboardControllerState.test.tsx",
  "src/widgets/SubscriptionUsageCoordinator.test.tsx",
];

const sourceRoot = `${normalizePath(NodeURL.fileURLToPath(new URL("./src", import.meta.url)))}/`;

export default defineConfig({
  run: {
    tasks: {
      test: {
        command: "vp test run --project unit --project react",
        cache: {
          // Vitest reads and rewrites these caches while running otherwise unchanged tests.
          input: [{ auto: true }, "!**/node_modules/.vite/**", "!**/node_modules/.vitest-cache/**"],
          output: [],
          untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
        },
      },
    },
  },
  resolve: {
    // The testing entry renders English with no provider.
    alias: [{ find: /^gt-react$/, replacement: "gt-react/testing" }],
  },
  test: {
    ...testWorkerLimit(),
    hookTimeout: 60_000,
    testTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["**/*.test.{ts,tsx,mjs}"],
          exclude: ["**/node_modules/**", ...reactTests],
          setupFiles: [
            "./src/i18n/testing.ts",
            "./src/platform/testing.ts",
            "../../packages/shared/src/testing/longTempDir.ts",
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
      {
        extends: true,
        plugins: [
          {
            // React Compiler as in the app's build, for the app's files and not for the tests.
            ...compiler,
            async transform(code, id) {
              if (!normalizePath(id).startsWith(sourceRoot) || /\.test\.tsx?$/.test(id)) return;
              return compiler.transform(code, id);
            },
          },
        ],
        test: {
          name: "react",
          // Separate VM contexts reuse jsdom workers. Processes also honor per-test TZ changes.
          pool: "vmForks",
          include: reactTests,
          // Native components mock BakeNative and render through react-dom in these tests.
          environment: "jsdom",
          setupFiles: [
            "./src/i18n/testing.ts",
            "./src/platform/testing.ts",
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
    ],
  },
});
