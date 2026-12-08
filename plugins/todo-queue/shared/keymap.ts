// The keyboard shortcuts of the todo lists, and the user's own choice of keys
// for them. Shared by the server, which stores the choice, and the app, which
// reads key presses against it. It must not import the server SDK.

export const KEY_ACTIONS = {
  todoNext: { label: "Next todo", default: "ArrowDown" },
  todoPrev: { label: "Previous todo", default: "ArrowUp" },
  optionNext: { label: "Next option", default: "Shift+ArrowDown" },
  optionPrev: { label: "Previous option", default: "Shift+ArrowUp" },
  questionNext: { label: "Next question", default: "Alt+ArrowDown" },
  questionPrev: { label: "Previous question", default: "Alt+ArrowUp" },
  detailsOpen: { label: "Open the todo or its details", default: "ArrowRight" },
  detailsClose: { label: "Close the details or fold the todo", default: "ArrowLeft" },
  historyOpen: { label: "Open history", default: "Shift+ArrowRight" },
  historyClose: { label: "Close history", default: "Shift+ArrowLeft" },
  send: { label: "Send and dismiss", default: "Enter" },
  sendOnly: { label: "Send only, keep open", default: "Alt+Enter" },
  note: { label: "Write a note", default: "Alt+A" },
  lineBreak: { label: "New line in a note", default: "Shift+Enter" },
} as const satisfies Record<string, { label: string; default: string }>;

export type KeyAction = keyof typeof KEY_ACTIONS;

export const KEY_ACTION_IDS = Object.keys(KEY_ACTIONS) as KeyAction[];

/** The actions that also work while the caret is in a note field. */
const IN_NOTE_FIELD: ReadonlySet<KeyAction> = new Set(["send", "sendOnly", "lineBreak"]);

/** One key with the modifiers held. Command and Control are BB's own. */
export interface KeyBinding {
  key: string;
  alt: boolean;
  shift: boolean;
}

/** Each action's binding; null leaves an action without a key. */
export type Keymap = Record<KeyAction, KeyBinding | null>;

/**
 * Keys that can be bound besides letters and digits. Escape and Tab are kept
 * for leaving a field and moving focus.
 */
const NAMED_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  "Space",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
]);

/** The fields of a key press the keymap reads; DOM and React events both fit. */
export interface KeyPress {
  key: string;
  code: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/**
 * The key of a press, as a binding names it. Letters and digits come from the
 * physical key, because Alt and Shift change the character on some layouts.
 */
export function keyOf(press: Pick<KeyPress, "key" | "code">): string | null {
  const letter = /^Key([A-Z])$/u.exec(press.code)?.[1];
  if (letter !== undefined) return letter;
  const digit = /^(?:Digit|Numpad)(\d)$/u.exec(press.code)?.[1];
  if (digit !== undefined) return digit;
  const named = press.key === " " ? "Space" : press.key;
  return NAMED_KEYS.has(named) ? named : null;
}

/** The binding a press would make, or null for a key that cannot be bound. */
export function bindingOf(press: KeyPress): KeyBinding | null {
  if (press.ctrlKey === true || press.metaKey === true) return null;
  const key = keyOf(press);
  return key === null ? null : { key, alt: press.altKey, shift: press.shiftKey };
}

export function sameBinding(a: KeyBinding | null, b: KeyBinding | null): boolean {
  return a !== null && b !== null && a.key === b.key && a.alt === b.alt && a.shift === b.shift;
}

/** True when the press is the action's key. */
export function pressed(keymap: Keymap, action: KeyAction, press: KeyPress): boolean {
  return sameBinding(keymap[action], bindingOf(press));
}

/** The action a press is bound to, or null. */
export function actionOf(keymap: Keymap, press: KeyPress): KeyAction | null {
  const binding = bindingOf(press);
  if (binding === null) return null;
  return KEY_ACTION_IDS.find((action) => sameBinding(keymap[action], binding)) ?? null;
}

/** "Alt+Shift+A" */
export function formatBinding(binding: KeyBinding): string {
  return [binding.alt ? "Alt" : null, binding.shift ? "Shift" : null, binding.key]
    .filter((part) => part !== null)
    .join("+");
}

/** The stored text of a binding; null for one that cannot be bound. */
export function parseBinding(text: string): KeyBinding | null {
  const parts = text.split("+").map((part) => part.trim());
  const key = parts.pop() ?? "";
  const modifiers = new Set(parts.map((part) => part.toLowerCase()));
  if (parts.length !== modifiers.size) return null;
  for (const modifier of modifiers) {
    if (modifier !== "alt" && modifier !== "shift") return null;
  }
  const normalized = /^[a-z]$/u.test(key) ? key.toUpperCase() : key;
  if (!/^[A-Z0-9]$/u.test(normalized) && !NAMED_KEYS.has(normalized)) return null;
  return { key: normalized, alt: modifiers.has("alt"), shift: modifiers.has("shift") };
}

const ARROWS: Record<string, string> = {
  ArrowDown: "↓",
  ArrowUp: "↑",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** "Shift+↓", as the shortcut list under the todos shows it. */
export function showBinding(binding: KeyBinding | null): string {
  if (binding === null) return "—";
  return formatBinding({ ...binding, key: ARROWS[binding.key] ?? binding.key });
}

/** What is wrong with giving `action` this binding, or null when it can have it. */
export function bindingProblem(
  keymap: Keymap,
  action: KeyAction,
  binding: KeyBinding,
): string | null {
  if (IN_NOTE_FIELD.has(action) && binding.key !== "Enter" && !binding.alt) {
    return "This key also works in a note field, so it needs Enter or Alt; a plain key would only type there.";
  }
  const taken = KEY_ACTION_IDS.find(
    (other) => other !== action && sameBinding(keymap[other], binding),
  );
  return taken === undefined
    ? null
    : `${formatBinding(binding)} is already "${KEY_ACTIONS[taken].label}".`;
}

export function defaultKeymap(): Keymap {
  const keymap = {} as Keymap;
  for (const action of KEY_ACTION_IDS) {
    keymap[action] = parseBinding(KEY_ACTIONS[action].default);
  }
  return keymap;
}

/** The stored form: each action's binding as text, "" for no key. */
export type StoredKeymap = Partial<Record<string, string>>;

export function storeKeymap(keymap: Keymap): Record<KeyAction, string> {
  const stored = {} as Record<KeyAction, string>;
  for (const action of KEY_ACTION_IDS) {
    const binding = keymap[action];
    stored[action] = binding === null ? "" : formatBinding(binding);
  }
  return stored;
}

/**
 * The keymap from its stored form. An action that is missing or unreadable,
 * or whose key another action already took, keeps its default when that is
 * free and has no key otherwise.
 */
export function readKeymap(stored: StoredKeymap | null | undefined): Keymap {
  const keymap = {} as Keymap;
  for (const action of KEY_ACTION_IDS) keymap[action] = null;
  const wanted = (action: KeyAction): KeyBinding | null | undefined => {
    const text = stored?.[action];
    if (text === "") return null;
    return text === undefined ? undefined : (parseBinding(text) ?? undefined);
  };
  // Stored choices first, so a default never takes a key the user gave away.
  for (const action of KEY_ACTION_IDS) {
    const binding = wanted(action);
    if (binding === undefined || binding === null) continue;
    if (bindingProblem(keymap, action, binding) === null) keymap[action] = binding;
  }
  for (const action of KEY_ACTION_IDS) {
    if (wanted(action) !== undefined && keymap[action] !== null) continue;
    if (wanted(action) === null) continue;
    const fallback = parseBinding(KEY_ACTIONS[action].default);
    if (fallback !== null && bindingProblem(keymap, action, fallback) === null) {
      keymap[action] = fallback;
    }
  }
  return keymap;
}

/** The shortcut list under the todos: pairs share a line. */
export function keyLegend(keymap: Keymap): [string, string][] {
  const pair = (a: KeyAction, b: KeyAction, does: string): [string, string] | null => {
    const first = keymap[a];
    const second = keymap[b];
    if (first === null && second === null) return null;
    if (first === null || second === null) return [showBinding(first ?? second), does];
    // "Shift+↑ ↓" when only the key differs.
    const sameModifiers = first.alt === second.alt && first.shift === second.shift;
    return [
      sameModifiers
        ? `${showBinding(first)} ${ARROWS[second.key] ?? second.key}`
        : `${showBinding(first)} ${showBinding(second)}`,
      does,
    ];
  };
  const one = (action: KeyAction, does: string): [string, string] | null =>
    keymap[action] === null ? null : [showBinding(keymap[action]), does];
  return [
    pair("todoPrev", "todoNext", "todo"),
    pair("optionPrev", "optionNext", "option"),
    pair("questionPrev", "questionNext", "question"),
    one("send", "send and dismiss"),
    one("sendOnly", "send only"),
    pair("detailsOpen", "detailsClose", "details"),
    pair("historyOpen", "historyClose", "history"),
    one("note", "note"),
  ].filter((entry): entry is [string, string] => entry !== null);
}
