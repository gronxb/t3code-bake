import {
  Network,
  type NetworkState as HostNetworkState,
} from "../../native/network/Network.native";

export const NetworkStateType = {
  NONE: "NONE",
  UNKNOWN: "UNKNOWN",
  CELLULAR: "CELLULAR",
  WIFI: "WIFI",
  ETHERNET: "ETHERNET",
  OTHER: "OTHER",
} as const;
export type NetworkStateType = (typeof NetworkStateType)[keyof typeof NetworkStateType];

export interface NetworkState {
  type?: NetworkStateType;
  isConnected?: boolean;
  isInternetReachable?: boolean;
}

const toState = (state: HostNetworkState): NetworkState => ({
  type: state.connectionType.toUpperCase() as NetworkStateType,
  isConnected: state.isConnected,
  isInternetReachable: state.isInternetReachable,
});

export async function getNetworkStateAsync(): Promise<NetworkState> {
  return toState(await Network.getState());
}

export function addNetworkStateListener(listener: (state: NetworkState) => void): {
  remove(): void;
} {
  const remove = Network.onChange((state) => listener(toState(state)));
  return { remove: () => remove() };
}
