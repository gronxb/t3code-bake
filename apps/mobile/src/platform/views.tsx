// BakeNative's primitives with the props that upstream's screens write. Only props with a meaning
// here are read; what the engine cannot do is listed at `Ignored` and in the port's issue.
import type { ComposerTextPaste } from "../native/T3ComposerEditor.types";
import { BrowserImagePasteContext, listenForTextPaste } from "./browser-text-paste";
import {
  KeyboardController,
  Modal as HostModal,
  Pressable as HostPressable,
  ScrollView as HostScrollView,
  Text as HostText,
  TextInput as HostTextInput,
  View as HostView,
  type LayoutChangeEvent,
  type ModalProps as HostModalProps,
  type PressableProps as HostPressableProps,
  type PressableStateCallbackType,
  type ScrollViewHandle,
  type ScrollViewProps as HostScrollViewProps,
  type TextInputHandle,
  type TextInputProps as HostTextInputProps,
  type TextProps as HostTextProps,
  type ViewProps as HostViewProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
  useKeyboardState,
} from "@bake-native/react";
import {
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { browserSubmitProps } from "./browser-submit";
import { applyBrowserInputHints } from "./browser-input-hints";
import { useDragDismiss, useScrollGesture } from "./drag-dismiss";
import { target } from "./host-platform";
import type {
  AccessibilityActionEvent,
  AccessibilityActionInfo,
  Insets,
  NativeScrollEvent,
  NativeSyntheticEvent,
  TextLayoutEvent,
} from "./react-native-gaps";
import { PressClaimContext } from "./press-claim";
import { scrollEventOf } from "./scroll-event";
import { useResolveClassNames } from "./uniwind";
import { cn } from "../lib/cn";

type PointerEvents = "auto" | "none" | "box-none";

/** Props without an effect here. Each either has no meaning on these hosts or is an engine gap. */
interface Ignored {
  readonly collapsable?: boolean;
  readonly collapsableChildren?: boolean;
  readonly needsOffscreenAlphaCompositing?: boolean;
  readonly accessibilityViewIsModal?: boolean;
  // Engine gaps: actions by name for a screen reader, and a press area larger than the view.
  readonly accessibilityActions?: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
  readonly onAccessibilityEscape?: () => void;
  readonly hitSlop?: number | Insets | null;
}
interface Shared extends Ignored {
  readonly style?: StyleProp<ViewStyle>;
  readonly pointerEvents?: PointerEvents;
  readonly focusable?: boolean;
  readonly onTouchStart?: (event: any) => void;
  readonly onTouchMove?: (event: any) => void;
  readonly onTouchEnd?: (event: any) => void;
  readonly onTouchCancel?: (event: any) => void;
}

/** For a view that lets presses through to what is under it, while its children still take theirs. */
export const BOX_NONE = "box-none";

const withStyle = (style: any, added: object) =>
  typeof style === "function"
    ? (state: PressableStateCallbackType) => [style(state), added]
    : [style, added];

/** Splits upstream's props into the ones the host takes, and the style they add. */
function toHost<Props extends Shared>(props: Props, base = "box") {
  const {
    collapsable: _1,
    collapsableChildren: _2,
    needsOffscreenAlphaCompositing: _3,
    accessibilityViewIsModal,
    accessibilityActions: _4,
    onAccessibilityAction: _5,
    onAccessibilityEscape: _6,
    hitSlop: _7,
    pointerEvents,
    focusable,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel,
    ...rest
  } = props as Omit<Shared, "style"> & Record<string, any>;
  if (accessibilityViewIsModal) rest["aria-modal"] = true;
  if (focusable === false) rest.tabIndex = -1;
  if (onTouchStart) rest.onPointerDown ??= onTouchStart;
  if (onTouchMove) rest.onPointerMove ??= onTouchMove;
  if (onTouchEnd) rest.onPointerUp ??= onTouchEnd;
  if (onTouchCancel) rest.onPointerCancel ??= onTouchCancel;
  // UIKit's smooth corners have no CSS property that the engine reads, only this style.
  if (target === "ios" && rest.className?.includes("border-continuous"))
    rest.style = withStyle(rest.style, { borderCurve: "continuous" });
  rest.className = rest.className ? `${base} ${rest.className}` : base;
  // No CSS value says "not me, but my children", so that one is a class.
  if (pointerEvents === "box-none") rest.className = cn(rest.className, BOX_NONE);
  else if (pointerEvents !== undefined) rest.style = withStyle(rest.style, { pointerEvents });
  return rest as any;
}

export interface ViewProps extends Omit<HostViewProps, "style">, Shared {}
export function View(props: ViewProps) {
  return <HostView {...toHost(props)} />;
}

export interface PressableProps extends Omit<HostPressableProps, "style">, Omit<Shared, "style"> {
  readonly style?:
    | StyleProp<ViewStyle>
    | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>);
  readonly android_ripple?: unknown;
  readonly cancelable?: boolean;
  readonly unstable_pressDelay?: number;
}
const keepPress = (event: { stopPropagation(): void }) => event.stopPropagation();

/**
 * Of two press views, one inside the other, only the inner one hears a press, as the screens were
 * written for. A click alone would go up to the outer one as well. A press that became a drag is none.
 */
export function Pressable(props: PressableProps) {
  const {
    android_ripple: _1,
    cancelable: _2,
    unstable_pressDelay: _3,
    ...rest
  } = toHost(props as any) as any;
  const claim = useContext(PressClaimContext);
  const { onPress, onLongPress } = props;
  if (onPress) rest.onPress = (event: any) => void (claim?.taken || onPress(event));
  if (onLongPress) rest.onLongPress = (event: any) => void (claim?.taken || onLongPress(event));
  return <HostPressable onClick={keepPress} {...rest} />;
}

export interface TextProps extends Omit<HostTextProps, "style">, Omit<Shared, "style"> {
  readonly style?: StyleProp<TextStyle>;
  readonly selectable?: boolean;
  // Engine gaps: only the end of a line is cut, and a text tells neither its lines nor shrinks.
  readonly ellipsizeMode?: "head" | "middle" | "tail" | "clip";
  readonly onTextLayout?: (event: TextLayoutEvent) => void;
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
  readonly allowFontScaling?: boolean;
  readonly maxFontSizeMultiplier?: number;
  readonly selectionColorClassName?: string;
  readonly selectionColor?: string;
  readonly onLongPress?: (event: any) => void;
}
export function Text(props: TextProps) {
  const {
    selectable: _1,
    ellipsizeMode: _2,
    onTextLayout: _3,
    adjustsFontSizeToFit: _4,
    minimumFontScale: _5,
    allowFontScaling: _6,
    maxFontSizeMultiplier: _7,
    selectionColorClassName: _8,
    selectionColor: _9,
    onLongPress: _10,
    numberOfLines,
    ...rest
  } = toHost(props, props.numberOfLines === 1 ? "run one-line" : "run") as any;
  return <HostText {...rest} numberOfLines={numberOfLines === 1 ? undefined : numberOfLines} />;
}

export interface ScrollViewProps
  extends Omit<HostScrollViewProps, "onScroll" | "style" | "contentContainerStyle">, Shared {
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly contentContainerClassName?: string;
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScrollEndDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onMomentumScrollBegin?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onContentSizeChange?: (width: number, height: number) => void;
  readonly scrollEnabled?: boolean;
  readonly contentOffset?: { readonly x: number; readonly y: number };
  // Engine gap: pull to refresh. The other props below tune UIKit or have one value here.
  readonly refreshControl?: ReactNode;
  readonly keyboardShouldPersistTaps?: boolean | "always" | "never" | "handled";
  readonly keyboardDismissMode?: "none" | "on-drag" | "interactive";
  readonly contentInsetAdjustmentBehavior?: string;
  readonly contentInset?: Insets;
  readonly scrollIndicatorInsets?: Insets;
  readonly nestedScrollEnabled?: boolean;
  readonly bounces?: boolean;
  readonly alwaysBounceVertical?: boolean;
  readonly alwaysBounceHorizontal?: boolean;
  readonly directionalLockEnabled?: boolean;
  readonly automaticallyAdjustKeyboardInsets?: boolean;
  readonly automaticallyAdjustsScrollIndicatorInsets?: boolean;
  readonly scrollToOverflowEnabled?: boolean;
  readonly scrollsToTop?: boolean;
  readonly scrollEventThrottle?: number;
  readonly maintainVisibleContentPosition?: unknown;
  readonly overScrollMode?: string;
  readonly snapToInterval?: number;
  readonly decelerationRate?: unknown;
  readonly pagingEnabled?: boolean;
  readonly persistentScrollbar?: boolean;
}

const FILL = { flexGrow: 1 };

function Content({ horizontal, style, ...props }: ViewProps & { readonly horizontal?: boolean }) {
  return (
    <View
      {...props}
      style={[{ flexShrink: 0 }, horizontal ? { flexDirection: "row" } : undefined, style]}
    />
  );
}

export function ScrollView(props: ScrollViewProps) {
  const {
    ref,
    children,
    className,
    horizontal,
    contentContainerClassName,
    contentContainerStyle,
    onContentSizeChange,
    onScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onLayout,
    scrollEnabled,
    contentOffset,
    showsVerticalScrollIndicator,
    showsHorizontalScrollIndicator,
    keyboardDismissMode,
    accessibilityLabel,
    accessibilityRole,
    accessibilityLiveRegion,
    importantForAccessibility,
    accessibilityElementsHidden,
    testID,
  } = toHost(props, "box scroll") as any;
  const scroll = useRef<ScrollViewHandle>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the first place of the scroll view; the host has no prop for it
  useEffect(() => {
    if (contentOffset && (contentOffset.x || contentOffset.y))
      scroll.current?.scrollTo({ ...contentOffset, animated: false });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only the first place
  }, []);
  const drag = useDragDismiss(keyboardDismissMode);
  const { gesture, pointer } = useScrollGesture(
    onScrollBeginDrag,
    onScrollEndDrag,
    drag,
    horizontal,
    () => {
      const node = scroll.current?.getScrollableNode() as
        | { scrollTop?: number; scrollLeft?: number }
        | undefined;
      if (typeof (horizontal ? node?.scrollLeft : node?.scrollTop) !== "number") return undefined;
      return scrollEventOf({ currentTarget: node });
    },
  );
  useImperativeHandle(ref, (): ScrollViewHandle => {
    const readOffset = () => {
      if (target !== "web") return undefined;
      const node = scroll.current?.getScrollableNode() as
        | { scrollTop?: number; scrollLeft?: number }
        | undefined;
      const value = horizontal ? node?.scrollLeft : node?.scrollTop;
      return typeof value === "number" ? value : undefined;
    };
    const programmaticScroll = (run: () => void, destination?: number) =>
      gesture ? gesture.programmaticScroll(run, readOffset, destination) : run();
    return {
      getScrollableNode: () => scroll.current?.getScrollableNode(),
      scrollTo(options) {
        programmaticScroll(
          () => scroll.current?.scrollTo(options),
          options?.animated === false ? undefined : ((horizontal ? options?.x : options?.y) ?? 0),
        );
      },
      scrollToEnd(options) {
        programmaticScroll(
          () => scroll.current?.scrollToEnd(options),
          options?.animated === false ? undefined : Infinity,
        );
      },
    };
  }, [gesture, horizontal]);
  const report =
    onScroll || gesture || drag
      ? (event: unknown) => {
          drag?.scrolled();
          const translated = scrollEventOf(event);
          gesture?.scrolled(translated, onScrollBeginDrag);
          onScroll?.(translated);
        }
      : undefined;
  return (
    <HostScrollView
      ref={scroll}
      horizontal={horizontal}
      className={className}
      style={[
        props.style,
        scrollEnabled === false ? { overflow: "hidden" } : undefined,
        props.pointerEvents && props.pointerEvents !== "box-none"
          ? { pointerEvents: props.pointerEvents }
          : undefined,
      ]}
      contentContainerStyle={FILL}
      showsVerticalScrollIndicator={showsVerticalScrollIndicator}
      showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
      onScroll={report}
      onLayout={onLayout}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityRole}
      accessibilityLiveRegion={accessibilityLiveRegion}
      importantForAccessibility={importantForAccessibility}
      accessibilityElementsHidden={accessibilityElementsHidden}
      testID={testID}
    >
      <Content
        {...pointer}
        className={contentContainerClassName}
        horizontal={horizontal}
        style={contentContainerStyle}
        onLayout={
          onContentSizeChange
            ? ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
                onContentSizeChange(layout.width, layout.height)
            : undefined
        }
      >
        {children}
      </Content>
    </HostScrollView>
  );
}

export interface TextSelection {
  readonly start: number;
  readonly end: number;
}
export interface TextInputRef extends TextInputHandle {
  setSelection(start: number, end: number): void;
  isFocused(): boolean;
  clear(): void;
}
export interface TextInputProps
  extends
    Omit<HostTextInputProps, "ref" | "style" | "onSubmitEditing" | "onFocus" | "onBlur">,
    Omit<Shared, "style"> {
  readonly style?: StyleProp<TextStyle>;
  readonly ref?: Ref<TextInputRef>;
  readonly allowBrowserFilePaste?: boolean | undefined;
  readonly onBrowserImagePaste?: ((files: readonly Blob[]) => void) | undefined;
  readonly onBrowserTextPaste?: ((paste: ComposerTextPaste) => void) | undefined;
  readonly onSubmitEditing?: (event: NativeSyntheticEvent<{ readonly text: string }>) => void;
  readonly onEndEditing?: (event: NativeSyntheticEvent<{ readonly text: string }>) => void;
  readonly onFocus?: (event?: any) => void;
  readonly onBlur?: (event?: any) => void;
  readonly onContentSizeChange?: (
    event: NativeSyntheticEvent<{
      readonly contentSize: { readonly width: number; readonly height: number };
    }>,
  ) => void;
  readonly placeholderTextColorClassName?: string;
  // Engine gap: on a native host a text input neither tells nor takes its selection.
  readonly selection?: { readonly start: number; readonly end?: number };
  readonly onSelectionChange?: (
    event: NativeSyntheticEvent<{ readonly selection: TextSelection }>,
  ) => void;
  readonly selectTextOnFocus?: boolean;
  // The host has no colour setting for the caret, selection or handles.
  readonly selectionColor?: string;
  readonly selectionColorClassName?: string;
  readonly selectionHandleColorClassName?: string;
  readonly cursorColorClassName?: string;
  readonly spellCheck?: boolean;
  readonly autoComplete?: string;
  readonly textContentType?: string;
  readonly importantForAutofill?: string;
  readonly textAlignVertical?: "auto" | "top" | "center" | "bottom";
  readonly textAlign?: "left" | "center" | "right";
  readonly submitBehavior?: "submit" | "blurAndSubmit" | "newline";
  readonly blurOnSubmit?: boolean;
  readonly scrollEnabled?: boolean;
  readonly lineBreakModeIOS?: string;
  readonly clearButtonMode?: string;
  readonly allowFontScaling?: boolean;
  readonly maxFontSizeMultiplier?: number;
  readonly underlineColorAndroid?: string;
  readonly enterKeyHint?: string;
}

type BrowserInput = HTMLInputElement | HTMLTextAreaElement;
/** The element of a browser input, or null on a native host. */
const browserInput = (input: unknown): BrowserInput | null =>
  input !== null && typeof (input as BrowserInput)?.setSelectionRange === "function"
    ? (input as BrowserInput)
    : null;

export function TextInput(props: TextInputProps) {
  const inheritedImagePaste = useContext(BrowserImagePasteContext);
  const {
    ref,
    allowBrowserFilePaste = false,
    onBrowserImagePaste = inheritedImagePaste,
    onBrowserTextPaste,
    onEndEditing,
    onContentSizeChange: _1,
    placeholderTextColorClassName,
    placeholderTextColor,
    selection,
    onSelectionChange,
    selectTextOnFocus,
    selectionColor: _2,
    selectionColorClassName: _3,
    selectionHandleColorClassName: _4,
    cursorColorClassName: _5,
    spellCheck,
    autoComplete,
    textContentType: _8,
    importantForAutofill: _9,
    textAlignVertical: _10,
    textAlign,
    submitBehavior: _11,
    blurOnSubmit: _12,
    scrollEnabled: _13,
    lineBreakModeIOS: _14,
    clearButtonMode: _15,
    allowFontScaling: _16,
    maxFontSizeMultiplier: _17,
    underlineColorAndroid: _18,
    enterKeyHint,
    onFocus,
    onBlur,
    style: _20,
    ...rest
  } = toHost(props, "box field") as any;
  const input = useRef<TextInputHandle>(null);
  const { keyboardType, returnKeyType } = props;
  const focused = useRef(false);
  const pasteCount = useRef(0);
  const hasPaste = Boolean(onBrowserTextPaste || onBrowserImagePaste);
  const pasteHandlers = useRef({ onBrowserTextPaste, onBrowserImagePaste, allowBrowserFilePaste });
  const detachPaste = useRef<(() => void) | undefined>(undefined);
  const attachBrowserField = useCallback(
    (handle: TextInputHandle | null) => {
      detachPaste.current?.();
      detachPaste.current = undefined;
      input.current = handle;
      const field = browserInput(handle);
      if (!field) return;
      if (hasPaste) detachPaste.current = listenForTextPaste(field, pasteHandlers, pasteCount);
      focused.current = field.ownerDocument.activeElement === field;
      applyBrowserInputHints(field, {
        keyboardType,
        returnKeyType,
        enterKeyHint,
        autoComplete,
        spellCheck,
      });
    },
    [keyboardType, returnKeyType, enterKeyHint, autoComplete, spellCheck, hasPaste],
  );
  const uncontrolled = rest.value === undefined;
  // A blur handler can restore focus in the same render. Count each selection request.
  const [selectionRequest, requestSelection] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- select the committed DOM text after onFocus expands a host name to a full URL
  useLayoutEffect(() => {
    if (selectionRequest && focused.current) browserInput(input.current)?.select();
  }, [selectionRequest]);
  const selectionTarget = selectTextOnFocus ? (props.multiline ? "textarea" : "input") : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reattach mouse listeners when the host replaces an input with a textarea
  useLayoutEffect(() => {
    const field = selectionTarget && browserInput(input.current);
    if (!field) return;
    // WebKit collapses the focus selection on mouseup. Preserve it only for the
    // click that focused the field, and only if a drag hasn't changed the range.
    let entering = false;
    const down = (event: MouseEvent) => {
      entering = event.button === 0 && !focused.current;
    };
    const up = (event: MouseEvent) => {
      if (
        entering &&
        focused.current &&
        event.button === 0 &&
        field.selectionStart === 0 &&
        field.selectionEnd === field.value.length
      )
        event.preventDefault();
      entering = false;
    };
    const element: HTMLElement = field;
    element.addEventListener("mousedown", down);
    element.addEventListener("mouseup", up);
    return () => {
      element.removeEventListener("mousedown", down);
      element.removeEventListener("mouseup", up);
    };
  }, [selectionTarget]);
  const latest = useRef({ value: rest.value ?? rest.defaultValue ?? "", onSelectionChange });
  const placeholder = useResolveClassNames(placeholderTextColorClassName).accentColor;

  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      blur: () => input.current?.blur(),
      setSelection: (start: number, end: number) =>
        browserInput(input.current)?.setSelectionRange(start, end),
      isFocused: () => focused.current,
      clear: () => {
        const field = input.current;
        if (uncontrolled && field && "value" in field) {
          field.value = "";
          latest.current.value = "";
          return;
        }
        rest.onChangeText?.("");
      },
    }),
    [rest.onChangeText, uncontrolled],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- event handlers read the newest props
  useLayoutEffect(() => {
    pasteHandlers.current = { onBrowserTextPaste, onBrowserImagePaste, allowBrowserFilePaste };
    latest.current = { value: rest.value ?? latest.current.value, onSelectionChange };
  });
  const start = selection?.start;
  const end = selection?.end ?? start;
  // What the browser last told. A new letter comes before the caret's new place, so a selection
  // that only repeats the browser's old one must not be put back over it.
  const told = useRef({ value: rest.value ?? rest.defaultValue ?? "", start: -1, end: -1 });
  const multiline = Boolean(props.multiline);
  const lastMultiline = useRef(multiline);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser keeps the selection in the element
  useEffect(() => {
    const element = browserInput(input.current);
    // React replaces the DOM node on a mode change. Its predecessor's selection no longer applies.
    if (lastMultiline.current !== multiline) {
      lastMultiline.current = multiline;
      told.current.start = -1;
    }
    // Restore the draft range before focus, without moving focus away from another control.
    if (!element || start === undefined || end === undefined || element.selectionStart === null)
      return;
    const { current } = told;
    if (rest.value === current.value && start === current.start && end === current.end) return;
    if (element.selectionStart !== start || element.selectionEnd !== end)
      element.setSelectionRange(start, end);
  }, [start, end, rest.value, multiline]);
  const reportsSelection = onSelectionChange !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a browser tells the selection to the document only
  useEffect(() => {
    const owner = browserInput(input.current)?.ownerDocument;
    if (!reportsSelection || !owner) return;
    const report = () => {
      // React replaces the element when multiline changes, even if the listener stays.
      const element = browserInput(input.current);
      if (!element || owner.activeElement !== element) return;
      const at = { start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 };
      told.current = { value: element.value, ...at };
      latest.current.onSelectionChange?.({ nativeEvent: { selection: at } });
    };
    owner.addEventListener("selectionchange", report);
    return () => owner.removeEventListener("selectionchange", report);
  }, [reportsSelection]);

  return (
    <HostTextInput
      {...(rest as HostTextInputProps)}
      {...(target === "web" ? browserSubmitProps(props) : undefined)}
      ref={target === "web" ? attachBrowserField : input}
      placeholderTextColor={placeholderTextColor ?? placeholder}
      onChangeText={(text: string) => {
        // The selection from this render predates the edit, even before the first selectionchange
        // or just after an app completion. A new selection from the handler can still move the caret.
        told.current.value = text;
        told.current.start = start;
        told.current.end = end;
        // A handler can end editing before the next render, even when the ref is already gone.
        latest.current.value = text;
        rest.onChangeText?.(text);
      }}
      style={[
        textAlign ? { textAlign } : undefined,
        props.style,
        props.pointerEvents && props.pointerEvents !== "box-none"
          ? { pointerEvents: props.pointerEvents }
          : undefined,
      ]}
      onFocus={(event: unknown) => {
        focused.current = true;
        if (selectTextOnFocus && browserInput(input.current))
          requestSelection((count) => count + 1);
        onFocus?.(event);
      }}
      onBlur={(event: unknown) => {
        focused.current = false;
        // Read before onBlur can unmount the field. The host may have restored a rejected edit.
        const field = input.current;
        const value = field && "value" in field ? field.value : undefined;
        const text = typeof value === "string" ? value : latest.current.value;
        onBlur?.(event);
        onEndEditing?.({ nativeEvent: { text } });
      }}
    />
  );
}

export interface ModalProps extends HostModalProps {
  readonly presentationStyle?: string;
  readonly statusBarTranslucent?: boolean;
  readonly navigationBarTranslucent?: boolean;
  readonly onShow?: () => void;
}
export function Modal({
  presentationStyle: _2,
  statusBarTranslucent: _3,
  navigationBarTranslucent: _4,
  onShow,
  ...props
}: ModalProps) {
  const visible = props.visible !== false;
  // On Android a keyboard that is open when the modal's window opens counts as
  // open for as long as the modal is there. So the modal waits until the keyboard is closed.
  const keyboardOpen = useKeyboardState().visible;
  const [opened, setOpened] = useState(false);
  const open = visible && (opened || target !== "android" || !keyboardOpen);
  if (open !== opened) setOpened(open);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host has no event for an opened modal
  useEffect(() => {
    if (open) onShow?.();
    else if (visible) KeyboardController.dismiss();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per opening
  }, [visible, open]);
  return <HostModal {...props} visible={open} />;
}

export type ActivityIndicatorProps = ViewProps & {
  readonly color?: string;
  readonly colorClassName?: string;
  readonly size?: "small" | "large" | number;
  readonly animating?: boolean;
};

export interface SwitchProps {
  readonly value?: boolean;
  readonly onValueChange?: (value: boolean) => void;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
}
