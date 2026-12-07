// One todo as a card: the ask, the recommendation pyramid, its questions with
// their options, and the controls to answer them. Finished todos show their
// outcome instead.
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
  asksInTitle,
  type Todo,
  type TodoPriority,
  type TodoQuestion,
} from "../shared/model";

export type Freshness = "new" | "updated";

/** The user's answer to one question, as the card sends it. */
export interface AnswerInput {
  option: number | null;
  text: string | null;
}

export interface TodoCardActions {
  /** One answer per question of the todo, in order. */
  answer(todo: Todo, answers: AnswerInput[]): Promise<void>;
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
    // With several questions each one shows its own answer above.
    const only = todo.questions.length === 1 ? todo.answers?.[0] : undefined;
    const label = only?.optionLabel ?? null;
    headline = label === null ? `You answered${when}` : `You chose "${label}"${when}`;
    body = only?.text ?? null;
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

/** What the user has entered so far for one question. */
interface AnswerDraft {
  /** The question this draft belongs to, to tell when an update replaced it. */
  ask: string | null;
  option: number | null;
  text: string;
  noteOpen: boolean;
}

function QuestionHeading({ position, ask }: { position: number; ask: string }) {
  return (
    <p className="text-sm font-medium leading-snug text-foreground">
      <span className="text-muted-foreground">{position}.</span> {ask}
    </p>
  );
}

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
  const { questions } = todo;
  const several = questions.length > 1;
  const only = several ? undefined : questions[0];
  // One option alone needs no list: the send button carries its label.
  const singleOption = only !== undefined && only.options.length === 1;
  const blank = (question: TodoQuestion): AnswerDraft => ({
    ask: question.ask,
    option: null,
    text: "",
    // With no options the text is the answer, so its field is always shown.
    noteOpen: question.options.length === 0,
  });
  const [drafts, setDrafts] = useState<AnswerDraft[]>(() => questions.map(blank));
  const [confirmingDismiss, setConfirmingDismiss] = useState(false);

  // An update can reorder or replace questions and options. A pick made
  // against the old list must not carry over to whatever now sits at that
  // position; text typed for a question that is still there is kept.
  const questionsKey = JSON.stringify(
    questions.map((question) => [
      question.ask,
      question.options.map((entry) => entry.label),
    ]),
  );
  useEffect(() => {
    setDrafts((previous) =>
      questions.map((question, index) => {
        const before = previous[index];
        const fresh = blank(question);
        return before === undefined || before.ask !== question.ask
          ? fresh
          : {
              ...fresh,
              text: before.text,
              noteOpen: fresh.noteOpen || before.noteOpen,
            };
      }),
    );
    // The key stands for the questions' content.
  }, [questionsKey]);

  const edit = (index: number, change: Partial<AnswerDraft>) => {
    setDrafts((previous) =>
      previous.map((draft, at) => (at === index ? { ...draft, ...change } : draft)),
    );
  };
  const answers = questions.map((question, index) => {
    const draft = drafts[index] ?? blank(question);
    const trimmed = draft.text.trim();
    return {
      option: singleOption ? 1 : draft.option,
      text: trimmed === "" ? null : trimmed,
    };
  });
  const answeredCount = answers.filter(
    (answer) => answer.option !== null || answer.text !== null,
  ).length;
  const canSend = answeredCount === questions.length;
  const send = () => {
    run(() => actions.answer(todo, answers));
  };
  const first = answers[0];
  const sendLabel = several
    ? "Send answers"
    : singleOption
      ? (only?.options[0]?.label ?? "Send")
      : first?.option === null &&
          first.text !== null &&
          (only?.options.length ?? 0) > 0
        ? "Send as free text"
        : "Send answer";
  // The footer's note button serves a todo with one question; with several,
  // each question has its own.
  const footerNote =
    !several && only !== undefined && !(drafts[0]?.noteOpen ?? false);
  const dismissNote = several ? null : (first?.text ?? null);

  return (
    <div className={several ? "space-y-3" : "space-y-2"}>
      {questions.map((question, index) => {
        const draft = drafts[index] ?? blank(question);
        const hasOptions = question.options.length > 0;
        const position = index + 1;
        const ask = question.ask ?? todo.title;
        return (
          <div
            key={`${position}:${ask}`}
            role={several ? "group" : undefined}
            aria-label={several ? `Question ${position}: ${ask}` : undefined}
            className="space-y-1.5"
          >
            {several ? <QuestionHeading position={position} ask={ask} /> : null}
            {hasOptions && !singleOption ? (
              <ul
                role="radiogroup"
                aria-label={several ? `Options for question ${position}` : "Options"}
                className="space-y-1.5"
              >
                {question.options.map((entry, at) => {
                  const pick = at + 1;
                  return (
                    <OptionRow
                      key={entry.label}
                      label={entry.label}
                      detail={entry.detail}
                      recommended={pick === question.recommended}
                      chosen={false}
                      selected={draft.option === pick}
                      onSelect={() =>
                        edit(index, {
                          option: draft.option === pick ? null : pick,
                        })
                      }
                    />
                  );
                })}
              </ul>
            ) : null}
            {draft.noteOpen ? (
              <textarea
                value={draft.text}
                onChange={(event) => edit(index, { text: event.target.value })}
                maxLength={MAX_ANSWER_TEXT}
                rows={hasOptions ? 2 : 3}
                disabled={busy}
                aria-label={
                  (hasOptions ? "Note" : "Your answer") +
                  (several ? ` for question ${position}` : "")
                }
                placeholder={
                  hasOptions
                    ? "Add a note, or type your own answer instead of picking"
                    : "Type your answer"
                }
                className={TEXTAREA_CLASS}
              />
            ) : several ? (
              <button
                type="button"
                onClick={() => edit(index, { noteOpen: true })}
                aria-label={`Add note for question ${position}`}
                className="flex cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <Icon name="Edit" className="size-3.5" aria-hidden />
                Add note
              </button>
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !canSend} onClick={send}>
          {sendLabel}
        </Button>
        {footerNote ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => edit(0, { noteOpen: true })}
          >
            <Icon name="Edit" aria-hidden />
            Add note
          </Button>
        ) : null}
        {several && !canSend ? (
          <span className="text-xs text-muted-foreground">
            {answeredCount} of {questions.length} answered
          </span>
        ) : null}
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
              onClick={() => run(() => actions.dismiss(todo, dismissNote))}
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

/** The questions of a finished todo, each with what the user answered. */
function AnsweredQuestions({ todo }: { todo: Todo }) {
  const titled = asksInTitle(todo);
  const several = todo.questions.length > 1;
  return (
    <>
      {todo.questions.map((question, index) => {
        const position = index + 1;
        const ask = question.ask ?? todo.title;
        const answer = todo.answers?.[index];
        // One option alone is not a choice worth listing.
        const listed = question.options.length > 1;
        // A todo with one question shows its text answer in the outcome box.
        const text = several ? (answer?.text ?? null) : null;
        if (titled && !listed) return null;
        return (
          <div key={`${position}:${ask}`} className="space-y-1.5">
            {titled ? null : <QuestionHeading position={position} ask={ask} />}
            {listed ? (
              <ul
                aria-label={several ? `Options for question ${position}` : "Options"}
                className="space-y-1.5"
              >
                {question.options.map((entry, at) => (
                  <OptionRow
                    key={entry.label}
                    label={entry.label}
                    detail={entry.detail}
                    recommended={at + 1 === question.recommended}
                    chosen={answer?.option === at + 1}
                    selected={false}
                  />
                ))}
              </ul>
            ) : null}
            {text === null ? null : (
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                <span className="font-medium text-foreground">
                  {answer?.option === null ? "Your answer: " : "Your note: "}
                </span>
                {text}
              </p>
            )}
          </div>
        );
      })}
    </>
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
          <AnsweredQuestions todo={todo} />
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
