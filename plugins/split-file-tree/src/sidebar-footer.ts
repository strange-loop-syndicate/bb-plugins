import type { BbPluginApi } from "@get-bb/plugin-sdk";

export function sidebarFooterItemKey(pluginId: string, actionId = "split-file-tree-toggle"): string {
  return `plugin:${pluginId}/${actionId}`;
}

/**
 * Sync our sidebar footer button's visibility in BB's `sidebar.hiddenFooterItems`
 * preference without modifying any other plugin's or built-in footer items.
 */
export async function syncSidebarFooterButton(
  bb: Pick<BbPluginApi, "pluginId" | "sdk" | "log">,
  visible: boolean,
): Promise<void> {
  const itemKey = sidebarFooterItemKey(bb.pluginId);
  try {
    const { preferences } = await bb.sdk.system.uiPreferences.list();
    const entry = preferences["sidebar.hiddenFooterItems"];
    const current = entry.value;
    const isHidden = current.includes(itemKey);
    if (visible && !isHidden) return;
    if (!visible && isHidden) return;

    const next = visible
      ? current.filter((key) => key !== itemKey)
      : [...current, itemKey];

    await bb.sdk.system.uiPreferences.set({
      key: "sidebar.hiddenFooterItems",
      expectedRevision: entry.revision,
      value: next,
    });
  } catch (cause) {
    bb.log.warn(
      `Could not sync sidebar footer button visibility: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    );
  }
}
