// The settings switches for screens and menus, read live in the app.
import { useSettings } from "@get-bb/plugin-sdk/app";
import { readUiPrefs, type UiPrefs } from "../shared/ui-settings";

export function useUiPrefs(): UiPrefs {
  return readUiPrefs(useSettings().values);
}
