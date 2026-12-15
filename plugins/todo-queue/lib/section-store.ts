// Which todos have their Details or History open, kept in the browser. A card
// is built again whenever the user comes back to the queue, so without this
// every section they opened would be shut again.

/** A section of a todo card that the user can open and shut. */
export type CardSection = "details" | "history";

/** At most this many open todos are kept per section; the oldest go first. */
export const MAX_OPEN_SECTIONS = 200;

type OpenSections = Record<CardSection, number[]>;

function keyOf(pluginId: string): string {
  return `${pluginId}:open-sections`;
}

function ids(value: unknown): number[] {
  return Array.isArray(value)
    ? value
        .filter((id): id is number => Number.isInteger(id))
        .slice(-MAX_OPEN_SECTIONS)
    : [];
}

function load(pluginId: string): OpenSections {
  try {
    const raw = window.localStorage.getItem(keyOf(pluginId));
    const stored: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof stored !== "object" || stored === null) return { details: [], history: [] };
    const { details, history } = stored as Record<string, unknown>;
    return { details: ids(details), history: ids(history) };
  } catch {
    // Unreadable or blocked storage only costs the remembered sections.
    return { details: [], history: [] };
  }
}

/** Whether the user left this section of the todo open. */
export function isSectionOpen(
  pluginId: string,
  section: CardSection,
  todoId: number,
): boolean {
  return load(pluginId)[section].includes(todoId);
}

/** Remember that the user opened or shut this section of the todo. */
export function saveSectionOpen(
  pluginId: string,
  section: CardSection,
  todoId: number,
  open: boolean,
): void {
  const stored = load(pluginId);
  const others = stored[section].filter((id) => id !== todoId);
  stored[section] = open ? [...others, todoId].slice(-MAX_OPEN_SECTIONS) : others;
  try {
    window.localStorage.setItem(keyOf(pluginId), JSON.stringify(stored));
  } catch {
    // Same as above: the section still opens, it is only not remembered.
  }
}
