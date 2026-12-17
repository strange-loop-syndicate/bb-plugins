import { useEffect } from "react";
import {
  experimental_useAppPanel,
  useBbNavigate,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { writeStoredOpen } from "@/lib/rail-state";
import { registerSurfaceHandle } from "@/lib/surface-bridge";

export function NewThreadFileTreeAction() {
  const navigate = useBbNavigate();
  const panel = experimental_useAppPanel();
  const { values } = useSettings();

  useEffect(
    () => registerSurfaceHandle(null, { navigate, panel }),
    [navigate, panel],
  );

  if (values?.showNewThreadButton === false) return null;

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
