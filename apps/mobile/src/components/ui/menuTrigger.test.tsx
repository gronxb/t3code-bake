/** @jsxImportSource react */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { stripTriggerAccessibility } from "./menuTrigger";

function Caption(props: { accessibilityRole?: string; children: ReactNode }) {
  return <span role={props.accessibilityRole}>{props.children}</span>;
}

it("keeps title siblings together when the menu takes over their accessibility", () => {
  const errors = vi.spyOn(console, "error");
  try {
    const title = (
      <div>
        <Caption accessibilityRole="heading">Thread</Caption>
        <i>Menu</i>
      </div>
    );
    expect(renderToStaticMarkup(stripTriggerAccessibility(title))).toBe(
      "<div><span>Thread</span><i>Menu</i></div>",
    );
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});

it("keeps an untouched child list by reference", () => {
  const children = [<i key="a" />, <i key="b" />];
  expect(stripTriggerAccessibility(children)).toBe(children);
});
