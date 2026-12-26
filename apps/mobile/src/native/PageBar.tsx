import { useGT } from "gt-react";
import { useImperativeHandle, useRef, useState, type ReactNode } from "react";

import { AppText } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { iosSymbol } from "../components/ui/iosSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { useControlTheme } from "../components/ui/useControlTheme";
import { cn } from "../lib/cn";
import { GlassView } from "../platform/glass-effect";
import { IOS_NAV_BAR_HEIGHT } from "../lib/layoutMetrics";
import { HeaderHeightContext } from "../platform/native-stack-header-height";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "../platform/safe-area";
import type { SearchBarOptions } from "../platform/screens";
import { Pressable, TextInput, View, type TextInputRef } from "../platform/views";
import { HeaderItemsWidthContext } from "./header-items-width";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "./native-glass";
import {
  BAR_BUTTON_SIZE,
  BAR_MARGIN,
  barGroups,
  barItemsWidth,
  barSideWidths,
  type BarItem,
  type PageBar as Bar,
} from "./page-bar";

// Engine gap (#1170): the header of @bake-native/screens has no menus, own views, tint, title menu,
// search field or bottom toolbar. The bars here go once it has them. Until then content does not
// slide under a bar.

const GROUP_GAP = NATIVE_LIQUID_GLASS_SUPPORTED ? BAR_MARGIN : 0;

type Control = Extract<BarItem, { readonly icon: string | undefined }>;

function ControlFace({ item }: { readonly item: Control }) {
  const { colors } = useControlTheme();
  const color = item.disabled
    ? colors["--color-icon-subtle"]
    : item.prominent
      ? colors["--color-prominent-action-foreground"]
      : (item.tintColor ?? colors["--color-foreground"]);
  return (
    <View
      className={cn(
        "items-center justify-center",
        item.prominent && "rounded-full px-2",
        item.prominent && item.disabled && "bg-subtle-strong",
      )}
      style={{
        minWidth: item.prominent ? 34 : BAR_BUTTON_SIZE,
        minHeight: item.prominent ? 34 : BAR_BUTTON_SIZE,
        ...(item.prominent && !item.disabled && { backgroundColor: item.tintColor }),
      }}
    >
      {item.icon === undefined ? (
        <AppText numberOfLines={1} className="px-1.5 text-base font-t3-medium" style={{ color }}>
          {item.label}
        </AppText>
      ) : (
        <SymbolView name={iosSymbol(item.icon)} size={item.prominent ? 17 : 21} tintColor={color} />
      )}
    </View>
  );
}

function BarControl({ item }: { readonly item: Control }) {
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityState={{ disabled: item.disabled }}
      disabled={item.disabled}
      onPress={item.kind === "button" ? item.onPress : undefined}
      className="items-center justify-center active:opacity-50"
      style={{ minWidth: BAR_BUTTON_SIZE, minHeight: BAR_BUTTON_SIZE }}
    >
      <ControlFace item={item} />
    </Pressable>
  );
  return item.kind === "button" || item.disabled ? (
    button
  ) : (
    <Menu
      actions={item.actions}
      title={item.title}
      onPressAction={({ nativeEvent }) => item.onSelect(nativeEvent.event)}
    >
      {button}
    </Menu>
  );
}

const BarRow = ({ items }: { readonly items: ReadonlyArray<BarItem> }) =>
  items.map((item) =>
    item.kind === "space" ? (
      <View key={item.key} style={item.width === undefined ? { flex: 1 } : { width: item.width }} />
    ) : item.kind === "own" ? (
      <View key={item.key}>{item.element}</View>
    ) : (
      <BarControl key={item.key} item={item} />
    ),
  );

/** Controls of a bar, on glass where the system has it. */
function BarItems({ items }: { readonly items: ReadonlyArray<BarItem> }) {
  const { colorScheme } = useControlTheme();
  if (!NATIVE_LIQUID_GLASS_SUPPORTED) return <BarRow items={items} />;
  return barGroups(items).map((group) => {
    const first = group[0]!;
    return "shares" in first && !first.prominent ? (
      <GlassView
        key={first.key}
        isInteractive
        colorScheme={colorScheme}
        className="flex-row items-center"
        style={{ borderRadius: 999 }}
      >
        <BarRow items={group} />
      </GlassView>
    ) : (
      <BarRow key={first.key} items={group} />
    );
  });
}

function BarTitle({ bar }: { readonly bar: Bar }) {
  if (bar.ownTitle) return bar.ownTitle;
  const { titleMenu } = bar;
  const text = (
    <View className={bar.titleLeads ? "items-start" : "items-center"}>
      <View className="max-w-full flex-row items-center gap-1">
        <AppText
          accessibilityRole="header"
          numberOfLines={1}
          className="shrink text-lg font-t3-bold text-header-foreground"
        >
          {bar.title}
        </AppText>
        {titleMenu.length > 0 ? (
          <SymbolView name="chevron.down" size={11} tintColorClassName="accent-icon-muted" />
        ) : null}
      </View>
      {bar.subtitle === undefined ? null : (
        <AppText
          numberOfLines={1}
          className="max-w-full text-xs text-foreground-muted"
          style={bar.subtitleColor === undefined ? undefined : { color: bar.subtitleColor }}
        >
          {bar.subtitle}
        </AppText>
      )}
    </View>
  );
  return titleMenu.length === 0 ? (
    text
  ) : (
    <Menu
      accessibilityLabel={[bar.title, bar.subtitle].filter(Boolean).join(", ")}
      actions={menuActionsFromAppBarItems(titleMenu)}
      onPressAction={({ nativeEvent }) =>
        findAppBarMenuItem(titleMenu, nativeEvent.event)?.onPress()
      }
    >
      {text}
    </Menu>
  );
}

function BarSearch({ options }: { readonly options: SearchBarOptions }) {
  const gt = useGT();
  const input = useRef<TextInputRef>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const placeholder = options.placeholder ?? gt({ context: "search field placeholder" })`Search`;
  const change = (next: string) => {
    setText(next);
    options.onChangeText?.({ nativeEvent: { text: next } });
  };
  const cancel = () => {
    setText("");
    input.current?.blur();
    options.onCancelButtonPress?.();
  };
  useImperativeHandle(options.ref, () => ({
    focus: () => input.current?.focus(),
    blur: () => input.current?.blur(),
    clearText: () => setText(""),
    setText,
    setActive: (active) => (active ? input.current?.focus() : input.current?.blur()),
    cancelSearch: cancel,
  }));
  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <View className="min-h-9 min-w-0 flex-1 flex-row items-center gap-1.5 rounded-xl bg-input px-2">
        <SymbolView name="magnifyingglass" size={16} tintColorClassName="accent-foreground-muted" />
        <TextInput
          ref={input}
          accessibilityLabel={placeholder}
          accessibilityRole="search"
          autoFocus={options.autoFocus}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          placeholder={placeholder}
          placeholderTextColorClassName="accent-placeholder"
          selectionColorClassName="accent-focus/32"
          cursorColorClassName="accent-focus"
          className="min-w-0 flex-1 py-1.5 font-sans text-base text-foreground"
          value={text}
          onChangeText={change}
          onFocus={() => {
            setFocused(true);
            options.onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            options.onBlur?.();
          }}
          onSubmitEditing={() => options.onSearchButtonPress?.()}
        />
        {text === "" ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Clear search`}
            className="size-9 items-center justify-center"
            onPress={() => {
              change("");
              input.current?.focus();
            }}
          >
            <SymbolView
              name="xmark.circle.fill"
              size={16}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        )}
      </View>
      {(focused || text !== "") && !options.cancelButtonHidden ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center active:opacity-50"
          onPress={cancel}
        >
          <AppText className="text-base text-primary-text">{gt`Cancel`}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The bar over a page or a sheet's page. The sides share the room of a title in the middle. */
export function PageBar(props: {
  readonly bar: Bar;
  readonly topInset: number;
  readonly backgroundColor?: string;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const { bar } = props;
  const sides = barSideWidths(bar);
  const back: BarItem = {
    kind: "button",
    key: "back",
    label: gt`Back`,
    icon: "chevron.left",
    disabled: false,
    prominent: false,
    shares: false,
    tintColor: undefined,
    onPress: props.onBack,
  };
  return (
    <HeaderItemsWidthContext value={barItemsWidth(bar)}>
      <View
        className={cn("bg-sheet-solid", bar.hasLine && "border-b border-header-border")}
        // Over the page, so that it does not cut off the shadow of the glass.
        style={{ paddingTop: props.topInset, backgroundColor: props.backgroundColor, zIndex: 1 }}
      >
        <View
          className="flex-row items-center"
          style={{ minHeight: IOS_NAV_BAR_HEIGHT, paddingHorizontal: BAR_MARGIN, gap: BAR_MARGIN }}
        >
          <View
            className={cn("shrink-0 flex-row items-center", !bar.titleLeads && "grow basis-0")}
            style={{ minWidth: sides.leading, gap: GROUP_GAP }}
          >
            <BarItems items={bar.hasBack ? [back, ...bar.leading] : bar.leading} />
          </View>
          <View className="min-w-0 shrink">
            <BarTitle bar={bar} />
          </View>
          <View
            className="shrink-0 grow basis-0 flex-row items-center justify-end"
            style={{ minWidth: sides.trailing, gap: GROUP_GAP }}
          >
            <BarItems items={bar.trailing} />
          </View>
        </View>
        {bar.search ? <BarSearch options={bar.search} /> : null}
      </View>
    </HeaderItemsWidthContext>
  );
}

function PageToolbar(props: {
  readonly items: ReadonlyArray<BarItem>;
  readonly bottomInset: number;
}) {
  return (
    <View
      accessibilityRole="toolbar"
      className="flex-row items-center justify-between border-t border-header-border bg-sheet-solid"
      style={{
        minHeight: IOS_NAV_BAR_HEIGHT + props.bottomInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: BAR_MARGIN,
      }}
    >
      <BarItems items={props.items} />
    </View>
  );
}

/** A page between its bars. The page starts below the one and ends above the other. */
export function PageWithBars(props: {
  readonly bar: Bar | null;
  readonly toolbar?: ReadonlyArray<BarItem>;
  readonly topInset?: number;
  readonly backgroundColor?: string;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { bar, toolbar = [] } = props;
  const topInset = props.topInset ?? insets.top;
  const inner = {
    ...insets,
    top: bar ? 0 : topInset,
    bottom: toolbar.length > 0 ? 0 : insets.bottom,
  };
  return (
    <View className="flex-1">
      {bar ? (
        <PageBar
          bar={bar}
          topInset={topInset}
          backgroundColor={props.backgroundColor}
          onBack={props.onBack}
        />
      ) : null}
      <View className="min-h-0 flex-1">
        <SafeAreaInsetsContext value={inner}>
          <HeaderHeightContext value={inner.top}>{props.children}</HeaderHeightContext>
        </SafeAreaInsetsContext>
      </View>
      {toolbar.length > 0 ? <PageToolbar items={toolbar} bottomInset={insets.bottom} /> : null}
    </View>
  );
}
