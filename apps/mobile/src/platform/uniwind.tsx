import {
  createContext,
  createElement,
  use,
  useMemo,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { View } from "@bake-native/react";

import tints from "../../generated-tint-colors.json";
import defaults from "../../generated-uniwind-default-theme-variables.json";
import { resolveClassNames, type ResolvedStyle, type ThemeVariables } from "./uniwind-resolve";

const ThemeName = createContext("light");
const Variables = createContext<ThemeVariables>({ ...tints.light, ...defaults.light });

// The size and font of text are the same in every theme. Each is a class of generated-theme.*.css.
let textClassName = "";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function setTextClassName(next: string): void {
  if (next === textClassName) return;
  textClassName = next;
  for (const listener of listeners) listener();
}

export function ScopedTheme(props: { readonly theme: string; readonly children: ReactNode }) {
  return <ThemeName value={props.theme}>{props.children}</ThemeName>;
}

/** Puts the theme's class around its children; `variables` are its values for useResolveClassNames(). */
export function ScopedVariables(props: {
  readonly variables: ThemeVariables;
  /** On the app's top box: its color is also what the system bars go by. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const theme = use(ThemeName);
  const text = useSyncExternalStore(
    subscribe,
    () => textClassName,
    () => textClassName,
  );
  const dark = theme.endsWith("dark");
  const variables = useMemo(
    () => ({ ...(dark ? tints.dark : tints.light), ...props.variables }),
    [dark, props.variables],
  );
  return (
    <Variables value={variables}>
      <View
        className={`flex-1 theme-${theme} ${dark ? "dark" : ""} ${text} ${props.className ?? ""}`}
      >
        {props.children}
      </View>
    </Variables>
  );
}

export function useResolveClassNames(classNames: string | undefined): ResolvedStyle {
  const variables = use(Variables);
  return useMemo(() => resolveClassNames(classNames ?? "", variables), [classNames, variables]);
}

type Mapping = Readonly<
  Record<string, { readonly fromClassName: string; readonly styleProperty?: keyof ResolvedStyle }>
>;
type ClassNameProps<Props> = {
  readonly [
    Name in keyof Props & string as Name extends `${string}-${string}` ? never : `${Name}ClassName`
  ]?: string;
} & { readonly className?: string };

/** Lets `component` take `fooClassName="accent-x"` for its color prop `foo`. */
export function withUniwind<Component extends ComponentType<any>>(
  component: Component,
  mapping: Mapping = {},
): ComponentType<ComponentProps<Component> & ClassNameProps<ComponentProps<Component>>> {
  const targets = new Map(
    Object.entries(mapping)
      .filter(([target]) => target !== "style")
      .map(([target, { fromClassName, styleProperty }]) => [
        fromClassName,
        { target, styleProperty: styleProperty ?? "accentColor" } as const,
      ]),
  );
  return function Themed(props) {
    const variables = use(Variables);
    const resolved: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(props)) {
      if (name === "className" || !name.endsWith("ClassName")) {
        resolved[name] = value;
        continue;
      }
      if (typeof value !== "string") continue;
      const { target, styleProperty } = targets.get(name) ?? {
        target: name.slice(0, -"ClassName".length),
        styleProperty: "accentColor" as const,
      };
      resolved[target] ??= resolveClassNames(value, variables)[styleProperty];
    }
    return createElement(component, resolved as ComponentProps<Component>);
  };
}
