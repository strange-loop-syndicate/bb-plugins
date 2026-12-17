// The on/off switches of one headed section on the plugin's settings page.
// A click saves at once.
import { useState } from "react";
import { useSaveUiPrefs, useUiPrefs } from "@/hooks/use-ui-prefs";
import { cn } from "@/lib/utils";
import { UI_SWITCHES, type UiSwitchKey } from "../shared/ui-settings";

export function SwitchList({ switches }: { switches: readonly UiSwitchKey[] }) {
  const prefs = useUiPrefs();
  const save = useSaveUiPrefs();
  const [busy, setBusy] = useState<UiSwitchKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const flip = (key: UiSwitchKey) => {
    setBusy(key);
    setProblem(null);
    save({ [key]: !prefs[key] })
      .catch((cause: unknown) =>
        setProblem(`Not saved: ${cause instanceof Error ? cause.message : String(cause)}`),
      )
      .finally(() => setBusy(null));
  };

  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border rounded-lg border border-border">
        {switches.map((key) => {
          const on = prefs[key];
          const labelId = `todo-queue-switch-${key}`;
          return (
            <li key={key} className="flex items-start gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div id={labelId} className="text-sm">
                  {UI_SWITCHES[key].label}
                </div>
                <div className="mt-0.5 text-xs leading-snug text-subtle-foreground/75">
                  {UI_SWITCHES[key].description}
                </div>
              </div>
              <SwitchButton
                on={on}
                labelId={labelId}
                disabled={busy !== null}
                onClick={() => flip(key)}
              />
            </li>
          );
        })}
      </ul>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** One on/off switch, named by the element with id labelId. */
export function SwitchButton({
  on,
  labelId,
  disabled,
  onClick,
}: {
  on: boolean;
  labelId: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelId}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
        on ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-background shadow transition-transform",
          on ? "translate-x-4" : "translate-x-0",
        )}
      />
    </button>
  );
}
