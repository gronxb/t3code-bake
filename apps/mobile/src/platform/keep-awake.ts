import { ScreenUtils } from "../../native/screen-utils/ScreenUtils.native";

const tags = new Set<string>();

export async function activateKeepAwakeAsync(tag = "default"): Promise<void> {
  tags.add(tag);
  await ScreenUtils.setKeepAwake(true);
}

export async function deactivateKeepAwake(tag = "default"): Promise<void> {
  tags.delete(tag);
  if (tags.size === 0) await ScreenUtils.setKeepAwake(false);
}
