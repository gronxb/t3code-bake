import { useGT } from "gt-react";
import { useState } from "react";

import { formSheetDetents } from "../../native/sheet-surface";
import { type BarItem, type PageBar } from "../../native/page-bar";
import { PageWithBars } from "../../native/PageBar";
import { FormSheet } from "../../platform/screens";
import { useResolveClassNames } from "../../platform/uniwind";
import { View } from "../../platform/views";
import type { AppBarConfirm } from "./AppBar.types";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SheetOpenContext } from "./SheetOpenContext";
import type { SheetProps } from "./Sheet.types";
import { useControlTheme } from "./useControlTheme";

export type { SheetProps } from "./Sheet.types";

const BAR = {
  ownTitle: undefined,
  titleMenu: [],
  subtitle: undefined,
  subtitleColor: undefined,
  hasLine: false,
  titleLeads: false,
  search: undefined,
} as const satisfies Partial<PageBar>;

function confirmItem(confirm: AppBarConfirm, tintColor: string | undefined): BarItem {
  if (!confirm.loading) {
    return {
      kind: "button",
      key: "confirm",
      label: confirm.label,
      icon: confirm.forward ? "arrow.right" : "checkmark",
      disabled: Boolean(confirm.disabled),
      prominent: true,
      shares: false,
      tintColor,
      onPress: confirm.onPress,
    };
  }
  return {
    kind: "own",
    key: "confirming",
    element: (
      <View
        className="size-11 items-center justify-center"
        accessible
        accessibilityLabel={confirm.label}
        accessibilityState={{ busy: true }}
      >
        <AppActivityIndicator colorClassName="accent-prominent-action" />
      </View>
    ),
  };
}

export function Sheet(props: SheetProps) {
  const gt = useGT();
  const containerStyle = useResolveClassNames("bg-sheet");
  const tint = useControlTheme().colors["--color-prominent-action"];
  const [kept, setKept] = useState(true);
  const isOpen = kept && props.open !== false;
  const { confirm, pages = [] } = props;
  const page = pages.at(-1);
  const close = props.onCloseRequest ?? (() => setKept(false));
  const closeItem: BarItem = {
    kind: "button",
    key: "close",
    label: confirm ? gt`Cancel` : gt`Close ${{ title: props.title }}`,
    icon: "xmark",
    disabled: Boolean(props.dismissDisabled),
    prominent: false,
    shares: false,
    tintColor: undefined,
    onPress: close,
  };
  const bar: PageBar = page
    ? {
        ...BAR,
        title: page.title,
        hasBack: true,
        leading: [],
        trailing: page.confirm ? [confirmItem(page.confirm, tint)] : [],
      }
    : {
        ...BAR,
        title: props.title,
        hasBack: false,
        leading: confirm ? [closeItem] : [],
        trailing: [confirm ? confirmItem(confirm, tint) : closeItem],
      };
  return (
    <FormSheet
      isOpen={isOpen}
      detents={props.fullHeight ? [1] : formSheetDetents(0.5, 0.9)}
      prefersGrabberVisible
      // A swipe leaves the pushed page first.
      preventNativeDismiss={
        props.dismissDisabled || page !== undefined || props.onCloseRequest !== undefined
      }
      onNativeDismissPrevented={
        page ? page.onBack : props.dismissDisabled ? undefined : props.onCloseRequest
      }
      nativeContainerStyle={containerStyle}
      onDidAppear={props.onShown}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      <View className="absolute inset-0 bg-sheet">
        <PageWithBars bar={bar} topInset={12} onBack={() => page?.onBack()}>
          <SheetOpenContext value={isOpen}>
            {/* Stays mounted under a page, so the form keeps its scroll position. */}
            <View className={page ? "hidden" : "flex-1"}>{props.children}</View>
            {pages.map((entry) => (
              <View key={entry.key} className={entry === page ? "flex-1" : "hidden"}>
                {entry.children}
              </View>
            ))}
          </SheetOpenContext>
        </PageWithBars>
      </View>
    </FormSheet>
  );
}
