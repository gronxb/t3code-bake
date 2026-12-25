import { useGT } from "gt-react";

import type {
  ReviewHeaderPresentation,
  ReviewHeaderPresentationProps,
} from "./useReviewHeaderPresentation.types";

export function useReviewHeaderPresentation(
  props: ReviewHeaderPresentationProps,
): ReviewHeaderPresentation {
  const gt = useGT();
  return {
    title: gt`Review changes`,
    subtitle: props.androidSubtitle || gt`Select a diff`,
    gitMenu: null,
    menuIcon: "ellipsis.circle",
    refreshAction: {
      id: "refresh",
      title: gt`Refresh current diff`,
      disabled: !props.selectedSection || props.selectedSection.isLoading,
      onPress: () => {
        void props.onRefresh();
      },
    },
  };
}
