import {
  createElement,
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type Ref,
} from "react";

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

/** The component that an element draws, for a parent that reads its children. */
export const drawnType = (element: ReactElement<any>) =>
  element.type === Dynamic ? element.props.as : element.type;
