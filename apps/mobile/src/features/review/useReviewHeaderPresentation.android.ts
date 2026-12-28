import { reviewRefreshAction } from "./review-refresh";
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
    refreshAction: reviewRefreshAction(
      gt`Refresh current diff`,
      props.selectedSection,
      props.onRefresh,
    ),
  };
}
