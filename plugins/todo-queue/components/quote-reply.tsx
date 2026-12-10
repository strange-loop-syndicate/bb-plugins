// Replying to text selected on a todo card: a small Reply pill under the
// selection, then a comment-style box that sends the quote and the user's
// words straight to the todo's thread.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { experimental_VoiceInputTextarea as VoiceInputTextarea } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { MAX_ANSWER_TEXT } from "../shared/model";

// A quote longer than this is cut, so the user's own words still fit.
const MAX_QUOTE_CHARS = 1500;

/** Selected text as a Markdown quote, one "> " per line. */
export function quoteText(selected: string): string {
  const clean = selected
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t ]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  const cut =
    clean.length > MAX_QUOTE_CHARS ? `${clean.slice(0, MAX_QUOTE_CHARS).trimEnd()}…` : clean;
  return cut
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** The message a reply sends: the quote, then what the user typed. */
export function replyMessage(selected: string, words: string): string {
  return `${quoteText(selected)}\n\n${words.trim()}`.slice(0, MAX_ANSWER_TEXT);
}

/** Selected text on a card, and where under it the reply UI goes. */
export interface QuoteSpot {
  text: string;
  /** Below the selection's last line, from the card's top edge. */
  top: number;
  /** Where the selection's last line starts and ends, from the card's left edge. */
  left: number;
  right: number;
  /** A copy of the selection, to keep it marked once focus moves on. */
  range: Range | null;
}

/**
 * Text the user selects on the card, outside its fields. The spot outlives a
 * selection that just went away by a moment, so a tap on the pill that clears
 * the selection on a touch screen still reaches it.
 */
export function useQuotableSelection(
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
      if (
        node === null ||
        selection === null ||
        selection.isCollapsed ||
        selection.rangeCount === 0
      ) {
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
      const lines =
        typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
      const last = lines.filter((line) => line.width > 0).at(-1);
      setSpot({
        text,
        top: (last?.bottom ?? box.top) - box.top + 6,
        left: (last?.left ?? box.left) - box.left,
        right: (last?.right ?? box.left) - box.left,
        range: range.cloneRange(),
      });
    };
    document.addEventListener("selectionchange", read);
    // The history scrolls inside its own box; follow the selection when it does.
    const scroller = container.current;
    scroller?.addEventListener("scroll", read, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", read);
      scroller?.removeEventListener("scroll", read, true);
    };
  }, [container, enabled]);
  return [spot, () => setSpot(null)];
}

const PILL_WIDTH = 76;
const BOX_MAX_WIDTH = 448;
const EDGE = 8;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, Math.max(low, high)));
}

/** The small button under a selection that opens the reply box. */
export function ReplyPill({
  spot,
  cardWidth,
  onOpen,
}: {
  spot: QuoteSpot;
  cardWidth: number;
  onOpen(): void;
}) {
  return (
    <button
      type="button"
      data-no-quote
      aria-label="Reply to the selected text"
      style={{
        top: spot.top,
        left: clamp(spot.right - PILL_WIDTH / 2, EDGE, cardWidth - PILL_WIDTH - EDGE),
        width: PILL_WIDTH,
      }}
      // Keeps the selection, which a press would otherwise clear first.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onOpen}
      // The hover tint is see-through, so it goes over the solid background
      // instead of replacing it.
      className="absolute z-20 flex h-7 cursor-pointer items-center justify-center gap-1 rounded-full border border-border bg-popover text-xs font-medium text-popover-foreground shadow-md hover:[background-image:linear-gradient(var(--state-hover),var(--state-hover))] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Icon name="MessageSquare" className="size-3.5" aria-hidden />
      Reply
    </button>
  );
}

const HIGHLIGHT = "todo-queue-quote";

/**
 * Keep the quoted text marked while the box is open, as a comment does: the
 * selection itself goes away once the box takes focus. Skipped where the
 * browser has no custom highlights.
 */
function useQuoteHighlight(range: Range | null): void {
  useEffect(() => {
    // The registry is map-like; the DOM types leave its methods out.
    const registry = (typeof CSS === "undefined" ? undefined : CSS.highlights) as
      | Map<string, Highlight>
      | undefined;
    if (range === null || registry === undefined || typeof Highlight === "undefined") return;
    if (document.getElementById(HIGHLIGHT) === null) {
      const style = document.createElement("style");
      style.id = HIGHLIGHT;
      style.textContent = `::highlight(${HIGHLIGHT}) { background-color: rgb(250 204 21 / 0.35); }`;
      document.head.append(style);
    }
    registry.set(HIGHLIGHT, new Highlight(range));
    return () => {
      registry.delete(HIGHLIGHT);
    };
  }, [range]);
}

function isTouch(): boolean {
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

/**
 * The box under the selection: the quote, a field for the question, and Send.
 * It goes straight to the todo's thread; the agent's chat reply is saved to
 * the todo's history.
 */
export function ReplyBox({
  spot,
  cardWidth,
  todoId,
  send,
  onClose,
}: {
  spot: QuoteSpot;
  cardWidth: number;
  todoId: number;
  /** Sends the message; rejects when it did not go out. */
  send(text: string): Promise<void>;
  onClose(): void;
}) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useQuoteHighlight(spot.range);
  // A click elsewhere closes an untouched box, never one with text in it.
  const keepOpen = useRef(false);
  keepOpen.current = words.trim() !== "" || recording || busy;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  useLayoutEffect(() => {
    const area = field.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${Math.min(Math.max(area.scrollHeight, 56), 220)}px`;
  }, [words]);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return;
      if (!keepOpen.current) close.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const canSend = !busy && !recording && words.trim() !== "";
  const submit = () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    send(replyMessage(spot.text, words))
      .then(onClose)
      .catch((cause: unknown) => {
        setBusy(false);
        setError(cause instanceof Error ? cause.message : String(cause));
      });
  };

  const width = Math.min(BOX_MAX_WIDTH, cardWidth - 2 * EDGE);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={`Reply about todo ${todoId}`}
      data-no-quote
      style={{
        top: spot.top,
        left: clamp(spot.left, EDGE, cardWidth - width - EDGE),
        width,
      }}
      className="absolute z-30 overflow-hidden rounded-lg border border-border bg-popover text-sm text-popover-foreground shadow-lg"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || recording) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <p className="mx-3 mt-2.5 line-clamp-2 break-words border-l-2 border-border pl-2 text-xs leading-5 text-muted-foreground">
        {spot.text}
      </p>
      <VoiceInputTextarea
        ref={field}
        aria-label="Your reply"
        rows={2}
        maxLength={MAX_ANSWER_TEXT - MAX_QUOTE_CHARS - 10}
        value={words}
        disabled={busy}
        placeholder="Ask the agent about this"
        // 16px on phones keeps iOS from zooming in on focus. The right padding
        // leaves room for bb's microphone.
        className="block w-full resize-none bg-transparent py-2.5 pl-3 pr-10 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground md:text-sm md:leading-5"
        onValueChange={setWords}
        onVoiceInputActiveChange={setRecording}
        onKeyDown={(event) => {
          // On a touch keyboard Return adds a line; the Send button sends.
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          if (isTouch()) return;
          event.preventDefault();
          submit();
        }}
      />
      {error === null ? null : (
        <p role="alert" className="px-3 pb-1 text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
        <span className="min-w-0 truncate pl-1 text-[11px] text-muted-foreground">
          Goes to the thread; the reply lands in this todo
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            className="h-7 px-2"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSend}
            className="h-7 px-2.5"
            onClick={submit}
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
