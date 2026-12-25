import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { useWindowDimensions } from "@bake-native/react";

import { cn } from "../../lib/cn";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import type { ViewInstance } from "../../platform/react-native-gaps";
import { useSafeAreaInsets } from "../../platform/safe-area";
import { Modal, Pressable, ScrollView, View } from "../../platform/views";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { iosSymbol } from "./iosSymbol";
import type { MenuPopupProps } from "./MenuPopup.types";

const ROW_HEIGHT = 44;
const MARGIN = 12;

function MenuRows(props: MenuPopupProps) {
  const gt = useGT();
  const marked = props.actions.some((action) => action.state === "on" || action.state === "mixed");
  return (
    <>
      {props.parent ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Back`}
          className="flex-row items-center gap-2 border-b border-separator px-4 py-2 active:bg-subtle"
          style={{ minHeight: ROW_HEIGHT }}
          onPress={props.onBack}
        >
          <SymbolView name="chevron.left" size={14} tintColorClassName="accent-foreground-muted" />
          <AppText className="min-w-0 flex-1 text-base font-t3-bold">{props.parent.title}</AppText>
        </Pressable>
      ) : props.title ? (
        <AppText className="border-b border-separator px-4 py-2 text-xs text-foreground-muted">
          {props.title}
        </AppText>
      ) : null}
      {props.actions.map((action, index) => {
        const disabled = action.attributes?.disabled === true;
        const opens = (action.subactions?.length ?? 0) > 0;
        const tone = disabled
          ? "text-foreground-muted"
          : action.attributes?.destructive
            ? "text-danger-foreground"
            : "text-foreground";
        const side = opens ? "chevron.right" : action.image;
        return (
          <Pressable
            key={action.id ?? `${index}-${action.title}`}
            accessibilityRole="menuitem"
            accessibilityLabel={[action.title, action.subtitle].filter(Boolean).join(", ")}
            accessibilityState={{ disabled, selected: action.state === "on" }}
            disabled={disabled}
            className={cn(
              "flex-row items-center gap-2 px-4 py-2 active:bg-subtle",
              index > 0 && "border-t border-separator",
            )}
            style={{ minHeight: ROW_HEIGHT }}
            onPress={() => props.onPress(action)}
          >
            {marked ? (
              <View className="w-5 items-center">
                {action.state === "on" || action.state === "mixed" ? (
                  <SymbolView
                    name={action.state === "on" ? "checkmark" : "minus"}
                    size={14}
                    tintColorClassName="accent-foreground"
                  />
                ) : null}
              </View>
            ) : null}
            <View className="min-w-0 flex-1">
              <AppText className={cn("text-base", tone)}>{action.title}</AppText>
              {action.subtitle ? (
                <AppText className="text-xs text-foreground-muted">{action.subtitle}</AppText>
              ) : null}
            </View>
            {side ? (
              <SymbolView
                name={iosSymbol(side)}
                size={opens ? 13 : 18}
                {...(action.imageColor && !disabled && !opens
                  ? { tintColor: action.imageColor }
                  : { tintColorClassName: tone.replace("text-", "accent-") })}
              />
            ) : null}
          </Pressable>
        );
      })}
    </>
  );
}

/** The menu of the iOS look, beside its trigger and over everything else. */
export function MenuPopup(props: MenuPopupProps) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const trigger = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<MenuPopupProps["anchor"] | null>(null);
  if (props.inline) return <MenuRows {...props} />;
  const measure = () =>
    trigger.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  const horizontal =
    anchor &&
    deriveMenuHorizontalPlacement({
      anchorX: anchor.x,
      anchorWidth: anchor.width,
      overlayWidth: window.width,
      desiredWidth: Math.max(250, props.menuWidth),
      margin: MARGIN,
      hinge: null,
    });
  const vertical =
    anchor &&
    deriveMenuVerticalPlacement({
      anchorY: anchor.y,
      anchorHeight: anchor.height,
      overlayHeight: window.height,
      keyboardInset: 0,
      gap: 6,
      margin: MARGIN + Math.max(insets.top, insets.bottom),
      minHeight: 2 * ROW_HEIGHT,
    });
  return (
    <>
      <View
        ref={trigger}
        pointerEvents="none"
        style={{
          position: "absolute",
          left: props.anchor.x,
          top: props.anchor.y,
          width: props.anchor.width,
          height: props.anchor.height,
        }}
      />
      <Modal transparent visible onRequestClose={props.onClose} onShow={measure}>
        <Pressable accessible={false} className="absolute inset-0" onPress={props.onClose} />
        {horizontal && vertical ? (
          <View
            accessibilityRole="menu"
            className="absolute overflow-hidden rounded-2xl border border-border-subtle bg-card-alt shadow-md"
            style={{ ...horizontal, ...vertical }}
          >
            <ScrollView bounces={false}>
              <MenuRows {...props} />
            </ScrollView>
          </View>
        ) : null}
      </Modal>
    </>
  );
}
