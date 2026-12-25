import { Dynamic } from "../../platform/Dynamic";
import { perfProbe } from "../../features/development/perf-probe-hooks";
import * as Toolbar from "./Toolbar";

import type { AppBarMenu, AppBarMenuItem } from "./AppBar.types";

function renderMenuItems(items: ReadonlyArray<AppBarMenuItem>) {
  const probe = perfProbe;
  return items.map((item) =>
    "items" in item ? (
      <Dynamic
        as={Toolbar.Menu}
        key={item.id}
        title={item.title}
        icon={item.icon}
        inline={item.inline}
      >
        {renderMenuItems(item.items)}
      </Dynamic>
    ) : (
      <Dynamic
        as={Toolbar.MenuAction}
        key={item.id}
        icon={item.icon}
        subtitle={item.subtitle}
        disabled={item.disabled}
        destructive={item.destructive}
        isOn={item.selected}
        onPress={
          probe
            ? () => {
                probe.menuAction();
                item.onPress();
              }
            : item.onPress
        }
      >
        {item.title}
      </Dynamic>
    ),
  );
}

export function createNativeHeaderMenu(menu: AppBarMenu) {
  return (
    <Dynamic
      as={Toolbar.Menu}
      key={menu.title}
      title={menu.title}
      accessibilityLabel={menu.title}
      icon={typeof menu.icon === "string" ? menu.icon : menu.icon.ios}
      separateBackground={menu.separateBackground ?? true}
    >
      {menu.status ? <Dynamic as={Toolbar.Label}>{menu.status}</Dynamic> : null}
      {renderMenuItems(menu.items)}
    </Dynamic>
  );
}
