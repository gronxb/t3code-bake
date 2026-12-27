import { useGT } from "gt-react";
import { useWindowDimensions } from "@bake-native/react";

import type { MenuAction } from "../../platform/menu";
import { GlassView } from "../../platform/glass-effect";
import { NATIVE_LIQUID_GLASS_SUPPORTED as GLASS } from "../../native/native-glass";
import { cn } from "../../lib/cn";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { useSafeAreaInsets } from "../../platform/safe-area";
import { Modal, Pressable, ScrollView, View } from "../../platform/views";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { iosSymbol } from "./iosSymbol";
import type { MenuPopupProps } from "./MenuPopup.types";
import { menuGroups } from "./menuGroups";
import { useControlTheme } from "./useControlTheme";

// Engine gap (#1170): the system's menu opens on a tap only and cannot show every line (see
// systemMenu.ts). For the rest the app draws the menu here: on glass as in iOS 26, on a card as before it.
const ROW_HEIGHT = 44;
const MARGIN = 12;
const RADIUS = GLASS ? 30 : 13;
const ROW = GLASS
  ? "flex-row items-center gap-3 px-6 py-2"
  : "flex-row items-center gap-2 px-4 py-2";
const TITLE = { fontSize: 17, lineHeight: 22 };
const SUBTITLE = { fontSize: 13, lineHeight: 18 };

function ActionIcon(props: { readonly action: MenuAction; readonly tone: string }) {
  const { image, imageColor, attributes } = props.action;
  if (!image) return null;
  return (
    <SymbolView
      name={iosSymbol(image)}
      size={18}
      {...(imageColor && !attributes?.disabled
        ? { tintColor: imageColor }
        : { tintColorClassName: props.tone.replace("text-", "accent-") })}
    />
  );
}

function MenuRows(props: MenuPopupProps) {
  const gt = useGT();
  const groups = menuGroups(props.actions);
  const actions = groups.flat();
  const marked = actions.some((action) => action.state === "on" || action.state === "mixed");
  const pictured = GLASS && actions.some((action) => action.image);
  return (
    <>
      {props.parent ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Back`}
          className={cn(ROW, !GLASS && "border-b border-separator", "active:bg-subtle")}
          style={{ minHeight: ROW_HEIGHT }}
          onPress={props.onBack}
        >
          <SymbolView name="chevron.left" size={14} tintColorClassName="accent-foreground-muted" />
          <AppText className="min-w-0 flex-1 font-t3-semibold" style={TITLE}>
            {props.parent.title}
          </AppText>
        </Pressable>
      ) : props.title ? (
        <AppText
          className={cn(
            "text-foreground-muted",
            GLASS ? "px-6 pb-1 pt-2" : "border-b border-separator px-4 py-2",
          )}
          style={SUBTITLE}
        >
          {props.title}
        </AppText>
      ) : null}
      {actions.map((action, index) => {
        const startsGroup = index > 0 && groups.some((group) => group[0] === action);
        const disabled = action.attributes?.disabled === true;
        const opens = (action.subactions?.length ?? 0) > 0;
        const tone = disabled
          ? "text-foreground-muted"
          : action.attributes?.destructive
            ? "text-danger-foreground"
            : "text-foreground";
        const row = (
          <Pressable
            accessibilityRole="menuitem"
            accessibilityLabel={[action.title, action.subtitle].filter(Boolean).join(", ")}
            accessibilityState={{ disabled, selected: action.state === "on" }}
            disabled={disabled}
            className={cn(ROW, "active:bg-subtle")}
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
            {pictured ? (
              <View className="w-6 items-center">
                <ActionIcon action={action} tone={tone} />
              </View>
            ) : null}
            <View className="min-w-0 flex-1">
              <AppText className={tone} style={TITLE}>
                {action.title}
              </AppText>
              {action.subtitle ? (
                <AppText className="text-foreground-muted" style={SUBTITLE}>
                  {action.subtitle}
                </AppText>
              ) : null}
            </View>
            {opens ? (
              <SymbolView
                name="chevron.right"
                size={13}
                tintColorClassName={tone.replace("text-", "accent-")}
              />
            ) : GLASS ? null : (
              <ActionIcon action={action} tone={tone} />
            )}
          </Pressable>
        );
        return (
          <View key={action.id ?? `${index}-${action.title}`}>
            {index === 0 ? null : GLASS ? (
              startsGroup ? (
                <View className="mx-6 my-2 h-px bg-separator" />
              ) : null
            ) : (
              <View className={startsGroup ? "h-2 bg-separator" : "h-px bg-separator"} />
            )}
            {row}
          </View>
        );
      })}
    </>
  );
}

/** The menu of the iOS look, beside its trigger and over everything else. */
export function MenuPopup(props: MenuPopupProps) {
  const { colorScheme } = useControlTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (props.inline) return <MenuRows {...props} />;
  const { anchor } = props;
  const horizontal = deriveMenuHorizontalPlacement({
    anchorX: anchor.x,
    anchorWidth: anchor.width,
    overlayWidth: window.width,
    desiredWidth: Math.max(250, props.menuWidth),
    margin: MARGIN,
    hinge: null,
  });
  const vertical = deriveMenuVerticalPlacement({
    anchorY: anchor.y,
    anchorHeight: anchor.height,
    overlayHeight: window.height,
    keyboardInset: 0,
    gap: 6,
    margin: MARGIN + Math.max(insets.top, insets.bottom),
    minHeight: 2 * ROW_HEIGHT,
  });
  const rows = (
    <ScrollView
      bounces={false}
      style={{ borderRadius: RADIUS }}
      contentContainerStyle={GLASS ? { paddingVertical: 10 } : undefined}
    >
      <MenuRows {...props} />
    </ScrollView>
  );
  return (
    <Modal transparent visible onRequestClose={props.onClose}>
      <Pressable accessible={false} className="absolute inset-0" onPress={props.onClose} />
      {GLASS ? (
        <GlassView
          accessibilityRole="menu"
          colorScheme={colorScheme}
          className="absolute"
          style={{ ...horizontal, ...vertical, borderRadius: RADIUS }}
        >
          {rows}
        </GlassView>
      ) : (
        <View
          accessibilityRole="menu"
          className="absolute overflow-hidden bg-card-alt shadow-md"
          style={{ ...horizontal, ...vertical, borderRadius: RADIUS }}
        >
          {rows}
        </View>
      )}
    </Modal>
  );
}
