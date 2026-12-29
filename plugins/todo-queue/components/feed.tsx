// What happened to the todos, one row per message or update, newest first.
import { Icon } from "@/components/ui/icon";
import { relativeTime, type FeedEvent, type FeedKind } from "@/lib/queue";
import { cn } from "@/lib/utils";
import type { Todo } from "../shared/model";
import { RichText, type LinkContext } from "./rich-text";
import { ClampedEntry, HISTORY_ICON, HISTORY_WHO } from "./todo-card";

const WHO: Record<FeedKind, string> = {
  ...HISTORY_WHO,
  filed: "New todo",
  dismiss: "You dismissed",
  withdraw: "Agent withdrew",
};

const ICON: Record<FeedKind, string> = {
  ...HISTORY_ICON,
  filed: "ListTodo",
  note: "Sent",
  answer: "Check",
  dismiss: "X",
  withdraw: "X",
};

const LINK =
  "cursor-pointer rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function Feed({
  events,
  nowMs,
  links,
  placeLabel,
  onOpen,
  onOpenThread,
}: {
  events: readonly FeedEvent[];
  nowMs: number;
  links: LinkContext;
  /** The todo's project and thread; null in a thread's own tab. */
  placeLabel(todo: Todo): string | null;
  /** Show the todo in full. `from` is the control to come back to. */
  onOpen(todo: Todo, from: HTMLElement): void;
  onOpenThread(todo: Todo, messageSeq?: number): void;
}) {
  return (
    <ol aria-label="Feed" className="divide-y divide-border rounded-lg border border-border">
      {events.map(({ key, todo, kind, entry, unseen }) => {
        const place = placeLabel(todo);
        const { messageSeq } = entry;
        return (
          <li
            key={key}
            data-kind={kind}
            data-todo={todo.id}
            className="flex gap-2.5 px-3 py-2.5 text-xs text-muted-foreground"
          >
            <Icon
              name={ICON[kind]}
              fallback="MessageSquare"
              className="mt-0.5 size-3.5 shrink-0"
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[11px]">
                {unseen ? (
                  <span
                    role="img"
                    aria-label="Not seen yet"
                    title="Not seen yet"
                    className="size-2 shrink-0 rounded-full bg-primary"
                  />
                ) : null}
                <span className="shrink-0">
                  <span className="font-medium text-foreground">{WHO[kind]}</span> ·{" "}
                  {relativeTime(entry.atMs, nowMs)}
                </span>
                {place === null ? null : (
                  <button
                    type="button"
                    title="Open the thread"
                    onClick={() => onOpenThread(todo, messageSeq ?? undefined)}
                    className={cn(LINK, "ml-auto min-w-0 truncate hover:text-foreground")}
                  >
                    {place}
                  </button>
                )}
              </p>
              <button
                type="button"
                aria-label={`Open todo ${todo.id}: ${todo.title}`}
                onClick={(event) => onOpen(todo, event.currentTarget)}
                className={cn(
                  LINK,
                  "mt-0.5 block max-w-full truncate text-left text-sm font-medium text-foreground hover:underline",
                )}
              >
                <span className="font-normal text-muted-foreground">#{todo.id}</span>{" "}
                {todo.title}
              </button>
              {entry.text === "" && (entry.images ?? []).length === 0 ? null : (
                <ClampedEntry
                  todo={todo}
                  entry={entry}
                  links={links}
                  render={(text) => <RichText text={text} todo={todo} links={links} />}
                />
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
