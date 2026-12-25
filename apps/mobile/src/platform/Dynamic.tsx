import { createElement, type ComponentProps, type ComponentType, type Ref } from "react";

/**
 * Draws a component that only the running app knows: one that a function made, or one from a table.
 *
 * Engine gap (#1170): the build refuses `<Made />` for `const Made = make(View)`, but accepts the same
 * component in `createElement`, which it checks when the app runs. Then `<Made />` is enough.
 */
export function Dynamic<Component extends ComponentType<any>>({
  as,
  ...props
}: Omit<ComponentProps<Component>, "as" | "ref"> & {
  readonly as: Component;
  readonly ref?: Ref<any>;
}) {
  return createElement<any>(as, props);
}
