// Switches for the plugin's screens and menus. The server declares them as
// settings, so they show on the plugin's settings page; the app reads them to
// leave a part out. All are on by default. Shared by the server and the app,
// so it must not import the server SDK.

interface UiSwitch {
  label: string;
  description: string;
}

/**
 * Each switch, in the order the settings page lists them. A label starts with
 * its group, because BB lists plugin settings without headings.
 */
export const UI_SWITCHES = {
  showSidebarBadge: {
    label: "Where todos show · Count on the sidebar's Todos icon",
    description:
      "The number of open todos next to Todos in the sidebar. Red when one is urgent. The Todos page itself stays.",
  },
  showThreadTab: {
    label: "Where todos show · Todos tab in a thread",
    description: "The tab in a thread's side panel with that thread's todos.",
  },
  showComposerChip: {
    label: "Where todos show · Count above the composer",
    description: "A chip above a thread's message box that opens its Todos tab.",
  },
  showThreadRowCount: {
    label: "Where todos show · Count on thread rows",
    description: "The open count next to a thread in the sidebar and thread lists.",
  },
  replyLinks: {
    label: "Where todos show · Links on agents' reply lines",
    description:
      "An agent ends its reply to a todo with a line naming the todo. On: the todo's number opens it in the thread's Todos tab. Off: the line is plain text.",
  },
  todoFromMessage: {
    label: "Chat menus · Create a todo from a message",
    description: "The Create a todo row in a chat message's menu.",
  },
  todoFromSelection: {
    label: "Chat menus · Create a todo from selected text",
    description:
      "Create a todo in the menu that appears when you select text in an agent's message. The todo is about that passage only.",
  },
  showLatest: {
    label: "Todo cards · Newest message under the title",
    description: "The agent's latest update or reply, shown under a todo's title.",
  },
  showHistory: {
    label: "Todo cards · History",
    description: "The folded history under a todo: updates, your notes and the agent's replies.",
  },
  keepDrafts: {
    label: "Todo cards · Keep unsent answers in this browser",
    description:
      "What you picked or typed and did not send yet survives a reload. Off: nothing is kept, and kept answers are deleted.",
  },
  hotkeys: {
    label: "Keyboard · Shortcuts",
    description:
      "The keys of the todo lists; change them under Keyboard shortcuts below. Off: keys keep their usual job, and Enter in a note field starts a new line.",
  },
  hotkeyLegend: {
    label: "Keyboard · List the shortcuts under the list",
    description: "The line of keys at the bottom while a todo is selected.",
  },
} as const satisfies Record<string, UiSwitch>;

export type UiSwitchKey = keyof typeof UI_SWITCHES;
export type UiPrefs = Record<UiSwitchKey, boolean>;

/** The switches as BB setting descriptors, all on by default. */
export function uiSettingDescriptors(): {
  [K in UiSwitchKey]: {
    type: "boolean";
    label: string;
    description: string;
    default: true;
  };
} {
  const entries = Object.entries(UI_SWITCHES).map(([key, entry]) => [
    key,
    { type: "boolean" as const, ...entry, default: true as const },
  ]);
  return Object.fromEntries(entries) as ReturnType<typeof uiSettingDescriptors>;
}

/** The switches from stored setting values. A missing or odd value counts as on. */
export function readUiPrefs(
  values: Record<string, string | number | boolean> | undefined,
): UiPrefs {
  const prefs = {} as UiPrefs;
  for (const key of Object.keys(UI_SWITCHES) as UiSwitchKey[]) {
    prefs[key] = values?.[key] !== false;
  }
  return prefs;
}
