// Todo Queue — frontend entry.
//
// Compiled by `bb plugin build` into dist/app.js + dist/app.css. React and
// @get-bb/plugin-sdk/app come from the BB app at load time, so this file only
// runs inside BB.
import {
  definePluginApp,
  experimental_MESSAGE_ACTION_GROUPS as MESSAGE_ACTION_GROUPS,
  experimental_THREAD_CONTEXT_SEGMENT_GROUPS as SEGMENT_GROUPS,
  experimental_useAppPanel,
  experimental_useFixedTabTarget,
  experimental_useTabVisible,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import type {
  ExperimentalBadge,
  JsonValue,
  PluginMessageDirectiveProps,
  PluginNavPanelProps,
  ExperimentalThreadContextSegmentInput,
  ExperimentalThreadContextSegmentProps,
  ExperimentalThreadRowMetadataProps,
  ExperimentalThreadTabProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { KeyboardSettings } from "@/components/keyboard-settings";
import { SwitchList } from "@/components/switch-settings";
import { ProjectNotifyList } from "@/components/project-notify-settings";
import { QueueView } from "@/components/queue-view";
import { TodoRequestOverlay } from "@/components/todo-request-card";
import { useQueueSummary } from "@/hooks/use-todos";
import { useUiPrefs } from "@/hooks/use-ui-prefs";
import { requestStore } from "@/lib/request-store";
import { cn } from "@/lib/utils";
import type { QueueSummaryDto } from "./server/contract";
import { REPLY_DIRECTIVE, parseReplyIds } from "./shared/model";
import { MAX_REQUEST_QUOTE } from "./shared/request";
import { UI_SECTIONS, type UiPrefs } from "./shared/ui-settings";

/** Where a link to one todo points the thread's Todos tab. */
interface TodoTarget {
  [key: string]: JsonValue;
  todoId: number;
}

function isTodoTarget(value: JsonValue): value is TodoTarget {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const id = (value as { todoId?: unknown }).todoId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

const THREAD_TAB = {
  id: "todos",
  context: { kind: "thread" },
  availability: "fixed",
  experimental_target: { validate: isTodoTarget },
} as const;

/** The Todos page's path, and the part after it that names one todo. */
const PAGE_PATH = "todos";

function todoIdOf(subPath: string): number | null {
  let segment: string;
  try {
    segment = decodeURIComponent(subPath.split("/")[0] ?? "");
  } catch {
    return null;
  }
  if (!/^\d+$/u.test(segment)) return null;
  const id = Number(segment);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** "3 open todos, 1 urgent" */
function describeOpen(counts: { open: number; urgent: number }): string {
  const urgent = counts.urgent > 0 ? `, ${counts.urgent} urgent` : "";
  return `${plural(counts.open, "open todo")}${urgent}`;
}

/** The page listing every thread's todos; `/todos/41` shows todo 41 alone. */
function TodosPage({ subPath }: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border w-full max-w-3xl px-4 pb-6 pt-3 has-[[data-todo-board]]:h-full has-[[data-todo-board]]:max-w-none md:px-5 md:pt-4">
        <QueueView
          visible
          focusId={todoIdOf(subPath)}
          onShowAll={() => navigate.toPluginPanel(PAGE_PATH)}
        />
      </div>
    </div>
  );
}

function useTodosBadge(): ExperimentalBadge | null {
  const summary = useQueueSummary();
  const { showSidebarBadge } = useUiPrefs();
  if (!showSidebarBadge || summary === null || summary.open === 0) return null;
  return {
    count: summary.open,
    tone: summary.urgent > 0 ? "critical" : summary.high > 0 ? "warning" : "neutral",
    label: describeOpen(summary),
  };
}

/** One thread's todos, in its side panel. */
function ThreadTodosTab({ threadId }: ExperimentalThreadTabProps) {
  // BB keeps a closed panel's tab mounted; read only while it is showing.
  const visible = experimental_useTabVisible();
  // Set by a link to one todo; cleared to go back to the list.
  const target = experimental_useFixedTabTarget<TodoTarget>(THREAD_TAB);
  return (
    // The space under the list is inside the scrolled content, not padding of
    // the scroll box: the hotkey legend sticks to the box's content edge and
    // would otherwise float above a strip of scrolling cards.
    <div className="h-full min-h-0 overflow-y-auto px-3 pt-3">
      <div className="box-border pb-3 has-[[data-todo-board]]:h-full">
        <QueueView
          threadId={threadId}
          visible={visible}
          focusId={target?.target.todoId ?? null}
          focusKey={target?.sequence ?? 0}
          onShowAll={() => target?.clear()}
        />
      </div>
    </div>
  );
}

/** The tab appears once a thread has a todo, and stays for its history. */
function useThreadHasTodos({ threadId }: { threadId: string }): boolean {
  const summary = useQueueSummary();
  const { showThreadTab } = useUiPrefs();
  return showThreadTab && (summary?.byThread[threadId]?.total ?? 0) > 0;
}

function useThreadHasOpenTodos({
  threadId,
}: ExperimentalThreadContextSegmentInput): boolean {
  const summary = useQueueSummary();
  const { showComposerChip } = useUiPrefs();
  return showComposerChip && (summary?.byThread[threadId]?.open ?? 0) > 0;
}

/** A chip above the composer that opens the thread's Todos tab. */
function ThreadTodosChip({ threadId }: ExperimentalThreadContextSegmentProps) {
  const summary = useQueueSummary();
  const panel = experimental_useAppPanel();
  const counts = summary?.byThread[threadId];
  if (counts === undefined || counts.open === 0) return null;
  return (
    <button
      type="button"
      onClick={() => panel.openTab({ tab: THREAD_TAB })}
      title={`${describeOpen(counts)} waiting on you`}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded text-xs hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        counts.urgent > 0 ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <Icon name="ListTodo" className="size-3.5" aria-hidden />
      {plural(counts.open, "todo")}
    </button>
  );
}

/** The open count on a thread's row in thread lists. */
function ThreadRowTodos({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<QueueSummaryDto | null>) {
  const { showThreadRowCount } = useUiPrefs();
  const counts = data?.byThread[thread.id];
  if (!showThreadRowCount || counts === undefined || counts.open === 0) return null;
  return (
    <span
      title={`${describeOpen(counts)} waiting on you`}
      className={cn(
        "inline-flex items-center gap-0.5 text-xs",
        counts.urgent > 0 ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <Icon name="ListTodo" className="size-3" aria-hidden />
      {counts.open}
    </span>
  );
}

/**
 * The line an agent ends a reply to a todo with, `::todo-reply{id="41"}`,
 * shown as a link that opens the todo in the thread's Todos tab, or on the
 * Todos page where the tab cannot open.
 */
function ReplyLink({ attributes, source }: PluginMessageDirectiveProps) {
  const panel = experimental_useAppPanel();
  const navigate = useBbNavigate();
  const { replyLinks } = useUiPrefs();
  const ids = parseReplyIds(attributes.id ?? attributes.ids ?? "");
  if (ids.length === 0) {
    return <span className="text-xs text-muted-foreground">{source}</span>;
  }
  const open = (todoId: number) => {
    if (panel.openTab({ tab: THREAD_TAB, target: { todoId } })) return;
    navigate.toPluginPanel(PAGE_PATH, { subPath: String(todoId) });
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Icon name="ListTodo" className="size-3.5" aria-hidden />
      {ids.length === 1 ? "Reply to todo" : "Reply to todos"}
      {ids.map((id, index) => (
        <span key={id}>
          {replyLinks ? (
            <button
              type="button"
              onClick={() => open(id)}
              title={`Open todo #${id}`}
              className="cursor-pointer rounded underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              #{id}
            </button>
          ) : (
            `#${id}`
          )}
          {index < ids.length - 1 ? "," : null}
        </span>
      ))}
    </span>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "todos",
    title: "Todos",
    icon: "ListTodo",
    path: PAGE_PATH,
    component: TodosPage,
    experimental_useBadge: useTodosBadge,
  });
  app.slots.experimental_tab({
    ...THREAD_TAB,
    title: "Todos",
    icon: "ListTodo",
    tooltip: "What this thread needs from you",
    layout: "flush",
    component: ThreadTodosTab,
    useVisible: useThreadHasTodos,
  });
  app.slots.messageDirective({ id: REPLY_DIRECTIVE, component: ReplyLink });
  // The switches sit under headings of their own; BB's own settings list,
  // shown above these sections, has none.
  for (const section of UI_SECTIONS) {
    app.slots.settingsSection({
      id: section.id,
      title: section.title,
      description: section.description,
      component:
        section.id === "keys"
          ? () => <KeyboardSettings switches={section.switches} />
          : () => <SwitchList switches={section.switches} />,
    });
    if (section.id === "notify") {
      app.slots.settingsSection({
        id: "notify-projects",
        title: "Notifications by project",
        description:
          "Off: a project's todos send no notifications at all. On: the switches above decide.",
        component: () => <ProjectNotifyList />,
      });
    }
  }
  app.slots.experimental_threadContextSegment({
    id: "todos",
    title: "Todos",
    group: SEGMENT_GROUPS.thread,
    order: 50,
    summary: ThreadTodosChip,
    useVisible: useThreadHasOpenTodos,
  });
  app.slots.experimental_threadRowMetadata<QueueSummaryDto | null>({
    id: "todos",
    order: 20,
    useData: useQueueSummary,
    component: ThreadRowTodos,
  });

  // "Create a todo" in a chat message's menu, next to bb's Add to chat, and
  // in the menu for text selected in an agent's message. It opens a note
  // card; the request then rides in the user's next message.
  app.slots.experimental_appOverlay({
    id: "todo-request",
    component: TodoRequestOverlay,
  });
  app.slots.messageAction<UiPrefs>({
    id: "create-todo",
    title: "Create a todo",
    icon: "ListTodo",
    experimental_placement: "menu",
    experimental_group: MESSAGE_ACTION_GROUPS.compose,
    experimental_order: 20,
    experimental_useData: useUiPrefs,
    experimental_item: ({ message, composer, data }) => {
      const quote = message.text.trim();
      // A message still being written can change under the request.
      if (
        !data.todoFromMessage ||
        composer === null ||
        quote === "" ||
        !message.experimental_settled
      ) {
        return null;
      }
      return {
        label: "Create a todo",
        run: () =>
          requestStore.open({
            threadId: message.threadId,
            messageSeq: message.experimental_messageSeq,
            role: message.role,
            part: "message",
            quote: quote.slice(0, MAX_REQUEST_QUOTE),
            composer,
          }),
      };
    },
    experimental_selectionItem: ({ message, composer, data, selection }) => {
      // The Markdown source keeps code spans and lists as the agent wrote them.
      const quote = selection.markdown.trim() || selection.text.trim();
      if (
        !data.todoFromSelection ||
        composer === null ||
        quote === "" ||
        !message.experimental_settled
      ) {
        return null;
      }
      return {
        label: "Create a todo",
        run: () =>
          requestStore.open({
            threadId: message.threadId,
            messageSeq: message.experimental_messageSeq,
            role: message.role,
            part: "selection",
            quote: quote.slice(0, MAX_REQUEST_QUOTE),
            composer,
          }),
      };
    },
  });
});
