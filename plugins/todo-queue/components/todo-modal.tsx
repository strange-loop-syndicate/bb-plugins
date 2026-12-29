// One todo over the board: a column is too narrow to read and answer it in.
import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { experimental_usePluginId } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { parseFileHref } from "@/lib/references";

const FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex='0']";

export function TodoModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  const pluginId = experimental_usePluginId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // The card takes the focus, so its keys work at once.
    const card = panel.current?.querySelector<HTMLElement>("article");
    (card ?? panel.current)?.focus({ preventScroll: true });
    // On the document, so that a field or a menu inside takes Escape first.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // The board under this has keys of its own. Escape goes on to the document,
    // and so do BB's shortcuts.
    if (event.key !== "Escape" && !event.metaKey && !event.ctrlKey) {
      event.stopPropagation();
    }
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const stops = Array.from(
      panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    ).filter((stop) => stop.closest("[hidden]") === null);
    const [first, last] = [stops[0], stops.at(-1)];
    const at = document.activeElement;
    const leaves = event.shiftKey
      ? at === first || !stops.includes(at as HTMLElement)
      : at === last;
    if (!leaves) return;
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  };

  return createPortal(
    <div
      // Outside the plugin's page its styles apply only under these marks.
      data-bb-portaled-overlay=""
      data-bb-plugin-root=""
      data-bb-plugin={pluginId}
      // Clear of a phone's status bar and home bar.
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] md:p-8"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        // A file opens in the panel beside the page, under this one.
        onClickCapture={(event) => {
          const link = (event.target as Element).closest("a")?.getAttribute("href");
          if (link && parseFileHref(link) !== null) onClose();
        }}
        className="flex max-h-full w-full max-w-3xl flex-col rounded-xl border border-border bg-background text-foreground shadow-lg outline-none"
      >
        <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-2 text-xs text-muted-foreground">
          {title}
          <button
            type="button"
            aria-label="Close"
            title="Close (Escape)"
            onClick={onClose}
            className="-mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon name="X" className="size-4" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
