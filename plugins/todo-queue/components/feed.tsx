// What happened to the todos, one row per message or update, newest first.
import { useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { relativeTime, splitChoices, type FeedEvent, type FeedKind } from "@/lib/queue";
import { cn } from "@/lib/utils";
import { isDeferred, previewLine, type Todo } from "../shared/model";
import { ReplyBox, ReplyPill, useQuotableSelection, type QuoteSpot } from "./quote-reply";
import { RichText, type LinkContext } from "./rich-text";
import {
  ClampedEntry,
  GOOD_BORDER,
  GOOD_FILL,
  HISTORY_ICON,
  HISTORY_WHO,
  Pill,
} from "./todo-card";

export const FEED_WHO: Record<FeedKind, string> = {
  ...HISTORY_WHO,
  filed: "New todo",
  dismiss: "You dismissed",
  withdraw: "Agent withdrew",
};

export const FEED_ICON: Record<FeedKind, string> = {
  ...HISTORY_ICON,
  filed: "ListTodo",
  note: "Sent",
  answer: "Check",
  dismiss: "X",
  withdraw: "X",
};

const LINK =
  "cursor-pointer rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** Where the todo stands now, whatever the row tells about. */
function StateChip({ todo, nowMs }: { todo: Todo; nowMs: number }) {
  const [label, tone] =
    todo.status === "answered"
      ? ["Answered", cn(GOOD_BORDER, GOOD_FILL, "text-foreground")]
      : todo.status === "dismissed"
        ? ["Dismissed", "border-border text-muted-foreground"]
        : todo.status === "withdrawn"
          ? ["Withdrawn", "border-border text-muted-foreground"]
          : isDeferred(todo, nowMs)
            ? ["Deferred", "border-border text-muted-foreground"]
            : ["Open", "border-primary/40 bg-primary/10 text-primary"];
  return (
    <Pill className={tone}>
      <span data-testid="todo-state">{label}</span>
    </Pill>
  );
}

/** A reply to the whole message quotes this much of it. */
const QUOTE_CHARS = 200;

interface FeedProps {
  nowMs: number;
  links: LinkContext;
  /** The todo's project and thread; null in a thread's own tab. */
  placeLabel(todo: Todo): string | null;
  /** Show the todo in full. `from` is the control to come back to. */
  onOpen(todo: Todo, from: HTMLElement): void;
  onOpenThread(todo: Todo, messageSeq?: number): void;
  /** Send the todo's thread a question; rejects when it did not go out. */
  onReply(todo: Todo, text: string): Promise<void>;
  pendingMark(event: FeedEvent): PendingMark | null;
  onMark(event: FeedEvent, unread: boolean): void;
  /** The user opened a message of the agent in full, or folded it again. */
  onReading(event: FeedEvent, reading: boolean): void;
}

function FeedRow({
  event,
  nowMs,
  links,
  placeLabel,
  onOpen,
  onOpenThread,
  onReply,
  pendingMark,
  onMark,
  onReading,
}: FeedProps & { event: FeedEvent }) {
  const { todo, kind, entry } = event;
  const fromAgent = entry.by === "agent";
  const row = useRef<HTMLLIElement>(null);
  const [spot, clearSpot] = useQuotableSelection(row, true);
  const [replying, setReplying] = useState<QuoteSpot | null>(null);
  const rowWidth = row.current?.clientWidth ?? 0;
  const replyToAll = (button: HTMLElement) => {
    const box = row.current?.getBoundingClientRect();
    if (box === undefined) return;
    const said = previewLine(entry.text) || todo.title;
    setReplying({
      text: said.length > QUOTE_CHARS ? `${said.slice(0, QUOTE_CHARS).trimEnd()}…` : said,
      top: button.getBoundingClientRect().bottom - box.top + 6,
      left: box.width,
      right: box.width,
      range: null,
    });
  };
  const place = placeLabel(todo);
  const pending = pendingMark(event);
  // Shown as asked for at once; it blinks until the server agrees.
  const unread = pending?.unread ?? event.unread;
  const { messageSeq } = entry;
  return (
    <li
      ref={row}
      data-kind={kind}
      data-todo={todo.id}
      data-leaving={pending?.leaves ? "true" : undefined}
      className={cn(
        "relative flex gap-3 px-4 py-5 text-xs text-muted-foreground transition-opacity duration-500",
        pending?.leaves ? "opacity-30" : "",
      )}
    >
      <Icon
        name={FEED_ICON[kind]}
        fallback="MessageSquare"
        // In a narrow feed the text goes under the icon, over the full width.
        className="mt-0.5 size-3.5 shrink-0 @max-lg:absolute @max-lg:left-4 @max-lg:top-5"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[11px] @max-lg:pl-6.5">
          {fromAgent ? (
            <button
              type="button"
              aria-label={`Mark todo ${todo.id} as ${unread ? "read" : "unread"}`}
              title={unread ? "Unread. Click to mark as read" : "Read. Click to mark as unread"}
              aria-busy={pending === null ? undefined : true}
              onClick={() => {
                if (pending === null) onMark(event, !unread);
              }}
              // Larger than the dot it shows, to be easy to hit.
              className={cn(
                LINK,
                "group -my-1.5 -ml-1.5 flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-state-hover",
              )}
            >
              <span
                className={cn(
                  "size-2 rounded-full transition-transform group-hover:scale-125",
                  unread ? "bg-destructive" : "bg-muted-foreground/60",
                  pending === null ? "" : "animate-pulse",
                )}
              />
            </button>
          ) : null}
          <span className="shrink-0">
            <span className="font-medium text-foreground">{FEED_WHO[kind]}</span> ·{" "}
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
        <div className="mt-3 flex items-start gap-2 @max-lg:flex-wrap">
          <button
            type="button"
            aria-label={`Open todo ${todo.id}: ${todo.title}`}
            onClick={(event) => onOpen(todo, event.currentTarget)}
            className={cn(
              LINK,
              "min-w-0 break-words text-left text-[15px] font-semibold leading-snug text-foreground hover:underline",
            )}
          >
            <span className="font-normal text-muted-foreground">#{todo.id}</span>{" "}
            {todo.title}
          </button>
          <StateChip todo={todo} nowMs={nowMs} />
        </div>
        <div className="mt-2.5 flex items-end gap-4 @max-lg:flex-wrap @max-lg:items-start @max-lg:gap-2">
          {/* The size container keeps a wide table inside the row. */}
          <div className="peer min-w-0 flex-1 [container-type:inline-size] @max-lg:basis-full">
            {entry.text === "" && (entry.images ?? []).length === 0 ? null : (
              <ClampedEntry
                todo={todo}
                entry={entry}
                links={links}
                render={(text) =>
                  splitChoices(text, todo).map((part, index) => {
                    const words = (
                      <RichText key={index} text={part.text} todo={todo} links={links} />
                    );
                    return part.choice ? (
                      // Not text-foreground: the soft message around it mutes that.
                      <strong key={index} className="font-semibold text-(--foreground)">
                        {words}
                      </strong>
                    ) : (
                      words
                    );
                  })
                }
                roomy
                onExpand={fromAgent ? (expanded) => onReading(event, expanded) : undefined}
              />
            )}
          </div>
          <button
            type="button"
            data-no-quote
            aria-label="Reply"
            title="Reply in the thread"
            onClick={(event) => replyToAll(event.currentTarget)}
            className={cn(
              LINK,
              "-mb-1 flex h-7 shrink-0 items-center gap-1 border border-border px-2 font-medium hover:bg-state-hover hover:text-foreground",
              // Under a message of the full width, or beside its More or Less.
              "@max-lg:ml-auto @max-lg:peer-has-[>button]:-mt-7.5",
            )}
          >
            <Icon name="MessageSquare" className="size-3.5" aria-hidden />
            Reply
          </button>
        </div>
      </div>
      {spot === null || replying !== null ? null : (
        <ReplyPill
          spot={spot}
          cardWidth={rowWidth}
          onOpen={() => {
            setReplying(spot);
            clearSpot();
            document.getSelection()?.removeAllRanges();
          }}
        />
      )}
      {replying === null ? null : (
        <ReplyBox
          spot={replying}
          cardWidth={rowWidth}
          todoId={todo.id}
          send={(text) => onReply(todo, text)}
          onClose={() => setReplying(null)}
        />
      )}
    </li>
  );
}

/** A click on a dot the server has not confirmed yet. */
export interface PendingMark {
  /** What the message is about to be. */
  unread: boolean;
  /** True when the filters will then drop the row. */
  leaves: boolean;
}

export function Feed({
  events,
  compact,
  ...rest
}: FeedProps & {
  events: readonly FeedEvent[];
  /** True in a thread's tab, which has a smaller padding than the page. */
  compact: boolean;
}) {
  return (
    <ol
      aria-label="Feed"
      // On a phone it reaches both edges of the screen, over that padding.
      className={cn(
        "divide-y divide-border rounded-lg border border-border @container max-md:rounded-none max-md:border-x-0",
        compact ? "max-md:-mx-3" : "max-md:-mx-4",
      )}
    >
      {events.map((event) => (
        <FeedRow key={event.key} event={event} {...rest} />
      ))}
    </ol>
  );
}
