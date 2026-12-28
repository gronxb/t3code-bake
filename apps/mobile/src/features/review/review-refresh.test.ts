import { expect, it } from "vite-plus/test";
import { reviewRefreshAction } from "./review-refresh";

it.each([
  [null, true],
  [{ isLoading: true }, true],
  [{ isLoading: false }, false],
] as const)("refreshes only an available section (%j)", (section, disabled) => {
  let requests = 0;
  const action = reviewRefreshAction("Refresh", section, () => {
    requests += 1;
    return Promise.resolve();
  });
  expect(action.disabled).toBe(disabled);
  action.onPress();
  expect(requests).toBe(disabled ? 0 : 1);
});
