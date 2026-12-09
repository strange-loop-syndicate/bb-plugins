// One todo as a card: the ask, the recommendation pyramid, its questions with
// their options, and the controls to answer them. Finished todos show their
// outcome instead.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { experimental_usePluginId, useSdk } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { loadDraft, saveDraft } from "@/lib/draft-store";
import { useUiPrefs } from "@/hooks/use-ui-prefs";
import { useKeymapValue } from "@/hooks/use-keymap";
import { isActivatedByEnter, ownsKeys } from "@/lib/keys";
import { actionOf, pressed } from "../shared/keymap";
import {
  deferChoices,
  formatWhen,
  relativeTime,
  toLocalInput,
} from "@/lib/queue";
import {
  MAX_ANSWER_IMAGES,
  MAX_ANSWER_TEXT,
  MAX_IMAGE_BYTES,
  PRIORITY_INFO,
  TYPE_INFO,
  asksInTitle,
  awaitsAgent,
  isDeferred,
  stripDirectives,
  type AttachedImage,
  type Todo,
  type TodoHistoryEntry,
  type TodoPriority,
  type TodoQuestion,
} from "../shared/model";
import { RichMarkdown, RichText, type LinkContext } from "./rich-text";
import { ImageStrip, rememberPreview } from "./image-strip";

export type Freshness = "new" | "updated" | "reopened";

const FRESHNESS_LABEL: Record<Freshness, string> = {
  new: "New",
  updated: "Updated",
  reopened: "Reopened",
};

/** The user's answer to one question, as the card sends it. */
export interface AnswerInput {
  option: number | null;
  text: string | null;
  /** Images pasted into the answer, already uploaded to BB. */
  images?: AttachedImage[];
}

export interface TodoCardActions {
  /** One answer per question of the todo, in order. Closes the todo. */
  answer(todo: Todo, answers: AnswerInput[]): Promise<void>;
  /** Send what is filled in so far and keep the todo open. */
  note(todo: Todo, answers: AnswerInput[]): Promise<void>;
  /** Set the todo aside until a time; null brings it back now. */
  defer(todo: Todo, untilMs: number | null): Promise<void>;
  dismiss(todo: Todo, note: string | null): Promise<void>;
  redeliver(todo: Todo): Promise<void>;
  /** Send the thread a question about a closed todo; it stays closed. */
  ask(todo: Todo, text: string): Promise<void>;
  /** Open the todo's thread, at one of its messages when given. */
  openThread(todo: Todo, messageSeq?: number): void;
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
  render = (text) => text,
}: {
  recommendation: string;
  points: string[];
  /** Turns a line into what is shown, to make its references links. */
  render?: (text: string) => ReactNode;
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
          {render(recommendation)}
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
              {render(point)}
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
  /**
   * Absent on a finished todo, where options are a record, not a control.
   * Told whether a pointer made the pick, as opposed to a key on the button.
   */
  onSelect?: (byPointer: boolean) => void;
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
        onClick={(event) => onSelect(event.detail > 0)}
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
  open: controlled,
  onOpenChange,
  children,
}: {
  label: string;
  /** Set, with `onOpenChange`, when the card opens and closes it by key too. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Rendered only while open, so a folded card mounts nothing heavy. */
  children: () => ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const toggle = () => {
    if (onOpenChange === undefined) setOwn(!open);
    else onOpenChange(!open);
  };
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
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

// A quote longer than this is cut, so the user's own words still fit.
const MAX_QUOTE_CHARS = 1500;

/** Selected text as a Markdown quote, one "> " per line. */
export function quoteText(selected: string): string {
  const clean = selected
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t\u00a0]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  const cut =
    clean.length > MAX_QUOTE_CHARS ? `${clean.slice(0, MAX_QUOTE_CHARS).trimEnd()}…` : clean;
  return cut
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** What is typed so far with a quote added after it, ready for the reply. */
function withQuote(text: string, quote: string): string {
  const before = text.trimEnd();
  return `${before === "" ? "" : `${before}\n\n`}${quote}\n\n`.slice(0, MAX_ANSWER_TEXT);
}

/** Selected text on a card, and where to put the button that quotes it. */
interface QuoteSpot {
  text: string;
  top: number;
  left: number;
}

const QUOTE_BUTTON_WIDTH = 88;

/**
 * Text the user selects on the card, outside its fields. The spot outlives a
 * selection that just went away by a moment, so a tap on the button that
 * clears the selection on a touch screen still reaches it.
 */
function useQuotableSelection(
  container: RefObject<HTMLElement | null>,
  enabled: boolean,
): [QuoteSpot | null, () => void] {
  const [spot, setSpot] = useState<QuoteSpot | null>(null);
  useEffect(() => {
    if (!enabled) {
      setSpot(null);
      return;
    }
    let timer: number | undefined;
    const clearSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSpot(null), 250);
    };
    const read = () => {
      const node = container.current;
      const selection = document.getSelection();
      if (node === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) {
        clearSoon();
        return;
      }
      const range = selection.getRangeAt(0);
      const quotable = (point: Node) => {
        const element = point instanceof Element ? point : point.parentElement;
        return (
          node.contains(point) &&
          element !== null &&
          element.closest("textarea, input, [data-no-quote]") === null
        );
      };
      const text = selection.toString().trim();
      if (!quotable(range.startContainer) || !quotable(range.endContainer) || text === "") {
        clearSoon();
        return;
      }
      window.clearTimeout(timer);
      const box = node.getBoundingClientRect();
      // Under the selection's last line, where the pointer let go.
      const lines =
        typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
      const last = lines.filter((line) => line.width > 0).at(-1);
      setSpot({
        text,
        top: (last?.bottom ?? box.top) - box.top + 4,
        left: Math.max(
          0,
          Math.min((last?.left ?? box.left) - box.left, box.width - QUOTE_BUTTON_WIDTH),
        ),
      });
    };
    document.addEventListener("selectionchange", read);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", read);
    };
  }, [container, enabled]);
  return [spot, () => setSpot(null)];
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
  images: AttachedImage[];
}

/** The image files in a paste or a drop, in order. */
function imageFiles(data: DataTransfer | null): File[] {
  if (data === null) return [];
  return Array.from(data.files).filter((file) => file.type.startsWith("image/"));
}

/** A name for a pasted screenshot, which arrives as plain "image.png". */
function imageName(file: File, position: number): string {
  const extension = file.type.split("/")[1]?.replace(/[^a-z0-9]/gu, "") || "png";
  const named = file.name.trim();
  return named === "" || /^image\.[a-z0-9]+$/iu.test(named)
    ? `pasted-${new Date().toISOString().replace(/[:.]/gu, "-")}-${position}.${extension}`
    : named;
}

/** A key pressed on the card, offered to its form; true when the form used it. */
type FormKeyHandler = (event: KeyboardEvent<HTMLElement>) => boolean;

function QuestionHeading({
  position,
  ask,
  active,
}: {
  position: number;
  ask: ReactNode;
  /** The question the option and note keys act on. */
  active: boolean;
}) {
  return (
    <p className="text-sm font-medium leading-snug text-foreground">
      <span
        className={cn(
          "mr-1 inline-flex min-w-5 justify-center rounded px-1",
          active ? "bg-primary text-primary-foreground" : "text-muted-foreground",
        )}
      >
        {position}.
      </span>{" "}
      {ask}
    </p>
  );
}

/** The choices for setting a todo aside: four ready-made times or a custom one. */
function DeferMenu({
  nowMs,
  busy,
  onPick,
  onCancel,
}: {
  nowMs: number;
  busy: boolean;
  /** Called with a function, so the time is read at the moment of the click. */
  onPick(until: () => number): void;
  onCancel(): void;
}) {
  const [custom, setCustom] = useState<string | null>(null);
  const customMs = custom === null || custom === "" ? Number.NaN : new Date(custom).getTime();
  const choices = deferChoices(nowMs);
  return (
    <div
      role="group"
      aria-label="Defer until"
      className="flex flex-wrap items-center gap-1.5 rounded-md border border-border px-2 py-1.5"
    >
      <span className="text-xs text-muted-foreground">Defer for</span>
      {choices.map((choice) => (
        <Button
          key={choice.id}
          size="sm"
          variant="outline"
          className="h-7 px-2"
          disabled={busy}
          aria-label={`${choice.label}, until ${formatWhen(choice.untilMs, nowMs)}`}
          // The card's clock ticks once a minute; "1 hour" counts from now.
          onClick={() =>
            onPick(
              () =>
                deferChoices(Date.now()).find((fresh) => fresh.id === choice.id)
                  ?.untilMs ?? choice.untilMs,
            )
          }
        >
          {choice.label}
        </Button>
      ))}
      {custom === null ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          onClick={() => setCustom(toLocalInput(choices[2]?.untilMs ?? nowMs))}
        >
          Custom
        </Button>
      ) : (
        <>
          <input
            type="datetime-local"
            aria-label="Defer until date and time"
            value={custom}
            min={toLocalInput(nowMs)}
            onChange={(event) => setCustom(event.target.value)}
            className="h-7 rounded-md border border-input bg-transparent px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <Button
            size="sm"
            className="h-7 px-2"
            disabled={busy || !(customMs > Date.now())}
            onClick={() => onPick(() => customMs)}
          >
            Defer
          </Button>
        </>
      )}
      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function AnswerForm({
  todo,
  busy,
  nowMs,
  run,
  actions,
  render,
  selected,
  holdEnterUntilMs,
  keys,
  quotes,
  focusCard,
}: {
  todo: Todo;
  busy: boolean;
  nowMs: number;
  run(work: () => Promise<void>): void;
  actions: TodoCardActions;
  render(text: string): ReactNode;
  /** The card is the one the hotkeys act on. */
  selected: boolean;
  /** Enter is ignored until this time: see `TodoCard`. */
  holdEnterUntilMs: number;
  /** Where the form leaves its key handler for the card to call. */
  keys: MutableRefObject<FormKeyHandler | null>;
  /** Where the form leaves the way to quote text into its note. */
  quotes: MutableRefObject<((quote: string) => void) | null>;
  /** Puts focus on the card itself, where the hotkeys work. */
  focusCard(): void;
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
    images: [],
  });
  // An update can reorder or replace questions and options. A pick made
  // against the old list must not carry over to whatever now sits at that
  // position; text typed for a question that is still there is kept.
  const questionsKey = JSON.stringify(
    questions.map((question) => [
      question.ask,
      question.options.map((entry) => entry.label),
    ]),
  );
  // What was picked and typed outlives the form: a reload of the page or of
  // the plugin, or a look at another thread, must not lose it.
  const pluginId = experimental_usePluginId();
  const { keepDrafts, hotkeys } = useUiPrefs();
  const keymap = useKeymapValue();
  const [drafts, setDrafts] = useState<AnswerDraft[]>(() => {
    const kept = keepDrafts ? loadDraft(pluginId, todo.id, Date.now()) : null;
    return questions.map((question, index) => {
      const fresh = blank(question);
      const before = kept?.answers[index];
      if (before === undefined || before.ask !== question.ask) return fresh;
      const pickHolds =
        kept?.key === questionsKey &&
        before.option !== null &&
        before.option >= 1 &&
        before.option <= question.options.length;
      const images = (before.images ?? []).slice(0, MAX_ANSWER_IMAGES);
      return {
        ...fresh,
        option: pickHolds ? before.option : null,
        text: before.text.slice(0, MAX_ANSWER_TEXT),
        noteOpen:
          fresh.noteOpen || before.noteOpen || before.text !== "" || images.length > 0,
        images,
      };
    });
  });
  // Once the form's content is sent there is nothing left to keep.
  const settled = useRef(false);
  useEffect(() => {
    if (settled.current || !keepDrafts) return;
    const filled = drafts.some(
      (draft) => draft.option !== null || draft.text !== "" || draft.images.length > 0,
    );
    saveDraft(
      pluginId,
      todo.id,
      filled ? { key: questionsKey, answers: drafts } : null,
      Date.now(),
    );
  }, [drafts, questionsKey, pluginId, todo.id, keepDrafts]);
  const forget = () => {
    settled.current = true;
    saveDraft(pluginId, todo.id, null, Date.now());
  };
  const [confirmingDismiss, setConfirmingDismiss] = useState(false);
  const [deferring, setDeferring] = useState(false);
  // The question the option and note hotkeys act on.
  const [activeIndex, setActiveIndex] = useState(0);
  const active = Math.min(activeIndex, questions.length - 1);
  // Why a hotkey did nothing, said next to the buttons.
  const [hint, setHint] = useState<string | null>(null);
  const fields = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [focusField, setFocusField] = useState<number | null>(null);
  const caret = useRef<{ index: number; at: number } | null>(null);

  const draftsKey = useRef(questionsKey);
  useEffect(() => {
    // Not on the first render: what the browser kept was just put back.
    if (draftsKey.current === questionsKey) return;
    draftsKey.current = questionsKey;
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
              images: before.images,
            };
      }),
    );
    // The key stands for the questions' content.
  }, [questionsKey]);

  const edit = (index: number, change: Partial<AnswerDraft>) => {
    setHint(null);
    setDrafts((previous) =>
      previous.map((draft, at) => (at === index ? { ...draft, ...change } : draft)),
    );
  };
  // A note field opened by key or button is ready to type in.
  useEffect(() => {
    if (focusField === null) return;
    fields.current[focusField]?.focus();
    setFocusField(null);
  }, [focusField]);
  // A line break added by key leaves the caret after it.
  useLayoutEffect(() => {
    const place = caret.current;
    if (place === null) return;
    caret.current = null;
    fields.current[place.index]?.setSelectionRange(place.at, place.at);
  }, [drafts]);
  const openNote = (index: number) => {
    edit(index, { noteOpen: true });
    setActiveIndex(index);
    setFocusField(index);
  };
  // Text quoted from the card goes into the note of the question in hand,
  // with the caret after it for the user's reply.
  quotes.current = (quote) => {
    const question = questions[active];
    if (question === undefined) return;
    const text = withQuote((drafts[active] ?? blank(question)).text, quote);
    edit(active, { text, noteOpen: true });
    caret.current = { index: active, at: text.length };
    setFocusField(active);
  };

  // Pasted or dropped images go up to BB at once, into the thread's project,
  // the way BB's own message box sends them. The draft keeps where they went.
  const sdk = useSdk();
  const [uploading, setUploading] = useState<number[]>([]);
  const uploadingCount = uploading.reduce((total, count) => total + count, 0);
  const countUploads = (index: number, step: number) =>
    setUploading((previous) => {
      const next = [...previous];
      next[index] = Math.max((next[index] ?? 0) + step, 0);
      return next;
    });
  const addImages = (index: number, files: File[]) => {
    setActiveIndex(index);
    const room =
      MAX_ANSWER_IMAGES - (drafts[index]?.images.length ?? 0) - (uploading[index] ?? 0);
    const tooBig = files.filter((file) => file.size > MAX_IMAGE_BYTES);
    const taken = files.filter((file) => file.size <= MAX_IMAGE_BYTES).slice(0, Math.max(room, 0));
    if (tooBig.length > 0) {
      setHint(`Images up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB can be attached.`);
    } else if (taken.length < files.length) {
      setHint(`Up to ${MAX_ANSWER_IMAGES} images per answer.`);
    } else setHint(null);
    if (taken.length === 0) return;
    edit(index, { noteOpen: true });
    taken.forEach((file, at) => {
      countUploads(index, 1);
      sdk.projects.attachments
        .upload({
          projectId: todo.projectId,
          clientFile: file,
          filename: imageName(file, at + 1),
          ...(file.type === "" ? {} : { mimeType: file.type }),
        })
        .then((uploaded) => {
          const image: AttachedImage = {
            path: uploaded.path,
            name: uploaded.name,
            mimeType: uploaded.mimeType ?? (file.type || null),
            sourceProjectId: uploaded.sourceProjectId ?? null,
          };
          rememberPreview(image.sourceProjectId ?? todo.projectId, image.path, file);
          setDrafts((previous) =>
            previous.map((draft, position) =>
              position === index
                ? { ...draft, images: [...draft.images, image].slice(0, MAX_ANSWER_IMAGES) }
                : draft,
            ),
          );
        })
        .catch((cause: unknown) => {
          const reason = cause instanceof Error ? cause.message : String(cause);
          setHint(`The image did not upload: ${reason}`);
        })
        .finally(() => countUploads(index, -1));
    });
  };
  const removeImage = (index: number, at: number) => {
    setDrafts((previous) =>
      previous.map((draft, position) =>
        position === index
          ? { ...draft, images: draft.images.filter((_, which) => which !== at) }
          : draft,
      ),
    );
  };
  // Text in the clipboard wins: a copy from a spreadsheet or a page often
  // carries a picture of itself too, and the user meant the text.
  const onFieldPaste = (index: number) => (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = imageFiles(event.clipboardData);
    if (files.length === 0) return;
    if ((event.clipboardData.getData("text/plain") ?? "") !== "") return;
    event.preventDefault();
    addImages(index, files);
  };
  const onFieldDrop = (index: number) => (event: DragEvent<HTMLTextAreaElement>) => {
    const files = imageFiles(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    addImages(index, files);
  };
  const pickers = useRef<(HTMLInputElement | null)[]>([]);
  const onPicked = (index: number) => (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    event.target.value = "";
    addImages(index, files);
  };

  const answers = questions.map((question, index) => {
    const draft = drafts[index] ?? blank(question);
    const trimmed = draft.text.trim();
    return {
      option: singleOption ? 1 : draft.option,
      text: trimmed === "" ? null : trimmed,
      ...(draft.images.length > 0 ? { images: draft.images } : {}),
    };
  });
  const answeredCount = answers.filter(
    (answer) =>
      answer.option !== null || answer.text !== null || answer.images !== undefined,
  ).length;
  const canSend = answeredCount === questions.length && uploadingCount === 0;
  const send = () => {
    run(async () => {
      await actions.answer(todo, answers);
      forget();
    });
  };
  // Sending without closing carries only what the user entered: the one
  // option of a single-option todo is not theirs until they close with it.
  const entered = singleOption
    ? answers.map((answer) => ({ ...answer, option: null }))
    : answers;
  const canSendOnly =
    uploadingCount === 0 &&
    entered.some(
      (answer) =>
        answer.option !== null || answer.text !== null || answer.images !== undefined,
    );
  const sendOnly = () => {
    run(async () => {
      await actions.note(todo, entered);
      // What was sent now lives in the history; the form starts over.
      setDrafts(questions.map(blank));
      // A note field that held focus is gone: keep the hotkeys working.
      focusCard();
    });
  };

  // The hotkeys. By default Enter does what the black button does and
  // Alt+Enter what the bordered one does; when they cannot, a hint says what is missing.
  const sendByKey = (only: boolean, repeat: boolean) => {
    if (busy || repeat || Date.now() < holdEnterUntilMs) return;
    if (uploadingCount > 0) {
      setHint("Wait for the images to finish uploading.");
      return;
    }
    if (only) {
      if (canSendOnly) sendOnly();
      else setHint("Pick an option or type a note to send.");
      return;
    }
    if (canSend) {
      send();
      return;
    }
    const missing = answers.findIndex(
      (answer) =>
        answer.option === null && answer.text === null && answer.images === undefined,
    );
    if (missing !== -1) setActiveIndex(missing);
    setHint(
      several
        ? `Answer question ${missing + 1} first.`
        : "Pick an option or type an answer first.",
    );
  };
  // The first press picks the recommended option; later ones move from it.
  // With one question the list wraps around. With several, a press at the
  // end of a list moves on to the next question, without picking in it.
  const stepOption = (step: 1 | -1) => {
    const question = questions[active];
    if (question === undefined || singleOption) return;
    const count = question.options.length;
    const current = drafts[active]?.option ?? null;
    if (several) {
      const atEnd =
        count === 0 || (current !== null && current === (step === 1 ? count : 1));
      if (atEnd) {
        setActiveIndex(Math.min(Math.max(active + step, 0), questions.length - 1));
        return;
      }
    }
    if (count === 0) return;
    const next =
      current === null
        ? (question.recommended ?? (step === 1 ? 1 : count))
        : ((current - 1 + step + count) % count) + 1;
    edit(active, { option: next });
  };
  keys.current = (event) => {
    switch (actionOf(keymap, event)) {
      case "note":
        openNote(active);
        return true;
      case "send":
      case "sendOnly":
        sendByKey(pressed(keymap, "sendOnly", event), event.repeat);
        return true;
      case "optionNext":
      case "optionPrev":
        stepOption(pressed(keymap, "optionNext", event) ? 1 : -1);
        return true;
      case "questionNext":
      case "questionPrev": {
        if (!several) return false;
        const step = pressed(keymap, "questionNext", event) ? 1 : -1;
        setActiveIndex(Math.min(Math.max(active + step, 0), questions.length - 1));
        return true;
      }
      default:
        return false;
    }
  };
  // In a text field the send keys send as they do on the card, and the line
  // break key starts a new line. Escape goes back to the card.
  const onFieldKey = (index: number) => (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      focusCard();
      return;
    }
    // Without the shortcuts Enter in a note is an ordinary line break.
    if (!hotkeys) return;
    const action = actionOf(keymap, event);
    if (action === "send" || action === "sendOnly") {
      event.preventDefault();
      sendByKey(action === "sendOnly", event.repeat);
      return;
    }
    if (action !== "lineBreak") return;
    event.preventDefault();
    const field = event.currentTarget;
    const start = field.selectionStart;
    const next = `${field.value.slice(0, start)}\n${field.value.slice(field.selectionEnd)}`;
    if (next.length > MAX_ANSWER_TEXT) return;
    caret.current = { index, at: start + 1 };
    edit(index, { text: next });
  };
  const first = answers[0];
  // One option alone is the answer, so the button that closes carries it.
  const sendLabel = singleOption
    ? (only?.options[0]?.label ?? "Send and dismiss")
    : "Send and dismiss";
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
            aria-current={several && selected && index === active ? "true" : undefined}
            className={cn(
              "space-y-1.5",
              // The bar and the tint mark the question the option and note
              // keys act on.
              several ? "rounded-r-md border-l-2 py-1 pl-2" : "",
              several && selected && index === active
                ? "border-primary bg-primary/5"
                : "border-transparent",
            )}
          >
            {several ? (
              <QuestionHeading
                position={position}
                ask={render(ask)}
                active={selected && index === active}
              />
            ) : null}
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
                      onSelect={(byPointer) => {
                        setActiveIndex(index);
                        edit(index, {
                          option: draft.option === pick ? null : pick,
                        });
                        // After a click the card holds focus, so Enter sends
                        // the pick instead of pressing the option again.
                        if (byPointer) focusCard();
                      }}
                    />
                  );
                })}
              </ul>
            ) : null}
            {draft.noteOpen ? (
              <div className="space-y-1">
                <textarea
                  ref={(node) => {
                    fields.current[index] = node;
                  }}
                  value={draft.text}
                  onChange={(event) => edit(index, { text: event.target.value })}
                  onFocus={() => setActiveIndex(index)}
                  onKeyDown={onFieldKey(index)}
                  onPaste={onFieldPaste(index)}
                  onDrop={onFieldDrop(index)}
                  maxLength={MAX_ANSWER_TEXT}
                  rows={hasOptions ? 4 : 6}
                  disabled={busy}
                  aria-label={
                    (hasOptions ? "Note" : "Your answer") +
                    (several ? ` for question ${position}` : "")
                  }
                  placeholder={
                    hasOptions
                      ? "Add a note, or type your own answer instead of picking. Paste an image to attach it."
                      : "Type your answer. Paste an image to attach it."
                  }
                  className={cn(
                    TEXTAREA_CLASS,
                    // Grows with what is typed, up to most of the screen.
                    "max-h-[60vh] [field-sizing:content]",
                    hasOptions ? "min-h-24" : "min-h-36",
                  )}
                />
                <ImageStrip
                  projectId={todo.projectId}
                  images={draft.images}
                  uploading={uploading[index] ?? 0}
                  onRemove={busy ? undefined : (at) => removeImage(index, at)}
                  label={several ? `Images for question ${position}` : "Images"}
                />
                {draft.images.length + (uploading[index] ?? 0) < MAX_ANSWER_IMAGES ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => pickers.current[index]?.click()}
                      aria-label={
                        several ? `Attach an image to question ${position}` : "Attach an image"
                      }
                      className="flex cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                    >
                      <Icon name="Paperclip" className="size-3.5" aria-hidden />
                      Attach image
                    </button>
                    <input
                      ref={(node) => {
                        pickers.current[index] = node;
                      }}
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      tabIndex={-1}
                      onChange={onPicked(index)}
                    />
                  </>
                ) : null}
              </div>
            ) : several ? (
              <button
                type="button"
                onClick={() => openNote(index)}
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
        <Button
          size="sm"
          disabled={busy || !canSend}
          onClick={send}
        >
          {sendLabel}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !canSendOnly}
          onClick={sendOnly}
        >
          Send only
        </Button>
        {footerNote ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openNote(0)}
          >
            <Icon name="Edit" aria-hidden />
            Add note
          </Button>
        ) : null}
        {hint === null ? null : (
          <span role="status" className="text-xs text-muted-foreground">
            {hint}
          </span>
        )}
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
              onClick={() =>
                run(async () => {
                  await actions.dismiss(todo, dismissNote);
                  forget();
                })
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
          <>
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              aria-expanded={deferring}
              onClick={() => setDeferring((value) => !value)}
            >
              Defer
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => setConfirmingDismiss(true)}
            >
              Dismiss
            </Button>
          </>
        )}
      </div>
      {deferring ? (
        <DeferMenu
          nowMs={nowMs}
          busy={busy}
          onCancel={() => setDeferring(false)}
          onPick={(until) =>
            run(async () => {
              await actions.defer(todo, until());
              setDeferring(false);
            })
          }
        />
      ) : null}
    </div>
  );
}

const HISTORY_WHO: Record<TodoHistoryEntry["kind"], string> = {
  update: "Agent updated",
  note: "You sent",
  reply: "Agent replied in chat",
  answer: "You answered",
  reopen: "Agent reopened",
};

const HISTORY_ICON: Record<TodoHistoryEntry["kind"], string> = {
  update: "Edit",
  note: "User",
  reply: "MessageSquare",
  answer: "User",
  reopen: "RotateCcw",
};

/**
 * What one history entry says. The agent writes Markdown, as in chat; the
 * user's note is plain text, shown as typed.
 */
function EntryBody({
  todo,
  entry,
  links,
  render,
  className,
}: {
  todo: Todo;
  entry: TodoHistoryEntry;
  links: LinkContext;
  render(text: string): ReactNode;
  className: string;
}) {
  if (entry.by === "user") {
    return (
      <>
        <UserText text={entry.text} render={render} className={className} />
        <ImageStrip projectId={todo.projectId} images={entry.images ?? []} />
      </>
    );
  }
  return (
    <RichMarkdown
      content={stripDirectives(entry.text)}
      todo={todo}
      links={links}
      part={`history-${entry.atMs}`}
      className={className}
    />
  );
}

/** The user's text in runs: lines quoted with "> " and their own words. */
function splitQuotes(text: string): { quoted: boolean; text: string }[] {
  const runs: { quoted: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const match = /^>\s?(.*)$/u.exec(line);
    const quoted = match !== null;
    const last = runs.at(-1);
    if (last !== undefined && last.quoted === quoted) last.lines.push(match?.[1] ?? line);
    else runs.push({ quoted, lines: [match?.[1] ?? line] });
  }
  return runs
    .map((run) => ({ quoted: run.quoted, text: run.lines.join("\n").trim() }))
    .filter((run) => run.text !== "");
}

/** A note as typed; the parts it quotes are set off, as in chat. */
function UserText({
  text,
  render,
  className,
}: {
  text: string;
  render(text: string): ReactNode;
  className: string;
}) {
  const runs = splitQuotes(text);
  if (!runs.some((run) => run.quoted)) {
    return <p className={cn("whitespace-pre-wrap", className)}>{render(text)}</p>;
  }
  return (
    <div className={cn("space-y-1", className)}>
      {runs.map((run, index) =>
        run.quoted ? (
          <blockquote
            key={index}
            className="whitespace-pre-wrap border-l-2 border-border pl-2 text-muted-foreground"
          >
            {render(run.text)}
          </blockquote>
        ) : (
          <p key={index} className="whitespace-pre-wrap">
            {render(run.text)}
          </p>
        ),
      )}
    </div>
  );
}

/**
 * A question about a closed todo, usually started from text quoted on its
 * card. It goes to the thread; the todo stays as it is.
 */
function AskComposer({
  todo,
  text,
  busy,
  focusKey,
  onChange,
  onSend,
  onCancel,
  focusCard,
}: {
  todo: Todo;
  text: string;
  busy: boolean;
  /** Changes each time a quote is added, to put the caret after it. */
  focusKey: number;
  onChange(text: string): void;
  onSend(): void;
  onCancel(): void;
  focusCard(): void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { hotkeys } = useUiPrefs();
  const keymap = useKeymapValue();
  useEffect(() => {
    const node = field.current;
    if (node === null) return;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
    // Only a new quote moves the caret.
  }, [focusKey]);
  const canSend = !busy && text.trim() !== "";
  return (
    <div className="space-y-1.5 rounded-md border border-border p-2" data-no-quote>
      <p className="text-xs text-muted-foreground">
        Ask the agent about #{todo.id}. The todo stays closed; the reply shows in its
        history.
      </p>
      <textarea
        ref={field}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            focusCard();
            return;
          }
          if (!hotkeys) return;
          const action = actionOf(keymap, event);
          if (action !== "send" && action !== "sendOnly") return;
          event.preventDefault();
          if (canSend && !event.repeat) onSend();
        }}
        maxLength={MAX_ANSWER_TEXT}
        rows={4}
        disabled={busy}
        aria-label={`Question about todo ${todo.id}`}
        placeholder="Type your question."
        className={cn(TEXTAREA_CLASS, "min-h-24 max-h-[60vh] [field-sizing:content]")}
      />
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!canSend} onClick={onSend}>
          Send to thread
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Everything said about a todo after it was filed, laid out like the chat:
 * oldest first, the agent on the left, the user's notes in bubbles on the
 * right. An update to the todo is boxed, to tell it from a chat reply.
 */
function History({
  todo,
  nowMs,
  actions,
  links,
  render,
}: {
  todo: Todo;
  nowMs: number;
  actions: TodoCardActions;
  links: LinkContext;
  render(text: string): ReactNode;
}) {
  return (
    <ol aria-label="History" className="space-y-3">
      {todo.history.map((entry, index) => {
        const { messageSeq } = entry;
        const mine = entry.by === "user";
        return (
          <li
            key={`${entry.atMs}:${index}`}
            data-kind={entry.kind}
            className={cn("flex flex-col gap-1", mine ? "items-end" : "items-start")}
          >
            <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Icon
                name={HISTORY_ICON[entry.kind]}
                fallback="MessageSquare"
                className="size-3"
                aria-hidden
              />
              <span className="font-medium text-foreground">
                {HISTORY_WHO[entry.kind]}
              </span>{" "}
              · {relativeTime(entry.atMs, nowMs)}
              {messageSeq === null ? null : (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => actions.openThread(todo, messageSeq)}
                    className="cursor-pointer rounded underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    Open in thread
                  </button>
                </>
              )}
            </p>
            <div
              className={cn(
                "min-w-0 max-w-full text-foreground",
                mine ? "max-w-[85%] rounded-2xl bg-state-hover px-3 py-1.5" : "",
                entry.kind === "update" || entry.kind === "reopen"
                  ? "rounded-md border border-border px-3 py-1.5"
                  : "",
              )}
            >
              <EntryBody
                todo={todo}
                entry={entry}
                links={links}
                render={render}
                className="text-sm"
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const LATEST_LEAD: Record<TodoHistoryEntry["kind"], string> = {
  update: "Updated",
  note: "You sent",
  reply: "Agent replied",
  answer: "You answered",
  reopen: "Reopened",
};

// A latest message longer than this is cut, where the card cannot measure it.
const LONG_ACTIVITY_CHARS = 240;
const LONG_ACTIVITY_LINES = 3;

function looksLong(text: string): boolean {
  const lines = text.split("\n").filter((line) => line.trim() !== "").length;
  return text.length > LONG_ACTIVITY_CHARS || lines > LONG_ACTIVITY_LINES;
}

/**
 * Under the title, the newest thing said about the todo: who and when, then
 * the message itself. A long one shows its first lines, with More to read
 * the rest in place.
 */
function LatestActivity({
  todo,
  nowMs,
  links,
  render,
}: {
  todo: Todo;
  nowMs: number;
  links: LinkContext;
  render(text: string): ReactNode;
}) {
  const latest = todo.history.at(-1);
  const [expanded, setExpanded] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // Null where there is no layout to measure; the text's length decides then.
  const [overflows, setOverflows] = useState<boolean | null>(null);
  const text = latest?.text ?? "";
  useLayoutEffect(() => {
    const node = body.current;
    if (node === null || expanded) return;
    const measure = () => {
      setOverflows(
        node.clientHeight === 0 ? null : node.scrollHeight > node.clientHeight + 1,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded]);
  if (latest === undefined) return null;

  const when = relativeTime(latest.atMs, nowMs);
  const lead = `${LATEST_LEAD[latest.kind]} ${when}`;
  const long = overflows ?? looksLong(text);
  return (
    <div className="text-xs text-muted-foreground" data-testid="latest-activity">
      <p className="font-medium text-foreground">{lead}</p>
      <div
        ref={body}
        className={cn(
          "mt-0.5",
          expanded ? "" : "max-h-[3.75rem] overflow-hidden",
          // The fade says there is more below the cut.
          !expanded && long
            ? "[mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
            : "",
        )}
      >
        <EntryBody
          todo={todo}
          entry={latest}
          links={links}
          render={render}
          className="text-xs"
        />
      </div>
      {long || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="mt-0.5 cursor-pointer rounded font-medium text-foreground underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {expanded ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

/** The questions of a finished todo, each with what the user answered. */
function AnsweredQuestions({
  todo,
  render,
}: {
  todo: Todo;
  render(text: string): ReactNode;
}) {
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
            {titled ? null : (
              <QuestionHeading position={position} ask={render(ask)} active={false} />
            )}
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
            <ImageStrip
              projectId={todo.projectId}
              images={answer?.images ?? []}
              label="Your images"
            />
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
  links,
  selected = false,
  onSelect,
  holdEnterUntilMs = 0,
  folded = false,
  onFoldChange,
}: {
  todo: Todo;
  freshness: Freshness | null;
  threadLabel: string;
  projectLabel: string | null;
  /** False inside a thread's own tab, where naming the thread is noise. */
  showThread: boolean;
  nowMs: number;
  actions: TodoCardActions;
  links: LinkContext;
  /** The todo the hotkeys act on. */
  selected?: boolean;
  /** Called when the card takes focus, by click or by Tab. */
  onSelect?: () => void;
  /**
   * Enter is ignored until this time. Set when the card became the selected
   * one because the todo before it was just sent, so a second press of Enter
   * does not answer a todo the user has not read.
   */
  holdEnterUntilMs?: number;
  /** Shows only the top lines: kind, title and when it comes back. */
  folded?: boolean;
  /** Folds the card or opens it. Left out where the card cannot fold. */
  onFoldChange?: (folded: boolean) => void;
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
  const deferred = isDeferred(todo, nowMs);
  const render = (text: string) => (
    <RichText text={text} todo={todo} links={links} />
  );

  const article = useRef<HTMLElement>(null);
  const formKeys = useRef<FormKeyHandler | null>(null);
  const formQuotes = useRef<((quote: string) => void) | null>(null);
  // Selected text on the card can be quoted in a reply to the thread: into
  // the note of an open todo, or into a question about a closed one.
  const [spot, clearSpot] = useQuotableSelection(article, !folded);
  const [asking, setAsking] = useState<string | null>(null);
  const [askFocus, setAskFocus] = useState(0);
  const replyTo = (selected: string) => {
    const quote = quoteText(selected);
    clearSpot();
    document.getSelection()?.removeAllRanges();
    if (open) {
      formQuotes.current?.(quote);
      return;
    }
    setAsking((previous) => withQuote(previous ?? "", quote));
    setAskFocus((count) => count + 1);
  };
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const prefs = useUiPrefs();
  const keymap = useKeymapValue();
  const focusCard = () => article.current?.focus({ preventScroll: true });
  // Hotkeys on the card itself. Up and Down are left to the list, and a key
  // pressed in a field or widget stays with that field.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const card = article.current;
    if (!prefs.hotkeys || card === null) return;
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || ownsKeys(event.target, card)) return;
    const fold = actionOf(keymap, event);
    // Like a tree: the open key first opens a folded card, the close key
    // folds the card once its details are shut.
    if (folded) {
      if (fold === "detailsOpen" && onFoldChange !== undefined) {
        event.preventDefault();
        onFoldChange(false);
      }
      return;
    }
    if (fold === "detailsClose" && (todo.details === null || !detailsOpen)) {
      if (onFoldChange === undefined) return;
      event.preventDefault();
      onFoldChange(true);
      return;
    }
    if (fold === "detailsOpen" || fold === "detailsClose") {
      if (todo.details === null) return;
      event.preventDefault();
      setDetailsOpen(fold === "detailsOpen");
      return;
    }
    if (fold === "historyOpen" || fold === "historyClose") {
      if (!prefs.showHistory || todo.history.length === 0) return;
      event.preventDefault();
      setHistoryOpen(fold === "historyOpen");
      return;
    }
    // Enter on a button or link presses it, as everywhere else.
    if (event.key === "Enter" && isActivatedByEnter(event.target, card)) return;
    if (open && formKeys.current?.(event) === true) event.preventDefault();
  };

  return (
    <article
      ref={article}
      // Focusable by script and by click, so the card can take the hotkeys.
      tabIndex={-1}
      aria-label={`Todo ${todo.id}: ${todo.title}`}
      aria-current={selected ? "true" : undefined}
      data-todo-id={todo.id}
      onFocus={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        // A gap, not margins, so the parts a folded card hides leave no space.
        "relative flex flex-col gap-2.5 rounded-lg border bg-card p-3 outline-none",
        // The selected card is told by its border alone, one line thick.
        selected
          ? "border-primary"
          : open && todo.priority === "urgent"
            ? "border-destructive/50"
            : "border-border",
        open ? "" : "opacity-90",
      )}
    >
      <header className="flex flex-wrap items-center gap-1.5">
        {onFoldChange === undefined ? null : (
          <button
            type="button"
            aria-expanded={!folded}
            aria-label={`${folded ? "Expand" : "Collapse"} todo ${todo.id}`}
            title={folded ? "Show all of it" : "Show only the title"}
            onClick={() => onFoldChange(!folded)}
            className="-ml-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon
              name={folded ? "ChevronRight" : "ChevronDown"}
              className="size-3.5"
              aria-hidden
            />
          </button>
        )}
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
            {FRESHNESS_LABEL[freshness]}
          </Pill>
        )}
        {awaitsAgent(todo) ? (
          <Pill className="border-border text-muted-foreground">
            Waiting for the agent
          </Pill>
        ) : null}
        {deferred ? (
          <Pill className="border-border text-muted-foreground">Deferred</Pill>
        ) : null}
        {todo.threadArchived ? (
          <Pill className="border-border text-muted-foreground">
            Thread archived
          </Pill>
        ) : null}
        {showThread ? (
          <button
            type="button"
            onClick={() => actions.openThread(todo)}
            title="Open the thread"
            className="flex min-w-0 cursor-pointer items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon name="MessageSquare" className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              {projectLabel === null ? "" : `${projectLabel} › `}
              {threadLabel}
            </span>
          </button>
        ) : null}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          #{todo.id} · {relativeTime(todo.createdAtMs, nowMs)}
        </span>
      </header>

      <h3
        className={cn(
          "text-sm font-semibold leading-snug text-foreground",
          folded ? "cursor-pointer" : "",
        )}
        // A folded card opens from its title too; a link in it still works.
        onClick={(event) => {
          if (!folded || onFoldChange === undefined) return;
          if ((event.target as Element).closest("a, button") !== null) return;
          onFoldChange(false);
        }}
      >
        {render(todo.title)}
      </h3>

      {deferred && todo.deferredUntilMs !== null ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Deferred until {formatWhen(todo.deferredUntilMs, nowMs)}</span>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2"
            disabled={busy}
            onClick={() => run(() => actions.defer(todo, null))}
          >
            Bring back now
          </Button>
        </p>
      ) : null}

      {/* Hidden, not removed, when folded: an answer in progress stays. */}
      <div hidden={folded} className={folded ? "hidden" : "contents"}>
        {prefs.showLatest ? (
          <LatestActivity todo={todo} nowMs={nowMs} links={links} render={render} />
        ) : null}

        {todo.recommendation === null ? null : (
          <Pyramid
            recommendation={todo.recommendation}
            points={todo.points}
            render={render}
          />
        )}

        {open ? (
          <>
            <AnswerForm
              todo={todo}
              busy={busy}
              nowMs={nowMs}
              run={run}
              actions={actions}
              render={render}
              selected={selected}
              holdEnterUntilMs={holdEnterUntilMs}
              keys={formKeys}
              quotes={formQuotes}
              focusCard={focusCard}
            />
            {todo.delivery === "failed" ? (
              <p className="flex flex-wrap items-center gap-2 text-xs text-destructive">
                <span>
                  Your note did not reach the thread
                  {todo.deliveryError === null ? "" : `: ${todo.deliveryError}`}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2"
                  disabled={busy}
                  onClick={() => run(() => actions.redeliver(todo))}
                >
                  Send again
                </Button>
              </p>
            ) : null}
          </>
        ) : (
          <>
            <AnsweredQuestions todo={todo} render={render} />
            <Outcome
              todo={todo}
              nowMs={nowMs}
              busy={busy}
              onRedeliver={() => run(() => actions.redeliver(todo))}
            />
          </>
        )}
      </div>

      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {folded || (todo.details === null && todo.history.length === 0) ? null : (
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          {todo.details === null ? null : (
            <Disclosure
              label="Details"
              open={detailsOpen}
              onOpenChange={setDetailsOpen}
            >
              {() => (
                <RichMarkdown
                  content={todo.details ?? ""}
                  todo={todo}
                  links={links}
                />
              )}
            </Disclosure>
          )}
          {!prefs.showHistory || todo.history.length === 0 ? null : (
            <Disclosure
              label={`History (${todo.history.length})`}
              open={historyOpen}
              onOpenChange={setHistoryOpen}
            >
              {() => (
                <History
                  todo={todo}
                  nowMs={nowMs}
                  actions={actions}
                  links={links}
                  render={render}
                />
              )}
            </Disclosure>
          )}
        </div>
      )}

      {asking === null || open || folded ? null : (
        <AskComposer
          todo={todo}
          text={asking}
          busy={busy}
          focusKey={askFocus}
          onChange={setAsking}
          onCancel={() => {
            setAsking(null);
            focusCard();
          }}
          onSend={() =>
            run(async () => {
              await actions.ask(todo, asking);
              setAsking(null);
            })
          }
          focusCard={focusCard}
        />
      )}

      {spot === null ? null : (
        <button
          type="button"
          data-no-quote
          aria-label="Reply to the selected text"
          title="Quote it in a message to the thread"
          style={{ top: spot.top, left: spot.left, width: QUOTE_BUTTON_WIDTH }}
          // Keeps the selection, which a press would otherwise clear first.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => replyTo(spot.text)}
          className="absolute z-20 flex cursor-pointer items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground shadow-md hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon name="MessageQuestion" fallback="MessageSquare" className="size-3.5" aria-hidden />
          Reply
        </button>
      )}
    </article>
  );
}
