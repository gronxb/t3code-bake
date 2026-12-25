import { IconGitBranch } from "../../platform/tabler-icons.generated";
import { IconGitMerge } from "../../platform/tabler-icons.generated";
import { IconGitCommit } from "../../platform/tabler-icons.generated";
import { IconGitPullRequestClosed } from "../../platform/tabler-icons.generated";
import { IconGitPullRequestDraft } from "../../platform/tabler-icons.generated";
import { IconCircleDot } from "../../platform/tabler-icons.generated";
import { IconGitPullRequest } from "../../platform/tabler-icons.generated";
import { IconFileDiff } from "../../platform/tabler-icons.generated";
import { IconRobot } from "../../platform/tabler-icons.generated";
import { IconUserExclamation } from "../../platform/tabler-icons.generated";
import { font, foregroundStyle, Host, Image } from "@bake-native/react/ui/swift-ui";
import { Dynamic } from "../../platform/Dynamic";
import { View } from "../../platform/views";
import { withUniwind } from "../../platform/uniwind";
import type { AppSymbolViewProps } from "./AppSymbol.android";

export type { SFSymbol } from "../../platform/symbols";
export type { AppSymbolName, AppSymbolViewProps } from "./AppSymbol.android";

const CUSTOM_ICONS = {
  "file.diff": IconFileDiff,
  "arrow.triangle.pull": IconGitPullRequest,
  "arrow.triangle.merge": IconGitMerge,
  "arrow.triangle.branch": IconGitBranch,
  "arrow.branch": IconGitBranch,
  "git.pull-request.closed": IconGitPullRequestClosed,
  "git.pull-request.draft": IconGitPullRequestDraft,
  "git.commit": IconGitCommit,
  "git.issue": IconCircleDot,
  robot: IconRobot,
  "user.exclamation": IconUserExclamation,
};

const WEIGHTS = {
  regular: "regular",
  medium: "medium",
  semibold: "semibold",
  bold: "bold",
} as const;

// Engine gap (#1170): the engine draws an SF Symbol only inside a SwiftUI host, one per icon here.
function SystemSymbol({
  systemName,
  size = 24,
  weight,
  tintColor,
  style,
  accessibilityLabel,
  testID,
}: Omit<AppSymbolViewProps, "name"> & { readonly systemName: string }) {
  const known = WEIGHTS[weight as keyof typeof WEIGHTS];
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      aria-hidden={accessibilityLabel === undefined}
      pointerEvents="none"
      style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}
      testID={testID}
    >
      <Host matchContents>
        <Image
          systemName={systemName}
          modifiers={
            tintColor === undefined
              ? [font({ size, weight: known })]
              : [font({ size, weight: known }), foregroundStyle(tintColor)]
          }
        />
      </Host>
    </View>
  );
}

function AppSymbolView(props: AppSymbolViewProps) {
  const name = typeof props.name === "string" ? props.name : props.name.ios;
  const CustomIcon = CUSTOM_ICONS[name as keyof typeof CUSTOM_ICONS];
  if (CustomIcon) {
    return (
      <Dynamic
        as={CustomIcon}
        accessibilityLabel={props.accessibilityLabel}
        color={props.tintColor}
        size={props.size}
        strokeWidth={2}
        style={props.style}
        testID={props.testID}
      />
    );
  }

  return name === undefined ? null : <SystemSymbol {...props} systemName={name} />;
}

export const SymbolView = withUniwind(AppSymbolView);
