import { StyleSheet } from "@bake-native/react";
import {
  BakeView,
  Button,
  disabled as disabledWhen,
  Image,
  Menu as SwiftMenu,
  Section,
  Text,
  tint,
  Toggle,
} from "@bake-native/react/ui/swift-ui";
import type { ComponentProps, ReactNode } from "react";

import type { MenuAction } from "../../platform/menu";
import type { Menu as AndroidMenu } from "./Menu.android";
import type { MenuProps } from "./Menu.types";
import { extractTriggerAccessibility } from "./menuTrigger";
import type { NativeThemeHost as ThemeHost } from "./NativeThemeHost";
import { systemMenuSections, systemMenuShows } from "./systemMenu";

const COLUMN = { display: "flex", flexDirection: "column" } as const;
// Without it the view takes the whole width that SwiftUI offers, not the width of the trigger.
const AS_WIDE_AS_THE_TRIGGER = { ...COLUMN, alignSelf: "flex-start" } as const;

function lines(
  actions: ReadonlyArray<MenuAction>,
  pick: (action: MenuAction) => void,
  title?: string,
): ReactNode {
  const occurrences = new Map<string, number>();
  return systemMenuSections(actions, title).map((section) => {
    const first = section.actions[0];
    const name = first?.id ?? section.title ?? first?.title ?? "";
    const occurrence = occurrences.get(name) ?? 0;
    occurrences.set(name, occurrence + 1);
    return (
      <Section key={name + ":" + occurrence} title={section.title}>
        {section.actions.map((action, line) => {
          const key = action.id ?? `${line}-${action.title}`;
          const { image, title: label } = action;
          const modifiers = [
            disabledWhen(action.attributes?.disabled === true),
            ...(action.imageColor ? [tint(action.imageColor)] : []),
          ];
          if (action.subactions?.length) {
            return (
              <SwiftMenu key={key} label={label} systemImage={image} modifiers={modifiers}>
                {lines(action.subactions, pick)}
              </SwiftMenu>
            );
          }
          if (action.state !== undefined) {
            return (
              <Toggle
                key={key}
                label={label}
                systemImage={image}
                isOn={action.state === "on"}
                modifiers={modifiers}
                onIsOnChange={() => pick(action)}
              />
            );
          }
          const role = action.attributes?.destructive ? "destructive" : undefined;
          if (action.subtitle) {
            return (
              <Button key={key} role={role} modifiers={modifiers} onPress={() => pick(action)}>
                <Text>{label}</Text>
                <Text>{action.subtitle}</Text>
                {image ? <Image systemName={image} /> : null}
              </Button>
            );
          }
          return (
            <Button
              key={key}
              label={label}
              systemImage={image}
              role={role}
              modifiers={modifiers}
              onPress={() => pick(action)}
            />
          );
        })}
      </Section>
    );
  });
}

export function menuTree(
  props: MenuProps,
  NativeThemeHost: typeof ThemeHost,
  DrawnMenu: typeof AndroidMenu,
) {
  // The system's menu opens on a tap only, not on a long press.
  if (props.shouldOpenOnLongPress || !systemMenuShows(props.actions)) {
    return <DrawnMenu {...props} />;
  }
  const trigger = extractTriggerAccessibility(props.children);
  // The system host takes one style object, while the trigger accepts nested view styles.
  const style = {
    ...(props.fill ? { alignSelf: "stretch" } : null),
    ...StyleSheet.flatten(props.style),
  } as ComponentProps<typeof NativeThemeHost>["style"];
  const pick = (action: MenuAction) => {
    if (action.id === undefined) return;
    props.onPressAction?.({ nativeEvent: { event: action.id } } as Parameters<
      NonNullable<MenuProps["onPressAction"]>
    >[0]);
  };
  return (
    <NativeThemeHost
      matchContents={props.fill ? { horizontal: false, vertical: true } : true}
      style={style}
    >
      <SwiftMenu
        label={props.accessibilityLabel ?? trigger.accessibilityLabel ?? props.title ?? ""}
        modifiers={[disabledWhen(trigger.accessibilityState?.disabled === true)]}
      >
        <SwiftMenu.Label>
          <BakeView style={props.fill ? COLUMN : AS_WIDE_AS_THE_TRIGGER}>{props.children}</BakeView>
        </SwiftMenu.Label>
        {lines(props.actions, pick, props.title)}
      </SwiftMenu>
    </NativeThemeHost>
  );
}
