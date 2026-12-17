import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useDefaultEditor, useSetDefaultEditor } from "@/hooks/useDefaultEditor";
import { useEditorPlugins } from "@/hooks/useEditorPlugins";
import { editorOpenerKey } from "@/lib/editor-plugins";

export function DefaultEditorSettings() {
  const selectedKey = useDefaultEditor();
  const setDefaultEditor = useSetDefaultEditor();
  const { openers, loading, refresh } = useEditorPlugins(true);
  const [saving, setSaving] = useState(false);

  const onChange = async (nextKey: string) => {
    if (nextKey === selectedKey || saving) return;
    setSaving(true);
    try {
      await setDefaultEditor(nextKey);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Could not save default editor.",
      );
    } finally {
      setSaving(false);
    }
  };

  const firstTitle = openers[0]?.title ?? null;
  const hasSavedMissing =
    selectedKey.length > 0 &&
    !openers.some((opener) => editorOpenerKey(opener) === selectedKey);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <select
          id="split-file-tree-default-editor"
          aria-label="Default editor plugin"
          value={selectedKey}
          disabled={saving}
          onChange={(event) => void onChange(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground shadow-xs focus:border-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="">
            First available (default){firstTitle ? ` — ${firstTitle}` : ""}
          </option>
          {openers.map((opener) => {
            const key = editorOpenerKey(opener);
            return (
              <option key={key} value={key}>
                {opener.title} ({opener.pluginId})
              </option>
            );
          })}
          {hasSavedMissing ? (
            <option value={selectedKey}>{selectedKey} (not currently running)</option>
          ) : null}
        </select>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={loading}
          aria-label="Refresh running editor plugins"
          className="size-8 shrink-0"
          onClick={refresh}
        >
          <Icon name="RotateCcw" className="size-3.5" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {loading && openers.length === 0
          ? "Detecting running editor plugins…"
          : openers.length === 0
            ? "No running editor plugins detected. Enable an editor plugin such as File Editor or Markdown PRO."
            : `${openers.length} editor ${openers.length === 1 ? "option" : "options"} available. Files unsupported by the chosen editor fall back to the first matching editor.`}
      </p>
    </div>
  );
}
