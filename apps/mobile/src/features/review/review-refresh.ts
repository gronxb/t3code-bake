import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { ReviewSectionItem } from "./reviewModel";

export function reviewRefreshAction(
  title: string,
  section: Pick<ReviewSectionItem, "isLoading"> | null,
  refresh: () => Promise<void>,
) {
  const disabled = !section || section.isLoading;
  return {
    id: "refresh",
    title,
    disabled,
    onPress: () => {
      if (!disabled) void refresh();
    },
  } satisfies AppBarMenuItem;
}
