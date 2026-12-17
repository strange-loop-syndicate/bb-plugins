import { useCallback, useEffect, useRef, useState } from "react";
import { experimental_usePluginId, useSdk } from "@get-bb/plugin-sdk/app";
import {
  discoverRunningEditorPlugins,
  type EditorPluginOpener,
} from "@/lib/editor-plugins";

export function useEditorPlugins(enabled: boolean) {
  const sdk = useSdk();
  const selfPluginId = experimental_usePluginId();
  const [openers, setOpeners] = useState<EditorPluginOpener[]>([]);
  const [loading, setLoading] = useState(false);
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    void discoverRunningEditorPlugins(sdk, selfPluginId)
      .then((next) => {
        if (seq === requestSeq.current) setOpeners(next);
      })
      .catch(() => undefined)
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [sdk, selfPluginId]);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const offSystem = sdk.subscribe({
      event: "system:changed",
      callback: () => {
        refresh();
      },
    });
    return () => {
      offSystem();
    };
  }, [enabled, refresh, sdk]);

  return { openers, loading, refresh };
}
