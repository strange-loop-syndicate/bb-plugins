import { useEffect } from "react";
import {
  experimental_useAppPanel,
  experimental_usePanelTabs,
  useBbNavigate,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { registerSurfaceHandle } from "@/lib/surface-bridge";

/**
 * Invisible bridge mounted inside thread and new-thread composers so the
 * window-wide overlay rail can inspect open panel tabs, open previews, and
 * select editor tabs on the owning surface.
 */
export function SurfaceBridge() {
  const composer = useComposer();
  const navigate = useBbNavigate();
  const panel = experimental_useAppPanel();
  const panelTabs = experimental_usePanelTabs();
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : null;

  useEffect(
    () => registerSurfaceHandle(threadId, { navigate, panel, panelTabs }),
    [navigate, panel, panelTabs, threadId],
  );

  return null;
}
