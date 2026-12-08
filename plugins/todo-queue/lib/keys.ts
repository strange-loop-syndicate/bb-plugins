// Which element a key press belongs to. The queue's hotkeys must not take
// keys from a control that uses them itself.

// Controls that use arrows, Enter or letters for their own work.
const OWN_KEYS = [
  "input",
  "textarea",
  "select",
  "[contenteditable='']",
  "[contenteditable='true']",
  "[role='textbox']",
  "[role='combobox']",
  "[role='listbox']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='menu']",
  "[role='tablist']",
].join(",");

// Controls that Enter activates.
const ACTIVATED = "button, a[href], summary, [role='button'], [role='link']";

function hit(target: EventTarget | null, within: Element, selector: string): boolean {
  if (!(target instanceof Element)) return false;
  const match = target.closest(selector);
  return match !== null && within.contains(match);
}

/** True when the key was pressed in a field or widget that handles keys itself. */
export function ownsKeys(target: EventTarget | null, within: Element): boolean {
  return hit(target, within, OWN_KEYS);
}

/** True when the key was pressed on a button or link, which Enter activates. */
export function isActivatedByEnter(target: EventTarget | null, within: Element): boolean {
  return hit(target, within, ACTIVATED);
}

/** The queue's hotkeys, as shown to the user. */
export const HOTKEY_LEGEND: readonly (readonly [string, string])[] = [
  ["↑ ↓", "todo"],
  ["Shift+↑ ↓", "option"],
  ["Shift+← →", "question"],
  ["Enter", "send and dismiss"],
  ["Shift+Enter", "send only"],
  ["→ ←", "details"],
  ["Alt+A", "note"],
];
