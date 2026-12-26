import * as Haptics from "../../platform/haptics";
import { cloneElement, isValidElement, useState, type ReactElement } from "react";
import type { PressableProps } from "../../platform/views";

import { PressTrack } from "../../lib/pressTrack";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import type { MenuProps } from "./Menu.types";

export function Menu(props: MenuProps) {
  const [track] = useState(() => new PressTrack());
  if (props.shouldOpenOnLongPress && isValidElement(props.children)) {
    const child = props.children as ReactElement<
      Pick<PressableProps, "onLongPress" | "onPointerDown" | "onPointerUp" | "onPress">
    >;
    return (
      <AndroidAnchoredMenu
        actions={props.actions}
        className={props.className}
        title={props.title}
        style={props.style}
        onPressAction={props.onPressAction}
      >
        {(open) => {
          const { onPointerDown, onPointerUp, onPress } = child.props;
          const openFromHold = () => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            open();
          };
          return cloneElement(child, {
            onLongPress: openFromHold,
            onPointerDown: (event) => {
              // A mouse's right button makes no press and no hold: it asks for the menu itself.
              if (event.button === 2) {
                open();
                return;
              }
              track.onPointerDown(event);
              onPointerDown?.(event);
            },
            onPointerUp: (event) => {
              track.onPointerUp(event);
              onPointerUp?.(event);
            },
            onPress: (event) => {
              if (track.take().held) openFromHold();
              else onPress?.(event);
            },
          });
        }}
      </AndroidAnchoredMenu>
    );
  }
  return (
    <AndroidAnchoredMenu
      actions={props.actions}
      accessibilityLabel={props.accessibilityLabel}
      className={props.className}
      title={props.title}
      style={props.style}
      onPressAction={props.onPressAction}
    >
      {props.children}
    </AndroidAnchoredMenu>
  );
}
