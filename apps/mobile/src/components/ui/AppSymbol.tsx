import { IconGitBranch } from "../../platform/tabler-icons.generated";
import { IconGitMerge } from "../../platform/tabler-icons.generated";
import { IconGitCommit } from "../../platform/tabler-icons.generated";
import { IconGitPullRequestClosed } from "../../platform/tabler-icons.generated";
import { IconGitPullRequestDraft } from "../../platform/tabler-icons.generated";
import type { SFSymbol } from "../../platform/symbols";
import { IconCircleDot } from "../../platform/tabler-icons.generated";
import { IconGitPullRequest } from "../../platform/tabler-icons.generated";
import { IconFileDiff } from "../../platform/tabler-icons.generated";
import { IconRobot } from "../../platform/tabler-icons.generated";
import { IconUserExclamation } from "../../platform/tabler-icons.generated";
import { SymbolView as ExpoSymbolView } from "../../platform/symbols";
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

function AppSymbolView(props: AppSymbolViewProps) {
  const name = typeof props.name === "string" ? props.name : props.name.ios;
  const CustomIcon = CUSTOM_ICONS[name as keyof typeof CUSTOM_ICONS];
  if (CustomIcon) {
    return (
      <CustomIcon
        accessibilityLabel={props.accessibilityLabel}
        color={props.tintColor}
        size={props.size}
        strokeWidth={2}
        style={props.style}
        testID={props.testID}
      />
    );
  }

  return <ExpoSymbolView {...props} name={name as SFSymbol} />;
}

export const SymbolView = withUniwind(AppSymbolView);
