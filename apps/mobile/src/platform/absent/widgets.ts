// Home screen widgets and live activities are no part of an app's own screens; not in this version.
import type { ReactNode } from "react";

export interface WidgetEnvironment {
  readonly widgetFamily?: string;
  readonly widgetRenderingMode?: string;
  readonly colorScheme?: string;
  readonly isLuminanceReduced?: boolean;
  readonly isStale?: boolean;
  readonly isLiquidGlassAvailable?: boolean;
}
export type LiveActivityLayout = Readonly<Record<string, ReactNode>>;
export type LiveActivityComponent<Props extends object = object> = (
  props: Props,
  environment: WidgetEnvironment,
) => LiveActivityLayout;
export interface LiveActivity<Props extends object = object> {
  getId(): string;
  update(props: Props): Promise<void>;
  end(policy?: unknown, props?: Props): Promise<void>;
  getPushToken(): Promise<string | null>;
  addPushTokenListener(listener: (event: { readonly pushToken?: string | null }) => void): {
    remove(): void;
  };
}
export const createWidget = <Props extends object>(
  _name: string,
  _widget: (props: Props, environment: WidgetEnvironment) => ReactNode,
) => ({
  updateSnapshot(_props: Props): void {},
  updateTimeline(_entries: Array<{ date: Date; props: Props }>): void {},
  reload(): void {},
  getTimelineAsync: async (): Promise<Array<{ date: Date; props: Props }>> => [],
});
export const createLiveActivity = <Props extends object>(
  _name: string,
  _activity: LiveActivityComponent<Props>,
) => ({
  start: (_props: Props, _url?: string): LiveActivity<Props> => {
    throw new Error("Live activities are not in this version.");
  },
  getInstances: (): Array<LiveActivity<Props>> => [],
});
