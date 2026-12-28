// What upstream reaches through Expo's module registry: its own Swift and Kotlin modules. The few
// parts that an app on any host needs are here in TypeScript; the rest is absent, and says so.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

import { AbsentPart } from "./absent/AbsentPart";
import { View, type ViewProps } from "./views";

const clockFormat = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === false;

const PORTED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  T3NativeControls: {
    is24HourFormat: clockFormat,
    // Android's navigation bar follows the app's own background; there is no call for its icons.
    setNavigationBarStyle: async () => {},
  },
};

/** The module, or null when this build does not have it. */
export function requireOptionalNativeModule<Module = unknown>(_name: string): Module | null {
  return null;
}

export function requireNativeModule<Module = any>(name: string): Module {
  return new Proxy(PORTED[name] ?? {}, {
    get: (own, method) =>
      own[method as string] ??
      // An `async` function that returns the module asks for `then`: with one, it would wait forever.
      (method === "then"
        ? undefined
        : () => Promise.reject(new Error(`${name}.${String(method)} is not in this version.`))),
  }) as Module;
}

/**
 * A view without content of its own shows that it is absent. One that wraps a part of the screen
 * only adds to it, so that part still draws, and a development build names the view in its log.
 */
export function requireNativeView<Props>(module: string, view?: string): ComponentType<Props> {
  const name = view ?? module;
  if (__DEV__) console.error(`The native view ${name} is not in this version.`);
  return function AbsentNativeView({
    children,
    className,
    style,
  }: Pick<ViewProps, "className" | "style"> & { readonly children?: ReactNode }) {
    if (children === undefined || children === null) return <AbsentPart name={name} />;
    return (
      <View className={className} style={style}>
        {children}
      </View>
    );
  } as ComponentType<Props>;
}

interface Emitter {
  addListener(name: string, listener: (event: any) => void): { remove(): void };
}
export function useEvent<Event>(emitter: unknown, name: string, initial: Event): Event {
  const [event, setEvent] = useState(initial);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows an event emitter
  useEffect(() => {
    const subscription = (emitter as Emitter | null)?.addListener?.(name, setEvent);
    return () => subscription?.remove();
  }, [emitter, name]);
  return event;
}

export function useReleasingSharedObjectWithLifecycle<Shared extends { release?(): void }>(
  {
    factory,
    release,
  }: { factory: () => Shared; release?: (value: Shared) => void; [option: string]: unknown },
  dependencies: ReadonlyArray<unknown> = [],
): Shared {
  const [held, setHeld] = useState(() => ({ value: factory(), dependencies, release }));
  let current = held;
  if (
    dependencies.length !== held.dependencies.length ||
    dependencies.some((value, index) => !Object.is(value, held.dependencies[index]))
  ) {
    current = { value: factory(), dependencies, release };
    setHeld(current);
  }
  const mounted = useRef<typeof current | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this effect owns the shared object's lifetime
  useEffect(() => {
    mounted.current = current;
    return () => {
      mounted.current = null;
      // StrictMode may immediately reconnect the same object before this turn ends.
      queueMicrotask(() => {
        if (mounted.current === current) return;
        if (current.release) current.release(current.value);
        else current.value.release?.();
      });
    };
  }, [current]);
  return current.value;
}
