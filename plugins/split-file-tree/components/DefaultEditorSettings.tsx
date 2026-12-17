import { useState } from "react";
import {
  experimental_usePluginId,
  useSdk,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon } from "@/components/ui/icon";
import { useEditorPlugins } from "@/hooks/useEditorPlugins";
import { editorOpenerKey } from "@/lib/editor-plugins";
import { cn } from "@/lib/utils";

export function DefaultEditorSettings() {
  const sdk = useSdk();
  const selfPluginId = experimental_usePluginId();
  const { values } = useSettings();
  const { openers, loading } = useEditorPlugins(true);
  const [saving, setSaving] = useState(false);

  const selectedKey =
    typeof values?.defaultEditor === "string" ? values.defaultEditor.trim() : "";

  const selectEditor = async (nextKey: string) => {
    if (nextKey === selectedKey || saving) return;
    setSaving(true);
    try {
      await sdk.plugins.updateSettings({
        pluginId: selfPluginId,
        values: { defaultEditor: nextKey },
      });
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Could not save default editor.",
      );
    } finally {
      setSaving(false);
    }
  };

  const firstTitle = openers[0]?.title ?? null;

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        disabled={saving}
        aria-pressed={selectedKey === ""}
        onClick={() => void selectEditor("")}
        className={cn(
          "flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors",
          selectedKey === ""
            ? "border-ring bg-state-active font-medium text-foreground"
            : "border-border bg-transparent text-muted-foreground hover:bg-state-hover hover:text-foreground",
        )}
      >
        <span className="flex min-w-0 flex-col">
          <span>
            First available (default)
            {firstTitle ? ` — ${firstTitle}` : ""}
          </span>
          <span className="text-[11px] font-normal text-muted-foreground">
            Automatically picks the first running editor plugin that supports the file.
          </span>
        </span>
        {selectedKey === "" ? <Icon name="Check" className="size-3.5 shrink-0" /> : null}
      </button>

      {loading && openers.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">Loading running editor plugins…</p>
      ) : openers.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">
          No running editor plugins detected. Enable an editor plugin such as File Editor or Markdown PRO.
        </p>
      ) : (
        openers.map((opener) => {
          const key = editorOpenerKey(opener);
          const isSelected = selectedKey === key;
          return (
            <button
              key={key}
              type="button"
              disabled={saving}
              aria-pressed={isSelected}
              onClick={() => void selectEditor(key)}
              className={cn(
                "flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors",
                isSelected
                  ? "border-ring bg-state-active font-medium text-foreground"
                  : "border-border bg-transparent text-muted-foreground hover:bg-state-hover hover:text-foreground",
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{opener.title}</span>
                <span className="truncate text-[11px] font-normal text-muted-foreground">
                  {key}
                </span>
              </span>
              {isSelected ? <Icon name="Check" className="size-3.5 shrink-0" /> : null}
            </button>
          );
        })
      )}
    </div>
  );
}
