// Material 3 controls of the Android look, drawn with BakeNative's primitives. The names and props
// are the ones the *.android.tsx files already use. Sizes come from the Material 3 specification.
import {
  Children,
  createContext,
  isValidElement,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  useWindowDimensions,
  type ViewRef,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "@bake-native/react";
import { I18nManager } from "./react-native-gaps";
import { InlineDateTimePicker } from "./date-time-picker";
import { parseComposeInitialDate, toComposeSelectedDate } from "./date-time-picker-logic";
import { KeyboardAvoidingView } from "./keyboard";
import Animated, { springTiming, useAnimatedStyle, useSharedValue, withTiming } from "./reanimated";
import { Modal, Pressable, ScrollView, Text as BaseText, TextInput, View } from "./views";
import { deriveDropdownLeft, deriveMenuVerticalPlacement } from "../lib/menu-placement";
import { MOBILE_FONT_FAMILIES } from "../lib/fontFamilies";
import { applyModifiers, type Modifier } from "./compose-modifiers";
import { LOADING_SIZE, loadingFrame, loadingPath } from "./loading-shape";
import { Modal as MovingModal } from "./modal";
import { hostClock } from "./motion-values";
import {
  dialogWidth,
  elevationShadow,
  interactiveMargin,
  menuOrigin,
  sliderTicks,
} from "./compose-metrics";

type Color = string | undefined;
interface Common {
  readonly modifiers?: readonly Modifier[];
  readonly children?: ReactNode;
}

const ContentColor = createContext<Color>(undefined);
/** What a field's label stands on, over the field's edge. */
const SurfaceColor = createContext<Color>(undefined);
/** Compose writes in the system's face, not in the font the app is set to. */
export const FACE = { fontFamily: MOBILE_FONT_FAMILIES.system.regular };
/** The height of a line of Roboto, by its ascent and descent. */
const ROBOTO_LINE = 1.172;
/** The part of Material's type scale that the texts here do not give themselves. */
const TRACKING: Readonly<Record<string, number>> = { bodyLarge: 0.5, bodySmall: 0.4 };
/** How far above the lower edge of the window the middle of a floating button stands, about. */
const FAB_ABOVE = 100;

/** The slots of a control are marker elements: `<TopAppBar.Title>`. */
function slot(children: ReactNode, type: unknown): ReactNode {
  const found = Children.toArray(children).find(
    (child) => isValidElement(child) && child.type === type,
  );
  return found ? (found as ReactElement<{ children?: ReactNode }>).props.children : null;
}
const marker = () =>
  function Slot(_props: { readonly children?: ReactNode }): ReactNode {
    return null;
  };

// ─── Hosts and layout ──────────────────────────────────────────────────

export interface HostProps {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly matchContents?: boolean | { vertical?: boolean; horizontal?: boolean };
  readonly ignoreSafeAreaKeyboardInsets?: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly colorOverrides?: unknown;
}

export function Host(props: HostProps) {
  return <View style={[{ flexShrink: 0 }, props.style]}>{props.children}</View>;
}

export function RNHostView(props: Common & Pick<HostProps, "matchContents">) {
  const { style } = applyModifiers(props.modifiers);
  return <View style={style}>{props.children}</View>;
}

const ALIGN = {
  start: "flex-start",
  top: "flex-start",
  center: "center",
  end: "flex-end",
  bottom: "flex-end",
} as const;
const JUSTIFY = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  spaceEvenly: "space-evenly",
  spaceBetween: "space-between",
} as const;
type Arrangement = keyof typeof JUSTIFY | { readonly spacedBy: number };
const arrange = (value: Arrangement | undefined): ViewStyle =>
  value === undefined
    ? {}
    : typeof value === "string"
      ? { justifyContent: JUSTIFY[value] }
      : { gap: value.spacedBy };

export function Row(
  props: Common & {
    readonly verticalAlignment?: "top" | "center" | "bottom";
    readonly horizontalArrangement?: Arrangement;
  },
) {
  const { style, testID } = applyModifiers(props.modifiers);
  return (
    <View
      {...(testID && { testID })}
      style={[
        { flexDirection: "row", alignItems: ALIGN[props.verticalAlignment ?? "top"] },
        arrange(props.horizontalArrangement),
        style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function FlowRow(props: Common) {
  const { style } = applyModifiers(props.modifiers);
  return <View style={[{ flexDirection: "row", flexWrap: "wrap" }, style]}>{props.children}</View>;
}

export function Column(
  props: Common & {
    readonly horizontalAlignment?: "start" | "center" | "end";
    readonly verticalArrangement?: Arrangement;
  },
) {
  const { style, scroll } = applyModifiers(props.modifiers);
  const layout: ViewStyle = {
    alignItems: ALIGN[props.horizontalAlignment ?? "start"],
    ...arrange(props.verticalArrangement),
  };
  if (scroll)
    return (
      <ScrollView style={[{ flexShrink: 1 }, style]} contentContainerStyle={layout}>
        {props.children}
      </ScrollView>
    );
  return <View style={[{ flexShrink: 1, minWidth: 0 }, layout, style]}>{props.children}</View>;
}

const BOX_ALIGN: Record<string, ViewStyle> = {
  center: { alignItems: "center", justifyContent: "center" },
  centerEnd: { alignItems: "flex-end", justifyContent: "center" },
};
export function Box(props: Common & { readonly contentAlignment?: "center" | "centerEnd" }) {
  const { style } = applyModifiers(props.modifiers);
  return (
    <View style={[props.contentAlignment ? BOX_ALIGN[props.contentAlignment] : undefined, style]}>
      {props.children}
    </View>
  );
}

// ─── Text and icons ────────────────────────────────────────────────────

/**
 * Compose cuts what a line height adds above the first line and below the last one, unless the style
 * comes from Material's type scale. The lines themselves keep their distance.
 */
function trimmed({ fontSize, lineHeight }: TextStyle): ViewStyle | undefined {
  if (typeof fontSize !== "number" || typeof lineHeight !== "number") return undefined;
  return { marginVertical: Math.min(0, (fontSize * ROBOTO_LINE - lineHeight) / 2) };
}

export function Text(props: {
  readonly children?: ReactNode;
  readonly color?: Color;
  readonly maxLines?: number;
  readonly overflow?: "ellipsis";
  readonly style?: TextStyle;
  /** A role of Material 3, whose letter spacing the text takes. */
  readonly typography?: string;
  readonly modifiers?: readonly Modifier[];
}) {
  const inherited = use(ContentColor);
  const { style: layout, scroll, testID } = applyModifiers(props.modifiers);
  const { typography, style = {} } = props;
  const letterSpacing = typography === undefined ? undefined : TRACKING[typography];
  const color = props.color ?? inherited;
  const text = (
    <BaseText
      {...(testID && { testID })}
      {...(props.maxLines !== undefined && { numberOfLines: props.maxLines })}
      style={[
        FACE,
        letterSpacing === undefined ? undefined : { letterSpacing },
        color ? { color } : undefined,
        typography === undefined ? trimmed(style) : undefined,
        style,
        layout,
      ]}
    >
      {props.children}
    </BaseText>
  );
  return scroll ? <ScrollView style={{ flexShrink: 1 }}>{text}</ScrollView> : text;
}

/** An Android vector drawable; bake.config.ts turns the .xml file into this. */
export interface VectorDrawable {
  readonly viewBox: string;
  readonly paths: readonly { readonly d: string; readonly evenOdd: boolean }[];
}

export function Icon(props: {
  readonly source: VectorDrawable;
  readonly size?: number;
  readonly tint?: Color;
  readonly modifiers?: readonly Modifier[];
}) {
  const inherited = use(ContentColor);
  const size = props.size ?? 24;
  const { style } = applyModifiers(props.modifiers);
  const fill = props.tint ?? inherited ?? "#000000";
  return (
    <View aria-hidden style={[{ width: size, height: size }, style]}>
      <svg width={size} height={size} viewBox={props.source.viewBox}>
        {props.source.paths.map((path) => (
          <path
            key={path.d}
            d={path.d}
            fill={fill}
            fillRule={path.evenOdd ? "evenodd" : "nonzero"}
          />
        ))}
      </svg>
    </View>
  );
}

// ─── Buttons ───────────────────────────────────────────────────────────

export interface ButtonColors {
  readonly containerColor?: Color;
  readonly contentColor?: Color;
  readonly disabledContainerColor?: Color;
  readonly disabledContentColor?: Color;
}
interface ButtonProps extends Common {
  readonly enabled?: boolean;
  readonly onClick?: (() => void) | undefined;
  readonly colors?: ButtonColors | undefined;
}

const PRESSED = "active:opacity-80";

function Touch(
  props: ButtonProps & {
    readonly base: ViewStyle;
    readonly className?: string;
    readonly role?: "button" | "menuitem";
  },
) {
  const { style, label, testID, onSize } = applyModifiers(props.modifiers);
  const enabled = props.enabled ?? true;
  const { colors } = props;
  const background = enabled
    ? colors?.containerColor
    : (colors?.disabledContainerColor ?? colors?.containerColor);
  const content = enabled
    ? colors?.contentColor
    : (colors?.disabledContentColor ?? colors?.contentColor);
  const inherited = use(ContentColor);
  return (
    <Pressable
      accessibilityRole={props.role ?? "button"}
      {...(label !== undefined && { accessibilityLabel: label })}
      {...(testID && { testID })}
      {...(onSize && {
        onLayout: (event: { nativeEvent: { layout: { width: number; height: number } } }) =>
          onSize(event.nativeEvent.layout),
      })}
      disabled={!enabled}
      onPress={() => props.onClick?.()}
      className={props.className ? `${PRESSED} ${props.className}` : PRESSED}
      style={[
        props.base,
        props.role === "menuitem" ? undefined : interactiveMargin({ ...props.base, ...style }),
        background ? { backgroundColor: background } : undefined,
        style,
      ]}
    >
      <ContentColor value={content ?? inherited}>{props.children}</ContentColor>
    </Pressable>
  );
}

const button = (paddingHorizontal: number, extra?: ViewStyle): ViewStyle => ({
  minHeight: 40,
  minWidth: 58,
  paddingHorizontal,
  paddingVertical: 8,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  ...extra,
});

export const Button = (props: ButtonProps) => (
  <Touch {...props} className="rounded-full" base={button(24)} />
);
export const FilledTonalButton = Button;
export const TextButton = (props: ButtonProps) => (
  <Touch {...props} className="rounded-full" base={button(12)} />
);
export const OutlinedButton = (props: ButtonProps) => (
  <Touch
    {...props}
    className="rounded-full"
    base={button(24, {
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "rgba(128, 128, 128, 0.5)",
    })}
  />
);

const ICON_BUTTON: ViewStyle = {
  width: 40,
  height: 40,
  borderRadius: 999,
  alignItems: "center",
  justifyContent: "center",
};
export const IconButton = (props: ButtonProps) => <Touch {...props} base={ICON_BUTTON} />;
export const FilledIconButton = IconButton;
export const FilledTonalIconButton = IconButton;

interface FabProps extends Common {
  readonly containerColor?: Color;
  readonly onClick?: () => void;
  readonly expanded?: boolean | undefined;
}
const FabIcon = marker();
const FabText = marker();
function fab(radius: number) {
  return Object.assign(
    function Fab({ containerColor, onClick, expanded, modifiers, children }: FabProps) {
      const text = expanded === false ? null : slot(children, FabText);
      const window = useWindowDimensions();
      return (
        <Touch
          {...(modifiers && { modifiers })}
          onClick={onClick}
          colors={{ containerColor }}
          className={text ? "ps-[16px] pe-[20px] gap-[12px]" : ""}
          base={{
            borderRadius: radius,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: elevationShadow(6, window.height - FAB_ABOVE, window),
          }}
        >
          {slot(children, FabIcon)}
          {text}
        </Touch>
      );
    },
    { Icon: FabIcon, Text: FabText },
  );
}
export const FloatingActionButton = fab(16);
export const LargeFloatingActionButton = fab(28);
export const ExtendedFloatingActionButton = fab(16);

const Leading = marker();
const Trailing = marker();
export const SplitButtonLayout = Object.assign(
  function SplitButtonLayout(props: Common) {
    const { style } = applyModifiers(props.modifiers);
    return (
      <View style={[{ flexDirection: "row", gap: 2 }, style]}>
        <View style={{ flex: 1 }}>{slot(props.children, Leading)}</View>
        {slot(props.children, Trailing)}
      </View>
    );
  },
  { LeadingButton: Leading, TrailingButton: Trailing },
);
export const SplitButtonLeadingButton = (props: ButtonProps) => (
  <Touch
    {...props}
    className="rounded-s-full rounded-e-[4px] ps-[16px] pe-[12px]"
    base={{ ...button(0), paddingHorizontal: undefined }}
  />
);
export function SplitButtonTrailingButton({
  checked,
  onCheckedChange,
  ...props
}: ButtonProps & {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Touch
      {...props}
      onClick={() => onCheckedChange(!checked)}
      className="rounded-s-[4px] rounded-e-full"
      base={button(12, { minWidth: 48 })}
    />
  );
}

// ─── Bars and surfaces ─────────────────────────────────────────────────

const Title = marker();
const NavigationIcon = marker();
const Actions = marker();
export const TopAppBar = Object.assign(
  function TopAppBar(
    props: Common & {
      readonly windowInsets?: object;
      readonly colors?: {
        readonly containerColor?: Color;
        readonly titleContentColor?: Color;
        readonly navigationIconContentColor?: Color;
        readonly actionIconContentColor?: Color;
      };
    },
  ) {
    const { style } = applyModifiers(props.modifiers);
    const navigation = slot(props.children, NavigationIcon);
    return (
      <View
        style={[
          {
            height: 64,
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 4,
            backgroundColor: props.colors?.containerColor,
          },
          style,
        ]}
      >
        {navigation}
        <ContentColor value={props.colors?.titleContentColor}>
          {/* Material's title: 4 beyond the buttons, 16 from an edge without one. */}
          <View
            className={navigation ? undefined : "ms-[8px]"}
            style={{ flex: 1, minWidth: 0, paddingHorizontal: 4 }}
          >
            {slot(props.children, Title)}
          </View>
        </ContentColor>
        <ContentColor value={props.colors?.actionIconContentColor}>
          <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>
            {slot(props.children, Actions)}
          </View>
        </ContentColor>
      </View>
    );
  },
  { Title, NavigationIcon, Actions },
);

export function HorizontalFloatingToolbar(
  props: Common & {
    readonly colors?: { toolbarContainerColor?: Color; toolbarContentColor?: Color };
  },
) {
  return (
    <ContentColor value={props.colors?.toolbarContentColor}>
      <View
        style={{
          minHeight: 64,
          borderRadius: 999,
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: props.colors?.toolbarContainerColor,
        }}
      >
        {props.children}
      </View>
    </ContentColor>
  );
}

export const Shape = {
  RoundedCorner: (shape: {
    readonly cornerRadii: {
      topStart: number;
      topEnd: number;
      bottomStart: number;
      bottomEnd: number;
    };
  }): ViewStyle => ({
    [!I18nManager.isRTL ? "borderTopLeftRadius" : "borderTopRightRadius"]:
      shape.cornerRadii.topStart,
    [!I18nManager.isRTL ? "borderTopRightRadius" : "borderTopLeftRadius"]: shape.cornerRadii.topEnd,
    [!I18nManager.isRTL ? "borderBottomLeftRadius" : "borderBottomRightRadius"]:
      shape.cornerRadii.bottomStart,
    [!I18nManager.isRTL ? "borderBottomRightRadius" : "borderBottomLeftRadius"]:
      shape.cornerRadii.bottomEnd,
  }),
};

export function Surface(
  props: Common & {
    readonly color?: Color;
    readonly contentColor?: Color;
    readonly shape?: ViewStyle;
  },
) {
  return (
    <ContentColor value={props.contentColor}>
      <View
        style={[{ backgroundColor: props.color, overflow: "hidden", flexShrink: 1 }, props.shape]}
      >
        {props.children}
      </View>
    </ContentColor>
  );
}

// ─── Menus and dialogs ─────────────────────────────────────────────────

const ItemText = marker();
const LeadingIcon = marker();
const TrailingIcon = marker();
export const DropdownMenuItem = Object.assign(
  function DropdownMenuItem(props: ButtonProps) {
    const leading = slot(props.children, LeadingIcon);
    const trailing = slot(props.children, TrailingIcon);
    return (
      <Touch
        {...props}
        role="menuitem"
        base={{
          minHeight: 48,
          paddingHorizontal: 12,
          gap: 12,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        {leading ? <View style={{ minWidth: 24 }}>{leading}</View> : null}
        <View style={{ flex: 1, minWidth: 0 }}>{slot(props.children, ItemText)}</View>
        {trailing ? <View style={{ minWidth: 24 }}>{trailing}</View> : null}
      </Touch>
    );
  },
  { Text: ItemText, LeadingIcon, TrailingIcon },
);

const Trigger = marker();
const Items = marker();
interface Anchor {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export const DropdownMenu = Object.assign(
  function DropdownMenu(
    props: Common & {
      readonly expanded: boolean;
      readonly onDismissRequest: () => void;
      readonly color?: Color;
      readonly menuWidth: number;
      /** The frame in the window to open beside, in place of the one of a `Trigger`. */
      readonly anchor?: Anchor;
    },
  ) {
    const anchorRef = useRef<ViewRef | null>(null);
    const [measured, setMeasured] = useState<Anchor | null>(null);
    const anchor = props.anchor ?? measured;
    const window = useWindowDimensions();
    const measure = () =>
      anchorRef.current?.measureInWindow((x, y, width, height) =>
        setMeasured({ x, y, width, height }),
      );
    if (!props.expanded && measured !== null) setMeasured(null);
    return (
      <>
        {props.anchor ? null : (
          <View ref={anchorRef} onLayout={props.expanded ? measure : undefined}>
            {slot(props.children, Trigger)}
          </View>
        )}
        {props.expanded ? (
          <Modal transparent visible onRequestClose={props.onDismissRequest} onShow={measure}>
            <Pressable
              accessible={false}
              style={{ position: "absolute", inset: 0 }}
              onPress={props.onDismissRequest}
            />
            {anchor ? (
              <MenuSurface
                anchor={anchor}
                window={window}
                width={props.menuWidth}
                color={props.color}
              >
                {slot(props.children, Items)}
              </MenuSurface>
            ) : null}
          </Modal>
        ) : null}
      </>
    );
  },
  { Trigger, Items },
);

const MENU_SCALE = springTiming(1400, 0.9);
const MENU_FADE = springTiming(3800, 1);

function MenuSurface(props: {
  readonly anchor: Anchor;
  readonly window: { width: number; height: number };
  readonly width: number;
  readonly color?: Color;
  readonly children: ReactNode;
}) {
  const { anchor, window } = props;
  const left = deriveDropdownLeft({
    anchorX: anchor.x,
    anchorWidth: anchor.width,
    menuWidth: props.width,
    windowWidth: window.width,
  });
  const vertical = deriveMenuVerticalPlacement({
    anchorY: anchor.y,
    anchorHeight: anchor.height,
    overlayHeight: window.height,
    keyboardInset: 0,
    gap: 0,
    margin: 8,
    minHeight: 110,
  });
  // A menu grows out of the control that opened it.
  const origin = menuOrigin(anchor, left, props.width);
  const scale = useSharedValue(0.8);
  const alpha = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- start the host menu animation when its view mounts
  useLayoutEffect(() => {
    scale.set(withTiming(1, MENU_SCALE));
    alpha.set(withTiming(1, MENU_FADE));
  }, [alpha, scale]);
  const opening = useAnimatedStyle(() => ({
    opacity: alpha.value,
    transform: [{ scale: scale.value }],
  }));
  return (
    <Animated.View
      accessibilityRole="menu"
      style={[
        {
          position: "absolute",
          left,
          ...vertical,
          transformOrigin: `${origin * 100}% ${"top" in vertical ? 0 : 100}%`,
          minWidth: 112,
          borderRadius: 4,
          overflow: "hidden",
          backgroundColor: props.color,
          boxShadow: elevationShadow(3, anchor.y + anchor.height, window),
        },
        opening,
      ]}
    >
      <ScrollView
        contentContainerStyle={{ paddingVertical: 8 }}
        style={{ flexShrink: 1 }}
        showsVerticalScrollIndicator={false}
      >
        {props.children}
      </ScrollView>
    </Animated.View>
  );
}

interface DialogProps extends Common {
  readonly onDismissRequest: () => void;
  readonly properties?: {
    readonly dismissOnBackPress?: boolean;
    readonly dismissOnClickOutside?: boolean;
    readonly usePlatformDefaultWidth?: boolean;
  };
}

export function BasicAlertDialog(props: DialogProps) {
  const { style } = applyModifiers(props.modifiers);
  const { dismissOnBackPress = true, dismissOnClickOutside = true } = props.properties ?? {};
  return (
    // The motion of a dialog's window belongs to the phone's theme; this is the one of React Native.
    <MovingModal
      transparent
      visible
      animationType="fade"
      onRequestClose={() => {
        if (dismissOnBackPress) props.onDismissRequest();
      }}
    >
      <KeyboardAvoidingView
        style={{
          position: "absolute",
          inset: 0,
          alignItems: "center",
          justifyContent: "center",
          paddingVertical: 24,
          // A dialog is a window of its own, so Android's theme makes the page dark, not Material.
          backgroundColor: "rgba(0, 0, 0, 0.6)",
        }}
      >
        <Pressable
          accessible={false}
          style={{ position: "absolute", inset: 0 }}
          onPress={() => {
            if (dismissOnClickOutside) props.onDismissRequest();
          }}
        />
        <View style={[{ maxWidth: "100%", maxHeight: "100%", flexShrink: 1 }, style]}>
          {props.children}
        </View>
      </KeyboardAvoidingView>
    </MovingModal>
  );
}

const DialogTitle = marker();
const DialogText = marker();
const DismissButton = marker();
const ConfirmButton = marker();
export const AlertDialog = Object.assign(
  function AlertDialog(
    props: DialogProps & {
      readonly tonalElevation?: number;
      readonly colors?: {
        readonly containerColor?: Color;
        readonly titleContentColor?: Color;
        readonly textContentColor?: Color;
      };
    },
  ) {
    const width = dialogWidth(useWindowDimensions());
    const text = slot(props.children, DialogText);
    const dismiss = slot(props.children, DismissButton);
    const confirm = slot(props.children, ConfirmButton);
    return (
      <BasicAlertDialog
        onDismissRequest={props.onDismissRequest}
        {...(props.properties && { properties: props.properties })}
        modifiers={[{ style: { width } }]}
      >
        <View
          accessibilityRole="alertdialog"
          style={{
            flexShrink: 1,
            alignSelf: "center",
            minWidth: 280,
            maxWidth: "100%",
            borderRadius: 28,
            padding: 24,
            backgroundColor: props.colors?.containerColor,
          }}
        >
          <ContentColor value={props.colors?.titleContentColor}>
            {slot(props.children, DialogTitle)}
          </ContentColor>
          {text ? (
            <SurfaceColor value={props.colors?.containerColor}>
              <ContentColor value={props.colors?.textContentColor}>
                <View style={{ flexShrink: 1, minHeight: 0, marginTop: 16 }}>{text}</View>
              </ContentColor>
            </SurfaceColor>
          ) : null}
          <View
            style={{
              marginTop: 24,
              columnGap: 8,
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              flexShrink: 0,
            }}
          >
            {dismiss}
            {confirm}
          </View>
        </View>
      </BasicAlertDialog>
    );
  },
  { Title: DialogTitle, Text: DialogText, DismissButton, ConfirmButton },
);

/** A value the control writes without rendering its owner again. */
export interface NativeState<Value> {
  readonly get: () => Value;
  readonly set: (value: Value) => void;
}
export function useNativeState<Value>(initial: Value): NativeState<Value> {
  return useState(() => {
    let current = initial;
    return {
      get: () => current,
      set: (value: Value) => {
        current = value;
      },
    };
  })[0];
}

const Label = marker();
const Placeholder = marker();
const plainText = (node: ReactNode): string =>
  typeof node === "string"
    ? node
    : Children.toArray(node)
        .map((child) =>
          isValidElement<{ children?: ReactNode }>(child)
            ? plainText(child.props.children)
            : String(child),
        )
        .join("");
export const OutlinedTextField = Object.assign(
  function OutlinedTextField(props: {
    readonly children?: ReactNode;
    readonly autoFocus?: boolean;
    readonly singleLine?: boolean;
    readonly value: NativeState<string>;
    readonly selection?: NativeState<{ start: number; end: number }>;
    readonly textStyle?: TextStyle;
    readonly keyboardOptions?: { readonly imeAction?: "done" };
    readonly keyboardActions?: { readonly onDone?: () => void };
    readonly colors?: {
      readonly focusedTextColor?: Color;
      readonly unfocusedTextColor?: Color;
      readonly focusedIndicatorColor?: Color;
      readonly unfocusedIndicatorColor?: Color;
      readonly cursorColor?: Color;
    };
  }) {
    const [focused, setFocused] = useState(props.autoFocus ?? false);
    const [value, setValue] = useState(props.value.get);
    const labelText = slot(props.children, Label);
    const label = plainText(labelText);
    const surface = use(SurfaceColor);
    const floats = focused || value !== "";
    return (
      <View
        style={{
          alignSelf: "stretch",
          marginTop: 8,
          width: 280,
          maxWidth: "100%",
          minHeight: 56,
          borderRadius: 4,
          borderStyle: "solid",
          borderWidth: focused ? 2 : 1,
          borderColor: focused
            ? props.colors?.focusedIndicatorColor
            : props.colors?.unfocusedIndicatorColor,
          justifyContent: "center",
        }}
      >
        {labelText === null ? null : (
          <View
            aria-hidden
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 12,
              paddingHorizontal: 4,
              zIndex: 1,
              ...(floats ? { top: -10, backgroundColor: surface } : { top: 0, bottom: 0 }),
              justifyContent: "center",
            }}
          >
            <ContentColor
              value={
                focused ? props.colors?.focusedIndicatorColor : props.colors?.unfocusedTextColor
              }
            >
              {labelText}
            </ContentColor>
          </View>
        )}
        <TextInput
          accessibilityLabel={label}
          autoFocus={props.autoFocus}
          selectTextOnFocus
          multiline={!props.singleLine}
          value={value}
          placeholder={(focused && plainText(slot(props.children, Placeholder))) || undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={(next) => {
            props.value.set(next);
            setValue(next);
          }}
          onSubmitEditing={() => props.keyboardActions?.onDone?.()}
          returnKeyType={props.keyboardOptions?.imeAction ?? "done"}
          style={[
            FACE,
            {
              padding: focused ? 14 : 15,
              borderWidth: 0,
              backgroundColor: "transparent",
              color: focused ? props.colors?.focusedTextColor : props.colors?.unfocusedTextColor,
            },
            props.textStyle,
          ]}
        />
      </View>
    );
  },
  { Label, Placeholder },
);

// ─── Progress, switch, slider ──────────────────────────────────────────

/** Material's loading indicator: a shape that turns, and becomes the next of seven every 650 ms. */
export function LoadingIndicator(props: Common & { readonly color?: Color }) {
  const inherited = use(ContentColor);
  const { style } = applyModifiers(props.modifiers);
  const [shape, setShape] = useState(() => loadingPath(loadingFrame(0)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to host frames for the lifetime of the indicator
  useEffect(() => {
    if (hostClock.reducedMotion()) return;
    const start = hostClock.now();
    let cancel: () => void;
    const step = () => {
      const frame = loadingFrame(hostClock.now() - start);
      setShape(loadingPath(frame));
      if (frame.rest === 0) {
        cancel = hostClock.frame(step);
      } else {
        const timer = setTimeout(step, frame.rest);
        cancel = () => clearTimeout(timer);
      }
    };
    step();
    return () => cancel();
  }, []);
  return (
    <View
      className="animate-[spin_4666ms_linear_infinite] motion-reduce:animate-none"
      style={[{ width: LOADING_SIZE, height: LOADING_SIZE }, style]}
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${LOADING_SIZE} ${LOADING_SIZE}`}>
        <path d={shape} fill={props.color ?? inherited ?? "#000000"} />
      </svg>
    </View>
  );
}

export function LinearProgressIndicator(
  props: Common & {
    readonly progress?: number | undefined;
    readonly color?: Color;
    readonly trackColor?: Color;
  },
) {
  const { style } = applyModifiers(props.modifiers);
  const fraction = Math.min(1, Math.max(0, props.progress ?? 0));
  const part: ViewStyle = { height: 4, borderRadius: 2 };
  if (props.progress === undefined)
    return (
      <View style={[part, { backgroundColor: props.trackColor, overflow: "hidden" }, style]}>
        <View
          className="material-progress"
          style={[part, { width: "40%", backgroundColor: props.color }]}
        />
      </View>
    );
  return (
    <View style={[{ flexDirection: "row", gap: fraction > 0 && fraction < 1 ? 4 : 0 }, style]}>
      <View style={[part, { flexGrow: fraction, flexBasis: 0, backgroundColor: props.color }]} />
      <View
        style={[part, { flexGrow: 1 - fraction, flexBasis: 0, backgroundColor: props.trackColor }]}
      />
      {/* Material marks the end of the way with a dot. */}
      <View
        style={{
          ...part,
          position: "absolute",
          ...(I18nManager.isRTL ? { left: 0 } : { right: 0 }),
          width: 4,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
}

export function Switch(props: {
  readonly value: boolean;
  readonly enabled?: boolean;
  readonly colors: Readonly<Record<string, Color>>;
}) {
  const { value, colors } = props;
  return (
    <View style={{ width: 52, height: 48, justifyContent: "center" }}>
      <View
        style={{
          width: 52,
          height: 32,
          borderRadius: 16,
          borderWidth: 2,
          borderStyle: "solid",
          justifyContent: "center",
          backgroundColor: value ? colors.checkedTrackColor : colors.uncheckedTrackColor,
          borderColor: value ? colors.checkedBorderColor : colors.uncheckedBorderColor,
        }}
      >
        <View
          // 24 wide when on, 16 when off: a transform, because a native target eases no margin or width.
          className={`ms-[2px] transition-[transform] duration-150 ${value ? "[transform:translateX(20px)_scale(1)] rtl:[transform:translateX(-20px)_scale(1)]" : "[transform:translateX(0px)_scale(0.6667)]"}`}
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: value ? colors.checkedThumbColor : colors.uncheckedThumbColor,
          }}
        />
      </View>
    </View>
  );
}

export function Slider(
  props: Common & {
    readonly min: number;
    readonly max: number;
    readonly value: number;
    readonly steps: number;
    readonly enabled?: boolean;
    readonly colors?: {
      thumbColor?: Color;
      activeTrackColor?: Color;
      inactiveTrackColor?: Color;
    };
    readonly onValueChange?: (value: number) => void;
    readonly onValueChangeFinished?: () => void;
  },
) {
  const [dragged, setDragged] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const track = useRef<ViewRef | null>(null);
  const range = props.max - props.min;
  const at = (offset: number) => {
    const steps = props.steps + 1;
    const fraction = Math.min(1, Math.max(0, offset / Math.max(1, width)));
    return props.min + (Math.round(fraction * steps) / steps) * range;
  };
  const move = (clientX: number) =>
    track.current?.measureInWindow((x) => {
      const value = at(clientX - x);
      setDragged(value);
      props.onValueChange?.(value);
    });
  const finish = () => {
    if (dragged === null) return;
    setDragged(null);
    props.onValueChangeFinished?.();
  };
  const fraction = range > 0 ? ((dragged ?? props.value) - props.min) / range : 0;
  const { style } = applyModifiers(props.modifiers);
  const thumbWidth = dragged === null ? 4 : 2;
  return (
    <View
      ref={track}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onPointerDown={(event) => {
        if (props.enabled === false) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event.clientX);
      }}
      onPointerMove={(event) => {
        if (dragged !== null) move(event.clientX);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      style={[{ height: 48, flexDirection: "row", alignItems: "center", gap: 6 }, style]}
    >
      {fraction > 0 ? (
        <View
          className="rounded-s-[8px] rounded-e-[2px]"
          style={{
            height: 16,
            flexGrow: fraction,
            flexBasis: 0,
            backgroundColor: props.colors?.activeTrackColor,
          }}
        />
      ) : null}
      <View
        style={{
          width: thumbWidth,
          height: 44,
          borderRadius: 2,
          backgroundColor: props.colors?.thumbColor,
        }}
      />
      {fraction < 1 ? (
        <View
          className="rounded-s-[2px] rounded-e-[8px]"
          style={{
            height: 16,
            flexGrow: 1 - fraction,
            flexBasis: 0,
            backgroundColor: props.colors?.inactiveTrackColor,
          }}
        />
      ) : null}
      {sliderTicks({ width, steps: props.steps, fraction }).map((tick) => (
        <View
          key={tick.center}
          pointerEvents="none"
          style={{
            position: "absolute",
            ...(I18nManager.isRTL ? { right: tick.center - 2 } : { left: tick.center - 2 }),
            top: 22,
            width: 4,
            height: 4,
            borderRadius: 2,
            backgroundColor: tick.active
              ? props.colors?.inactiveTrackColor
              : props.colors?.activeTrackColor,
          }}
        />
      ))}
    </View>
  );
}

export { getMaterialColors, isDynamicColorAvailable } from "./material-colors";

/** Material calendar and clock adapter over the shared inline date/time picker. */
export function DateTimePicker(props: {
  readonly initialDate: string | null;
  readonly displayedComponents: "date" | "hourAndMinute";
  readonly is24Hour?: boolean;
  readonly showVariantToggle?: boolean;
  readonly elementColors?: Readonly<Record<string, string>>;
  readonly onDateSelected: (date: Date | null) => void;
}) {
  const mode = props.displayedComponents === "date" ? "date" : "time";
  const instant = props.initialDate === null ? NaN : Date.parse(props.initialDate);
  const initial = mode === "date" ? Math.floor(instant / 86_400_000) : instant;
  const [synced, setSynced] = useState({ initial, mode });
  const [state, setState] = useState(() =>
    parseComposeInitialDate(props.initialDate, props.displayedComponents),
  );
  if (!Object.is(synced.initial, initial) || synced.mode !== mode) {
    setSynced({ initial, mode });
    setState(parseComposeInitialDate(props.initialDate, props.displayedComponents));
  }
  return (
    <InlineDateTimePicker
      mode={mode}
      selected={state.selected}
      viewDate={state.viewDate}
      is24Hour={props.is24Hour}
      elementColors={props.elementColors}
      onSelect={(picked) => {
        setState({ selected: picked, viewDate: picked });
        props.onDateSelected(toComposeSelectedDate(picked, props.displayedComponents));
      }}
    />
  );
}
