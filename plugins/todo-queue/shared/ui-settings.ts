// Switches for the plugin's screens and menus. They sit under their own
// headings on the plugin's settings page, so the plugin stores them itself
// instead of in BB's flat settings list. The server keeps them; the app reads
// them to leave a part out. All are on by default. Shared by the server and
// the app, so it must not import the server SDK.

interface UiSwitch {
  label: string;
  description: string;
}

/** Each switch, in the order its section lists them. */
export const UI_SWITCHES = {
  showSidebarBadge: {
    label: "Count on the sidebar's Todos icon",
    description:
      "The number of open todos next to Todos in the sidebar. Red when one is urgent. The Todos page itself stays.",
  },
  showThreadTab: {
    label: "Todos tab in a thread",
    description: "The tab in a thread's side panel with that thread's todos.",
  },
  showComposerChip: {
    label: "Count above the composer",
    description: "A chip above a thread's message box that opens its Todos tab.",
  },
  showThreadRowCount: {
    label: "Count on thread rows",
    description: "The open count next to a thread in the sidebar and thread lists.",
  },
  replyLinks: {
    label: "Links on agents' reply lines",
    description:
      "An agent ends its reply to a todo with a line naming the todo. On: the todo's number opens it in the thread's Todos tab. Off: the line is plain text.",
  },
  todoFromMessage: {
    label: "Create a todo from a message",
    description: "The Create a todo row in a chat message's menu.",
  },
  todoFromSelection: {
    label: "Create a todo from selected text",
    description:
      "Create a todo in the menu that appears when you select text in an agent's message. The todo is about that passage only.",
  },
  showLatest: {
    label: "Newest message under the title",
    description: "The agent's latest update or reply, shown under a todo's title.",
  },
  showHistory: {
    label: "History",
    description: "The folded history under a todo: updates, your notes and the agent's replies.",
  },
  keepDrafts: {
    label: "Keep unsent answers in this browser",
    description:
      "What you picked or typed and did not send yet survives a reload. Off: nothing is kept, and kept answers are deleted.",
  },
  hotkeys: {
    label: "Shortcuts",
    description:
      "The keys of the todo lists. Off: keys keep their usual job, and Enter in a note field starts a new line.",
  },
  hotkeyLegend: {
    label: "List the shortcuts under the list",
    description: "The line of keys at the bottom while a todo is selected.",
  },
} as const satisfies Record<string, UiSwitch>;

export type UiSwitchKey = keyof typeof UI_SWITCHES;
export type UiPrefs = Record<UiSwitchKey, boolean>;

export const UI_SWITCH_KEYS = Object.keys(UI_SWITCHES) as UiSwitchKey[];

/** The headed sections of the settings page, in order, and their switches. */
export const UI_SECTIONS = [
  {
    id: "where",
    title: "Where todos show",
    description: "The places outside the Todos page that show todos or their count.",
    switches: [
      "showSidebarBadge",
      "showThreadTab",
      "showComposerChip",
      "showThreadRowCount",
      "replyLinks",
    ],
  },
  {
    id: "chat",
    title: "Chat menus",
    description: "Ways to turn a chat message into a todo.",
    switches: ["todoFromMessage", "todoFromSelection"],
  },
  {
    id: "cards",
    title: "Todo cards",
    description: "What a todo shows, and what it keeps.",
    switches: ["showLatest", "showHistory", "keepDrafts"],
  },
  {
    id: "keys",
    title: "Keyboard",
    description: "The keys of the todo lists, on the Todos page and in a thread's tab.",
    switches: ["hotkeys", "hotkeyLegend"],
  },
] as const satisfies readonly {
  id: string;
  title: string;
  description: string;
  switches: readonly UiSwitchKey[];
}[];

export type UiSectionId = (typeof UI_SECTIONS)[number]["id"];

/** The stored form: a switch left out is on. */
export type StoredUiPrefs = Partial<Record<string, boolean>>;

/** The switches from their stored form. A missing or odd value counts as on. */
export function readUiPrefs(stored: StoredUiPrefs | null | undefined): UiPrefs {
  const prefs = {} as UiPrefs;
  for (const key of UI_SWITCH_KEYS) prefs[key] = stored?.[key] !== false;
  return prefs;
}
