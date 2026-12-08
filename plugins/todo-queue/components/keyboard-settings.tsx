// The Keyboard section of the plugin's settings page: the switches for the
// shortcuts, then their keys. A key is changed by pressing the new one; it is
// saved at once.
import { useState, type KeyboardEvent } from "react";
import { useKeymap, useSaveKeymap } from "@/hooks/use-keymap";
import { useUiPrefs } from "@/hooks/use-ui-prefs";
import { SwitchList } from "./switch-settings";
import { cn } from "@/lib/utils";
import {
  KEY_ACTIONS,
  KEY_ACTION_IDS,
  bindingOf,
  bindingProblem,
  defaultKeymap,
  sameBinding,
  showBinding,
  type KeyAction,
  type Keymap,
} from "../shared/keymap";
import type { UiSwitchKey } from "../shared/ui-settings";

const MODIFIER_KEYS = new Set(["Shift", "Alt", "Control", "Meta", "AltGraph", "CapsLock"]);

const CONTROL =
  "cursor-pointer rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50";

export function KeyboardSettings({ switches }: { switches: readonly UiSwitchKey[] }) {
  const keymap = useKeymap();
  const save = useSaveKeymap();
  const { hotkeys } = useUiPrefs();
  const [recording, setRecording] = useState<KeyAction | null>(null);
  const [problem, setProblem] = useState<{ action: KeyAction; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const defaults = defaultKeymap();

  const store = (next: Keymap, action: KeyAction | null) => {
    setBusy(true);
    save(next)
      .then(() => setProblem(null))
      .catch((cause: unknown) =>
        setProblem({
          action: action ?? KEY_ACTION_IDS[0]!,
          text: `Not saved: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
      )
      .finally(() => setBusy(false));
  };

  const onRecordKey = (action: KeyAction) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (recording !== action) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setRecording(null);
      return;
    }
    if (MODIFIER_KEYS.has(event.key)) return;
    const binding = bindingOf(event);
    if (binding === null) {
      setProblem({
        action,
        text: "That key cannot be a shortcut. Use a letter, a digit, an arrow, Enter, Space or F1–F12, with Alt or Shift if you like.",
      });
      return;
    }
    const clash = bindingProblem(keymap, action, binding);
    if (clash !== null) {
      setProblem({ action, text: clash });
      return;
    }
    setRecording(null);
    store({ ...keymap, [action]: binding }, action);
  };

  const changed = KEY_ACTION_IDS.some(
    (action) =>
      !sameBinding(keymap[action], defaults[action]) &&
      !(keymap[action] === null && defaults[action] === null),
  );

  return (
    <div className="space-y-3">
      <SwitchList switches={switches} />
      <p className="text-xs leading-snug text-subtle-foreground/75">
        {hotkeys
          ? "To change a key, click it, then press the new one. Escape cancels."
          : 'Shortcuts are off. Turn on "Shortcuts" above to use these keys.'}
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {KEY_ACTION_IDS.map((action) => {
          const binding = keymap[action];
          const isDefault = sameBinding(binding, defaults[action]);
          const listening = recording === action;
          return (
            <li key={action} className="space-y-1 px-3 py-2">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 text-sm">{KEY_ACTIONS[action].label}</span>
                <button
                  type="button"
                  aria-label={`${KEY_ACTIONS[action].label}: ${listening ? "press a key" : showBinding(binding)}`}
                  aria-pressed={listening}
                  disabled={busy}
                  onClick={() => {
                    setProblem(null);
                    setRecording(listening ? null : action);
                  }}
                  onKeyDown={onRecordKey(action)}
                  onBlur={() => {
                    if (listening) setRecording(null);
                  }}
                  className={cn(
                    "min-w-24 cursor-pointer rounded border px-2 py-0.5 text-center font-sans text-xs font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    listening
                      ? "border-primary text-primary"
                      : "border-border text-foreground hover:bg-muted",
                  )}
                >
                  {listening ? "Press a key…" : showBinding(binding)}
                </button>
                <button
                  type="button"
                  disabled={busy || binding === null}
                  onClick={() => store({ ...keymap, [action]: null }, action)}
                  className={CONTROL}
                >
                  No key
                </button>
                <button
                  type="button"
                  disabled={busy || isDefault}
                  title={`Default: ${showBinding(defaults[action])}`}
                  onClick={() => {
                    const fallback = defaults[action];
                    const clash =
                      fallback === null ? null : bindingProblem(keymap, action, fallback);
                    if (clash !== null) {
                      setProblem({ action, text: clash });
                      return;
                    }
                    store({ ...keymap, [action]: fallback }, action);
                  }}
                  className={CONTROL}
                >
                  Default
                </button>
              </div>
              {problem?.action === action ? (
                <p role="alert" className="text-xs text-destructive">
                  {problem.text}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        disabled={busy || !changed}
        onClick={() => store(defaults, null)}
        className={CONTROL}
      >
        Put every key back to its default
      </button>
    </div>
  );
}
