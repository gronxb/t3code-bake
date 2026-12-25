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

import defaults from "../../generated-uniwind-default-theme-variables.json";
import { resolveClassNames, type ResolvedStyle, type ThemeVariables } from "./uniwind-resolve";

const ThemeName = createContext("light");
const Variables = createContext<ThemeVariables>(defaults.light);

// The text sizes and font names are the same in every theme, so one set of them is kept.
let textVariables: ThemeVariables = {};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const Uniwind = {
  updateCSSVariables(_themeName: string, variables: ThemeVariables): void {
    if (Object.entries(variables).every(([name, value]) => textVariables[name] === value)) return;
    textVariables = { ...textVariables, ...variables };
    for (const listener of listeners) listener();
  },
};

export function ScopedTheme(props: { readonly theme: string; readonly children: ReactNode }) {
  return <ThemeName value={props.theme}>{props.children}</ThemeName>;
}

/** Sets the theme's CSS variables for its children, and gives them to useResolveClassNames(). */
export function ScopedVariables(props: {
  readonly variables: ThemeVariables;
  readonly children: ReactNode;
}) {
  const theme = use(ThemeName);
  const text = useSyncExternalStore(
    subscribe,
    () => textVariables,
    () => textVariables,
  );
  const style = useMemo(
    () => ({ flex: 1, ...toPixels(text), ...props.variables }),
    [text, props.variables],
  );
  return (
    <Variables value={props.variables}>
      <View className={theme.endsWith("dark") ? "dark" : "light"} style={style}>
        {props.children}
      </View>
    </Variables>
  );
}

const toPixels = (variables: ThemeVariables) =>
  Object.fromEntries(
    Object.entries(variables).map(([name, value]) => [
      name,
      typeof value === "number" ? `${value}px` : value,
    ]),
  );

export function useResolveClassNames(classNames: string | undefined): ResolvedStyle {
  const variables = use(Variables);
  return useMemo(() => resolveClassNames(classNames ?? "", variables), [classNames, variables]);
}

type Mapping = Readonly<
  Record<string, { readonly fromClassName: string; readonly styleProperty?: keyof ResolvedStyle }>
>;
type ClassNameProps<Props> = {
  readonly [Name in keyof Props & string as `${Name}ClassName`]?: string;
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
      if (name === "className" || !name.endsWith("ClassName") || typeof value !== "string") {
        resolved[name] = value;
        continue;
      }
      const { target, styleProperty } = targets.get(name) ?? {
        target: name.slice(0, -"ClassName".length),
        styleProperty: "accentColor" as const,
      };
      resolved[target] ??= resolveClassNames(value, variables)[styleProperty];
    }
    return createElement(component, resolved as ComponentProps<Component>);
  };
}
