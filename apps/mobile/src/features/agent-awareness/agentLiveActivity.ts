import type { LiveActivity } from "../../platform/absent/widgets";
import type { AgentActivityProps } from "../../widgets/AgentActivity";

export function dismissEndedAgentLiveActivities(): void {}

export function getAgentLiveActivities(): Array<LiveActivity<AgentActivityProps>> {
  return [];
}

export function startAgentLiveActivity(
  _props: AgentActivityProps,
  _staleDate?: Date,
): LiveActivity<AgentActivityProps> | null {
  return null;
}
