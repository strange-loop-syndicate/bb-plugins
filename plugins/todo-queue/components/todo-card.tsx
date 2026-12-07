// One todo as a card: the ask, the recommendation pyramid, the options, and
// the controls to answer it. Finished todos show their outcome instead.
import { useEffect, useState, type ReactNode } from "react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/queue";
import {
  MAX_ANSWER_TEXT,
  PRIORITY_INFO,
  TYPE_INFO,
  type Todo,
  type TodoPriority,
} from "../shared/model";

export type Freshness = "new" | "updated";

export interface TodoCardActions {
  answer(todo: Todo, option: number | null, text: string | null): Promise<void>;
  dismiss(todo: Todo, note: string | null): Promise<void>;
  redeliver(todo: Todo): Promise<void>;
  openThread(todo: Todo): void;
}

const PRIORITY_TONE: Record<TodoPriority, string> = {
  urgent: "border-destructive/40 bg-destructive/10 text-destructive",
  high: "border-amber-500/40 bg-amber-500/10 text-amber-600",
  normal: "border-border text-muted-foreground",
};

function Pill({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium leading-none",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * The Minto pyramid: the recommended answer on top, the points that support
 * it in one row beneath. The row wraps into a column in a narrow panel.
 */
export function Pyramid({
  recommendation,
  points,
}: {
  recommendation: string;
  points: string[];
}) {
  return (
    <div
      className="overflow-hidden rounded-md border border-border"
      data-testid="pyramid"
    >
      <div className="flex items-start gap-2 bg-state-hover px-3 py-2">
        <Icon
          name="Target"
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <p className="min-w-0 text-sm font-medium text-foreground">
          <span className="sr-only">Recommendation: </span>
          {recommendation}
        </p>
      </div>
      {points.length === 0 ? null : (
        <ul
          aria-label="Supporting points"
          className="grid gap-px border-t border-border bg-border [grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))]"
        >
          {points.map((point) => (
            <li
              key={point}
              className="bg-card px-3 py-2 text-xs leading-snug text-muted-foreground"
            >
              {point}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OptionRow({
  label,
  detail,
  recommended,
  chosen,
  selected,
  onSelect,
}: {
  label: string;
  detail: string | null;
  recommended: boolean;
  /** The option the user answered with, on a finished todo. */
  chosen: boolean;
  selected: boolean;
  /** Absent on a finished todo, where options are a record, not a control. */
  onSelect?: () => void;
}) {
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
          selected || chosen ? "border-foreground" : "border-input",
        )}
      >
        {selected || chosen ? (
          <span className="size-2 rounded-full bg-foreground" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium text-foreground">{label}</span>
          {recommended ? (
            <Pill className="border-border text-muted-foreground">
              <Icon name="Star" className="size-3" aria-hidden />
              Recommended
            </Pill>
          ) : null}
          {chosen ? (
            <Pill className="border-foreground text-foreground">Your answer</Pill>
          ) : null}
        </span>
        {detail === null ? null : (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
    </>
  );
  const frame = "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left";
  if (onSelect === undefined) {
    return (
      <li className={cn(frame, chosen ? "border-foreground" : "border-border")}>
        {body}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className={cn(
          frame,
          "cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          selected
            ? "border-foreground bg-state-active"
            : "border-border hover:bg-state-hover",
        )}
      >
        {body}
      </button>
    </li>
  );
}

const DELIVERY_TEXT = {
  sent: "Sent to the thread",
  queued: "Queued for the thread",
  deferred: "Held for the thread",
  failed: "Not delivered to the thread",
} as const;

function Outcome({
  todo,
  nowMs,
  busy,
  onRedeliver,
}: {
  todo: Todo;
  nowMs: number;
  busy: boolean;
  onRedeliver(): void;
}) {
  const when =
    todo.closedAtMs === null ? "" : ` ${relativeTime(todo.closedAtMs, nowMs)}`;
  let headline: string;
  let body: string | null = null;
  if (todo.status === "answered") {
    const label = todo.answer?.optionLabel ?? null;
    headline = label === null ? `You answered${when}` : `You chose "${label}"${when}`;
    body = todo.answer?.text ?? null;
  } else if (todo.status === "dismissed") {
    headline = `You dismissed this${when}`;
    body = todo.closeReason;
  } else {
    headline = `Withdrawn by the agent${when}`;
    body = todo.closeReason;
  }
  return (
    <div
      className="rounded-md border border-border px-3 py-2 text-sm"
      data-testid="outcome"
    >
      <p className="font-medium text-foreground">{headline}</p>
      {body === null ? null : (
        <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
          {body}
        </p>
      )}
      {todo.delivery === null ? null : (
        <p
          className={cn(
            "mt-1 flex flex-wrap items-center gap-2 text-xs",
            todo.delivery === "failed"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          <span>
            {DELIVERY_TEXT[todo.delivery]}
            {todo.delivery === "failed" && todo.deliveryError !== null
              ? `: ${todo.deliveryError}`
              : ""}
          </span>
          {todo.delivery === "failed" ? (
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2"
              disabled={busy}
              onClick={onRedeliver}
            >
              Send again
            </Button>
          ) : null}
        </p>
      )}
    </div>
  );
}

function Disclosure({
  label,
  children,
}: {
  label: string;
  /** Rendered only while open, so a folded card mounts nothing heavy. */
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <Icon
          name={open ? "ChevronDown" : "ChevronRight"}
          className="size-3.5"
          aria-hidden
        />
        {label}
      </button>
      {open ? <div className="mt-2">{children()}</div> : null}
    </div>
  );
}

const TEXTAREA_CLASS =
  "block w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

function AnswerForm({
  todo,
  busy,
  run,
  actions,
}: {
  todo: Todo;
  busy: boolean;
  run(work: () => Promise<void>): void;
  actions: TodoCardActions;
}) {
  const hasOptions = todo.options.length > 0;
  const singleOption = todo.options.length === 1;
  const [selected, setSelected] = useState<number | null>(null);
  const [text, setText] = useState("");
  // With no options the text is the answer, so its field is always shown.
  const [noteOpen, setNoteOpen] = useState(!hasOptions);
  const [confirmingDismiss, setConfirmingDismiss] = useState(false);

  // An update can reorder or replace the options; a selection made against
  // the old list must not carry over to whatever now sits at that position.
  const optionsKey = todo.options.map((entry) => entry.label).join("\n");
  useEffect(() => {
    setSelected(null);
  }, [optionsKey]);

  const trimmed = text.trim();
  const option = singleOption ? 1 : selected;
  const canSend = hasOptions ? option !== null || trimmed !== "" : trimmed !== "";
  const send = () => {
    run(() => actions.answer(todo, option, trimmed === "" ? null : trimmed));
  };
  const sendLabel = singleOption
    ? (todo.options[0]?.label ?? "Send")
    : option === null && trimmed !== "" && hasOptions
      ? "Send as free text"
      : "Send answer";

  return (
    <div className="space-y-2">
      {hasOptions && !singleOption ? (
        <ul role="radiogroup" aria-label="Options" className="space-y-1.5">
          {todo.options.map((entry, index) => {
            const position = index + 1;
            return (
              <OptionRow
                key={entry.label}
                label={entry.label}
                detail={entry.detail}
                recommended={position === todo.recommended}
                chosen={false}
                selected={selected === position}
                onSelect={() =>
                  setSelected((current) => (current === position ? null : position))
                }
              />
            );
          })}
        </ul>
      ) : null}
      {noteOpen ? (
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_ANSWER_TEXT}
          rows={hasOptions ? 2 : 3}
          disabled={busy}
          aria-label={hasOptions ? "Note" : "Your answer"}
          placeholder={
            hasOptions
              ? "Add a note, or type your own answer instead of picking"
              : "Type your answer"
          }
          className={TEXTAREA_CLASS}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !canSend} onClick={send}>
          {sendLabel}
        </Button>
        {noteOpen ? null : (
          <Button size="sm" variant="ghost" onClick={() => setNoteOpen(true)}>
            <Icon name="Edit" aria-hidden />
            Add note
          </Button>
        )}
        <span className="flex-1" />
        {confirmingDismiss ? (
          <>
            <span className="text-xs text-muted-foreground">
              Close without answering?
            </span>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                run(() => actions.dismiss(todo, trimmed === "" ? null : trimmed))
              }
            >
              Dismiss todo
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirmingDismiss(false)}
            >
              Keep
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => setConfirmingDismiss(true)}
          >
            Dismiss
          </Button>
        )}
      </div>
    </div>
  );
}

export function TodoCard({
  todo,
  freshness,
  threadLabel,
  projectLabel,
  showThread,
  nowMs,
  actions,
}: {
  todo: Todo;
  freshness: Freshness | null;
  threadLabel: string;
  projectLabel: string | null;
  /** False inside a thread's own tab, where naming the thread is noise. */
  showThread: boolean;
  nowMs: number;
  actions: TodoCardActions;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    work()
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => setBusy(false));
  };

  const type = TYPE_INFO[todo.type];
  const open = todo.status === "open";
  const updated = todo.revision > 1;

  return (
    <article
      aria-label={`Todo ${todo.id}: ${todo.title}`}
      data-todo-id={todo.id}
      className={cn(
        "space-y-2.5 rounded-lg border bg-card p-3",
        open && todo.priority === "urgent"
          ? "border-destructive/50"
          : "border-border",
        open ? "" : "opacity-90",
      )}
    >
      <header className="flex flex-wrap items-center gap-1.5">
        <Pill className="border-border text-foreground">
          <Icon name={type.icon} fallback="ListTodo" className="size-3" aria-hidden />
          {type.label}
        </Pill>
        {todo.priority === "normal" ? null : (
          <Pill className={PRIORITY_TONE[todo.priority]}>
            {PRIORITY_INFO[todo.priority].label}
          </Pill>
        )}
        {freshness === null ? null : (
          <Pill className="border-primary/40 bg-primary/10 text-primary">
            {freshness === "new" ? "New" : "Updated"}
          </Pill>
        )}
        {todo.threadArchived ? (
          <Pill className="border-border text-muted-foreground">
            Thread archived
          </Pill>
        ) : null}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          #{todo.id} · {relativeTime(todo.createdAtMs, nowMs)}
        </span>
      </header>

      <h3 className="text-sm font-semibold leading-snug text-foreground">
        {todo.title}
      </h3>

      {showThread ? (
        <button
          type="button"
          onClick={() => actions.openThread(todo)}
          className="flex max-w-full cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon name="MessageSquare" className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {projectLabel === null ? "" : `${projectLabel} › `}
            {threadLabel}
          </span>
        </button>
      ) : null}

      {updated && todo.changeNote !== null ? (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            Updated {relativeTime(todo.updatedAtMs, nowMs)}:
          </span>{" "}
          {todo.changeNote}
        </p>
      ) : null}

      {todo.recommendation === null ? null : (
        <Pyramid recommendation={todo.recommendation} points={todo.points} />
      )}

      {open ? (
        <AnswerForm todo={todo} busy={busy} run={run} actions={actions} />
      ) : (
        <>
          {todo.options.length > 1 ? (
            <ul aria-label="Options" className="space-y-1.5">
              {todo.options.map((entry, index) => (
                <OptionRow
                  key={entry.label}
                  label={entry.label}
                  detail={entry.detail}
                  recommended={index + 1 === todo.recommended}
                  chosen={todo.answer?.option === index + 1}
                  selected={false}
                />
              ))}
            </ul>
          ) : null}
          <Outcome
            todo={todo}
            nowMs={nowMs}
            busy={busy}
            onRedeliver={() => run(() => actions.redeliver(todo))}
          />
        </>
      )}

      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {todo.details === null && todo.history.length === 0 ? null : (
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          {todo.details === null ? null : (
            <Disclosure label="Details">
              {() => (
                <Markdown
                  content={todo.details ?? ""}
                  className="text-sm"
                  // Naming the thread lets the UI plugins that render fenced
                  // blocks in chat messages render them here the same way.
                  experimental_message={{
                    id: `todo-${todo.id}-rev-${todo.revision}`,
                    threadId: todo.threadId,
                    turnId: null,
                    projectId: todo.projectId,
                  }}
                />
              )}
            </Disclosure>
          )}
          {todo.history.length === 0 ? null : (
            <Disclosure
              label={`History (${todo.history.length} ${todo.history.length === 1 ? "update" : "updates"})`}
            >
              {() => (
                <ol className="space-y-1 text-xs text-muted-foreground">
                  {[...todo.history].reverse().map((entry) => (
                    <li key={entry.revision}>
                      <span className="text-foreground">
                        {relativeTime(entry.atMs, nowMs)}
                      </span>{" "}
                      — {entry.note}
                    </li>
                  ))}
                </ol>
              )}
            </Disclosure>
          )}
        </div>
      )}
    </article>
  );
}
