import { useNavigation } from "@react-navigation/core";
import { useGT } from "gt-react";
import { View } from "../../../platform/views";
import { EmptyState } from "../../../components/ui/EmptyState";
import { openSettings } from "../../settings/settings-navigation";

export function WorkspaceNoTabs() {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View className="flex-1 items-center justify-center bg-screen">
      <EmptyState
        title={gt`All sections are hidden`}
        detail={gt`Show a section to add it back to navigation.`}
        actionLabel={gt`Edit navigation tabs`}
        variant="plain"
        onAction={() => openSettings(navigation, "SettingsNavigation")}
      />
    </View>
  );
}
