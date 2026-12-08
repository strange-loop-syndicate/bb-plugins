// The note card behind "Create a todo" in a chat message's menu or in the
// menu for selected text. The user
// says what the todo is for; the request then joins their next message as a
// pill in the composer, and the agent files the todo when it is sent.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  experimental_VoiceInputTextarea as VoiceInputTextarea,
  useRpc,
  type ExperimentalAppOverlayProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { requestStore, type PendingRequest } from "@/lib/request-store";
import type { rpcContract } from "../server/contract";
import {
  MAX_REQUEST_NOTE,
  TODO_REQUEST_PROVIDER,
  requestPillLabel,
} from "../shared/request";

// A smaller gap between the layout and the visual viewport is browser chrome,
// not an on-screen keyboard.
const MIN_KEYBOARD_PX = 80;

/** Height of the on-screen keyboard over the bottom of the page, or 0. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null || viewport === undefined) return;
    const measure = () => {
      const covered = Math.round(
        document.documentElement.clientHeight - (viewport.height + viewport.offsetTop),
      );
      setInset(viewport.scale === 1 && covered >= MIN_KEYBOARD_PX ? covered : 0);
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, []);
  return inset;
}

function isTouch(): boolean {
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

/** Put the request's pill at the end of the draft, set off by spaces. */
function attach(request: PendingRequest, id: string, note: string): void {
  const text = request.composer.draft.text;
  const lead = text.length > 0 && !/\s$/u.test(text) ? [" "] : [];
  request.composer.insert(
    [
      ...lead,
      {
        provider: TODO_REQUEST_PROVIDER,
        id,
        label: requestPillLabel(note, request.quote),
      },
      " ",
    ],
    { at: "end" },
  );
}

function RequestCard({ request }: { request: PendingRequest }) {
  const rpc = useRpc<typeof rpcContract>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const keyboardInset = useKeyboardInset();
  // A click elsewhere closes an untouched card, never one with text in it.
  const keepOpen = useRef(false);
  keepOpen.current = note.trim() !== "" || recording || busy;

  useEffect(() => {
    // The menu hands focus back as it closes; take it after that.
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    const area = field.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${Math.min(area.scrollHeight, 180)}px`;
  }, [note]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && card.current?.contains(event.target)) return;
      if (!keepOpen.current) requestStore.close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const canAdd = !busy && !recording;
  const add = () => {
    if (!canAdd) return;
    const id = crypto.randomUUID();
    const trimmed = note.trim();
    setBusy(true);
    rpc
      .call("requestSave", {
        id,
        threadId: request.threadId,
        messageSeq: request.messageSeq,
        role: request.role,
        part: request.part,
        quote: request.quote,
        note: trimmed,
      })
      .then(() => {
        attach(request, id, trimmed);
        requestStore.close();
        request.composer.focus();
      })
      .catch((cause: unknown) => {
        setBusy(false);
        toast.error("Could not add the todo request", {
          description: cause instanceof Error ? cause.message : String(cause),
        });
      });
  };

  // Above the on-screen keyboard on a phone; above the composer otherwise.
  const style: CSSProperties | undefined =
    keyboardInset > 0 ? { bottom: keyboardInset } : undefined;

  return (
    <div
      ref={card}
      role="dialog"
      aria-label="Create a todo"
      style={style}
      className="fixed inset-x-0 bottom-0 z-50 overflow-hidden rounded-t-xl border border-border bg-popover text-sm text-popover-foreground shadow-lg md:inset-x-auto md:bottom-40 md:left-1/2 md:w-[min(30rem,calc(100vw-1rem))] md:-translate-x-1/2 md:rounded-lg"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || recording) return;
        event.preventDefault();
        event.stopPropagation();
        requestStore.close();
      }}
    >
      <p className="flex items-center gap-1.5 px-3 pt-2.5 text-xs font-medium text-foreground">
        <Icon name="ListTodo" className="size-3.5" aria-hidden />
        {request.part === "selection"
          ? "Create a todo for the selected text"
          : "Create a todo for this message"}
      </p>
      <p className="mx-3 mt-1.5 line-clamp-2 break-words border-l-2 border-border pl-2 text-xs leading-5 text-muted-foreground">
        {request.quote}
      </p>
      <VoiceInputTextarea
        ref={field}
        aria-label="Note for the todo"
        rows={1}
        maxLength={MAX_REQUEST_NOTE}
        value={note}
        disabled={busy}
        placeholder="What is the todo for? (optional)"
        // 16px on phones keeps iOS from zooming in on focus. The right padding
        // leaves room for bb's microphone.
        className="block w-full resize-none bg-transparent py-2.5 pl-3 pr-10 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground md:text-sm md:leading-5"
        onValueChange={setNote}
        onVoiceInputActiveChange={setRecording}
        onKeyDown={(event) => {
          // On a touch keyboard Return adds a line; the Add button submits.
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          if (isTouch()) return;
          event.preventDefault();
          add();
        }}
      />
      <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
        <span className="min-w-0 truncate pl-1 text-[11px] text-muted-foreground">
          Joins your next message as a chip
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            className="h-7 px-2"
            onClick={() => requestStore.close()}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canAdd}
            className="h-7 px-2.5"
            onClick={add}
          >
            Add
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Always mounted; shows the note card while a todo request is being written. */
export function TodoRequestOverlay(_props: ExperimentalAppOverlayProps) {
  const request = useSyncExternalStore(requestStore.subscribe, requestStore.getSnapshot);
  if (request === null) return null;
  // A new message or passage starts a new card, with an empty note.
  return (
    <RequestCard
      key={`${request.threadId}:${request.messageSeq}:${request.part}:${request.quote}`}
      request={request}
    />
  );
}
