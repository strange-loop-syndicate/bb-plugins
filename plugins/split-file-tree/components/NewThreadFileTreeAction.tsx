import { useEffect } from "react";
import { experimental_useAppPanel, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { writeStoredOpen } from "@/lib/rail-state";
import { registerSurfaceHandle } from "@/lib/surface-bridge";

export function NewThreadFileTreeAction() {
  const navigate = useBbNavigate();
  const panel = experimental_useAppPanel();

  useEffect(
    () => registerSurfaceHandle(null, { navigate, panel }),
    [navigate, panel],
  );

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7"
      aria-label="Show split file tree"
      onClick={() => writeStoredOpen(true)}
    >
      <Icon name="FolderTree" className="size-4" />
    </Button>
  );
}
