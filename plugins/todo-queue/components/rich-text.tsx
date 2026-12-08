// Text of a todo with its references as links: web pages, issue and task
// keys, threads, and files on the thread's machine.
import { useMemo, type MouseEvent, type ReactNode } from "react";
import {
  Markdown,
  UrlLink,
  experimental_FileLink as FileLink,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import {
  linkifyMarkdown,
  parseFileHref,
  segmentText,
  type LinkRule,
} from "@/lib/references";
import type { Todo } from "../shared/model";

/** What turning a todo's references into links needs to know. */
export interface LinkContext {
  rules: readonly LinkRule[];
}

export const NO_LINKS: LinkContext = { rules: [] };

const LINK_CLASS =
  "text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary";

/** One line of a todo, with what it refers to as links. */
export function RichText({
  text,
  todo,
  links,
}: {
  text: string;
  todo: Pick<Todo, "hostId">;
  links: LinkContext;
}): ReactNode {
  const segments = useMemo(() => segmentText(text, links.rules), [text, links.rules]);
  return (
    <>
      {segments.map((segment, index) => {
        const key = `${index}:${segment.text}`;
        if (segment.kind === "link") {
          return (
            <UrlLink key={key} href={segment.href} className={LINK_CLASS}>
              {segment.text}
            </UrlLink>
          );
        }
        // Without the machine there is nowhere to open the file from.
        if (segment.kind === "file" && todo.hostId !== null) {
          return (
            <FileLink
              key={key}
              target={{ kind: "host", hostId: todo.hostId, path: segment.path }}
              location={
                segment.line === null
                  ? null
                  : { kind: "line", line: segment.line, column: null }
              }
              className={LINK_CLASS}
            >
              {segment.text}
            </FileLink>
          );
        }
        return <span key={key}>{segment.text}</span>;
      })}
    </>
  );
}

/** A todo's Markdown body, rendered by BB, with its references as links. */
export function RichMarkdown({
  content,
  todo,
  links,
  part = "details",
  className = "text-sm",
}: {
  content: string;
  todo: Pick<Todo, "id" | "revision" | "threadId" | "projectId" | "hostId">;
  links: LinkContext;
  /** Which text of the todo this is, when a card renders several. */
  part?: string;
  className?: string;
}) {
  const navigate = useBbNavigate();
  const linked = useMemo(
    () => linkifyMarkdown(content, links.rules),
    [content, links.rules],
  );
  // BB's Markdown renders a file link as a plain anchor it cannot follow, so
  // the click is taken here, before the anchor acts on it.
  const openFile = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.getAttribute("href") ?? null;
    const file = href === null ? null : parseFileHref(href);
    if (file === null) return;
    event.preventDefault();
    event.stopPropagation();
    const opened =
      todo.hostId !== null &&
      navigate.experimental_openFilePreview({
        target: { kind: "host", hostId: todo.hostId, path: file.path },
        location:
          file.line === null
            ? null
            : { kind: "line", line: file.line, column: null },
      });
    if (!opened) {
      toast.error(`Could not open ${file.path}. BB previews files, not folders.`);
    }
  };
  return (
    <div onClickCapture={openFile}>
      <Markdown
        content={linked}
        className={className}
        // Naming the thread lets the UI plugins that render fenced blocks in
        // chat messages render them here the same way.
        experimental_message={{
          id: `todo-${todo.id}-rev-${todo.revision}-${part}`,
          threadId: todo.threadId,
          turnId: null,
          projectId: todo.projectId,
        }}
      />
    </div>
  );
}
