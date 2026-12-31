// The controls over a list of todos, in one row: the search box, a button for
// everything else, and the layout. The rest sits in a panel under the button.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  BOARD_GROUP_KEYS,
  DEFAULT_VIEW,
  FEED_KINDS,
  GROUP_KEYS,
  GROUP_LABELS,
  GROUP_SORT_KEYS,
  GROUP_SORT_LABELS,
  LAYOUTS,
  SORT_KEYS,
  SORT_LABELS,
  STATUS_LABELS,
  VIEW_STATUSES,
  countActiveFilters,
  type FacetCounts,
  type FeedKind,
  type Layout,
  type QueueView,
  type ViewStatus,
} from "@/lib/queue";
import {
  PRIORITY_INFO,
  TODO_PRIORITIES,
  TODO_TYPES,
  TYPE_INFO,
} from "../shared/model";
import { FEED_ICON, FEED_WHO } from "./feed";

export interface FilterChoice {
  id: string;
  label: string;
}

/**
 * A count next to a filter's name; dimmer than the name it belongs to. It is
 * kept out of the control's accessible name, which stays the filter's name.
 */
function Count({ value }: { value: number }) {
  return (
    <span aria-hidden className="tabular-nums opacity-60" data-count>
      {value}
    </span>
  );
}

/** One button of a joined pair or row, where one is always pressed. */
const SEGMENT =
  "inline-flex h-8 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";
const SEGMENT_ON = "bg-state-active font-medium text-foreground";
const SEGMENT_OFF =
  "text-muted-foreground hover:bg-state-hover hover:text-foreground";

/** A labelled line of the panel. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2">
      <span aria-hidden className="pt-1.5 text-xs text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

function Select<T extends string>({
  label,
  value,
  choices,
  labels,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly T[];
  labels: Record<T, string>;
  onChange(value: T): void;
}) {
  return (
    <Field label={label}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => {
          const next = choices.find((choice) => choice === event.target.value);
          if (next !== undefined) onChange(next);
        }}
        className="h-8 w-full min-w-0 cursor-pointer rounded-md border border-input bg-transparent px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {labels[choice]}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Pick any number of values; none picked means all of them. */
function Checklist({
  label,
  choices,
  picked,
  counts,
  onChange,
}: {
  label: string;
  choices: readonly FilterChoice[];
  picked: readonly string[];
  counts: ReadonlyMap<string, number> | null;
  onChange(picked: string[]): void;
}) {
  // What the other filters leave empty is out of the way, unless picked.
  const listed = choices.filter(
    ({ id }) => counts === null || (counts.get(id) ?? 0) > 0 || picked.includes(id),
  );
  if (choices.length < 2 && picked.length === 0) return null;
  return (
    <Field label={label}>
      <div
        role="group"
        aria-label={label}
        className="max-h-40 overflow-y-auto rounded-md border border-input p-1"
      >
        {listed.map((choice) => (
          <label
            key={choice.id}
            className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-foreground hover:bg-state-hover"
          >
            <input
              type="checkbox"
              checked={picked.includes(choice.id)}
              onChange={() => onChange(toggled(picked, choice.id))}
              className="size-3.5 shrink-0 cursor-pointer accent-primary"
            />
            <span className="min-w-0 flex-1 truncate" title={choice.label}>
              {choice.label}
            </span>
            {counts === null ? null : <Count value={counts.get(choice.id) ?? 0} />}
          </label>
        ))}
      </div>
    </Field>
  );
}

function Toggle({
  pressed,
  onToggle,
  children,
}: {
  pressed: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cn(
        "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        pressed
          ? "border-foreground bg-state-active text-foreground"
          : "border-border text-muted-foreground hover:bg-state-hover hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

const LAYOUT_INFO: Record<Layout, { label: string; icon: string }> = {
  list: { label: "List view", icon: "ListView" },
  board: { label: "Board view", icon: "Columns2" },
  feed: { label: "Feed view", icon: "News01" },
};

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((entry) => entry !== value)
    : [...list, value];
}

export function QueueToolbar({
  view,
  onChange,
  compact,
  projects,
  threads,
  statusCounts,
  facets,
  kindCounts,
  folds,
}: {
  view: QueueView;
  onChange(patch: Partial<QueueView>): void;
  /** True in a thread's tab: nothing about projects or threads. */
  compact: boolean;
  projects: FilterChoice[];
  threads: FilterChoice[];
  /** Todos in each list, before any filter; null until they are known. */
  statusCounts: Record<ViewStatus, number> | null;
  /** What each filter value would show; null until the list has loaded. */
  facets: FacetCounts | null;
  /** Rows of the feed per kind, under every other filter. */
  kindCounts: ReadonlyMap<FeedKind, number>;
  /** Buttons that fold every group or todo; null when nothing folds. */
  folds: ReactNode;
}) {
  const board = view.layout === "board";
  const feed = view.layout === "feed";
  // Columns per status show every status, and so does the feed.
  const picksStatus = !feed && (!board || view.group !== "status");
  // What the other filters leave empty is out of the way, unless picked.
  const kinds = FEED_KINDS.filter(
    (kind) => kindCounts.has(kind) || view.kinds.includes(kind),
  );
  // The search box is in sight; what the panel hides is counted on its button.
  const hidden =
    countActiveFilters({ ...view, query: "" }) +
    (picksStatus && view.status !== DEFAULT_VIEW.status ? 1 : 0);
  const clearable = hidden > 0 || view.query !== "";
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || button.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  return (
    <div
      className="relative flex items-center gap-2"
      role="toolbar"
      aria-label="Filter and sort todos"
    >
      <Input
        type="search"
        value={view.query}
        onChange={(event) => onChange({ query: event.target.value })}
        placeholder="Search todos"
        aria-label="Search todos"
        className="h-8 min-w-0 flex-1 text-xs"
      />
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`View options${
          hidden === 0 ? "" : `, ${hidden} filter${hidden === 1 ? "" : "s"} on`
        }`}
        title="Filter, group and sort"
        onClick={() => setOpen((shown) => !shown)}
        className={cn(
          SEGMENT,
          "relative w-8 shrink-0 justify-center rounded-md border border-input",
          open ? SEGMENT_ON : SEGMENT_OFF,
        )}
      >
        <Icon name="MoreHorizontal" className="size-4" aria-hidden />
        {hidden === 0 ? null : (
          <span
            aria-hidden
            className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-none text-primary-foreground"
          >
            {hidden}
          </span>
        )}
      </button>
      <div
        role="group"
        aria-label="Layout"
        className="inline-flex shrink-0 overflow-hidden rounded-md border border-input"
      >
        {LAYOUTS.map((layout) => (
          <button
            key={layout}
            type="button"
            aria-pressed={view.layout === layout}
            aria-label={LAYOUT_INFO[layout].label}
            title={LAYOUT_INFO[layout].label}
            onClick={() => onChange({ layout })}
            className={cn(
              SEGMENT,
              "w-8 justify-center",
              view.layout === layout ? SEGMENT_ON : SEGMENT_OFF,
            )}
          >
            <Icon name={LAYOUT_INFO[layout].icon} className="size-3.5" aria-hidden />
          </button>
        ))}
      </div>

      {open ? (
        <div
          ref={panel}
          role="dialog"
          aria-label="View options"
          tabIndex={-1}
          // The list around the toolbar has keys of its own.
          onKeyDown={(event) => {
            if (!event.metaKey && !event.ctrlKey) event.stopPropagation();
            if (event.key !== "Escape") return;
            event.preventDefault();
            setOpen(false);
            button.current?.focus();
          }}
          className="absolute right-0 top-full z-20 mt-1.5 max-h-[70vh] w-96 max-w-full space-y-2.5 overflow-y-auto rounded-lg border border-border bg-background p-3 shadow-lg outline-none"
        >
          {picksStatus ? (
            <Field label="Status">
              <div role="group" aria-label="Status" className="flex flex-wrap gap-1">
                {VIEW_STATUSES.map((status) => (
                  <Toggle
                    key={status}
                    pressed={view.status === status}
                    onToggle={() => onChange({ status })}
                  >
                    {STATUS_LABELS[status]}
                    {statusCounts === null ? null : (
                      <Count value={statusCounts[status]} />
                    )}
                  </Toggle>
                ))}
              </div>
            </Field>
          ) : null}
          {board ? (
            <Select
              label="Group by"
              value={view.boardGroup}
              choices={BOARD_GROUP_KEYS.filter(
                (key) => !compact || (key !== "project" && key !== "thread"),
              )}
              labels={GROUP_LABELS}
              onChange={(boardGroup) => onChange({ boardGroup })}
            />
          ) : compact || feed ? null : (
            <Select
              label="Group by"
              value={view.group}
              choices={GROUP_KEYS}
              labels={GROUP_LABELS}
              onChange={(group) => onChange({ group })}
            />
          )}
          {view.group === "none" ? null : (
            <Select
              label="Sort groups"
              value={view.groupSort}
              choices={GROUP_SORT_KEYS}
              labels={GROUP_SORT_LABELS}
              onChange={(groupSort) => onChange({ groupSort })}
            />
          )}
          {feed ? null : (
            <Select
              label="Sort todos"
              value={view.sort}
              choices={SORT_KEYS.filter((key) => !compact || key !== "thread")}
              labels={SORT_LABELS}
              onChange={(sort) => onChange({ sort })}
            />
          )}
          {feed ? (
            <Field label="Show">
              <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
                {(["unread", "read"] as const).map((seen) => (
                  <Toggle
                    key={seen}
                    pressed={view.seen === seen}
                    onToggle={() => onChange({ seen: view.seen === seen ? "all" : seen })}
                  >
                    {seen === "unread" ? "Unread" : "Read"}
                    {facets === null ? null : <Count value={facets.seen[seen]} />}
                  </Toggle>
                ))}
              </div>
            </Field>
          ) : null}
          {kinds.length > 0 ? (
            <Field label="Updates">
              <div role="group" aria-label="Updates" className="flex flex-wrap gap-1">
                {kinds.map((kind) => (
                  <Toggle
                    key={kind}
                    pressed={view.kinds.includes(kind)}
                    onToggle={() => onChange({ kinds: toggled(view.kinds, kind) })}
                  >
                    <Icon
                      name={FEED_ICON[kind]}
                      fallback="MessageSquare"
                      className="size-3"
                      aria-hidden
                    />
                    {FEED_WHO[kind]}
                    <Count value={kindCounts.get(kind) ?? 0} />
                  </Toggle>
                ))}
              </div>
            </Field>
          ) : null}
          <Field label="Type">
            <div role="group" aria-label="Type" className="flex flex-wrap gap-1">
              {TODO_TYPES.map((type) => (
                <Toggle
                  key={type}
                  pressed={view.types.includes(type)}
                  onToggle={() => onChange({ types: toggled(view.types, type) })}
                >
                  <Icon
                    name={TYPE_INFO[type].icon}
                    fallback="ListTodo"
                    className="size-3"
                    aria-hidden
                  />
                  {TYPE_INFO[type].label}
                  {facets === null ? null : <Count value={facets.types[type]} />}
                </Toggle>
              ))}
            </div>
          </Field>
          <Field label="Priority">
            <div role="group" aria-label="Priority" className="flex flex-wrap gap-1">
              {TODO_PRIORITIES.map((priority) => (
                <Toggle
                  key={priority}
                  pressed={view.priorities.includes(priority)}
                  onToggle={() =>
                    onChange({ priorities: toggled(view.priorities, priority) })
                  }
                >
                  {PRIORITY_INFO[priority].label}
                  {facets === null ? null : (
                    <Count value={facets.priorities[priority]} />
                  )}
                </Toggle>
              ))}
            </div>
          </Field>
          {compact ? null : (
            <>
              <Checklist
                label="Projects"
                choices={projects}
                picked={view.projectIds}
                counts={facets?.projects ?? null}
                onChange={(projectIds) => onChange({ projectIds })}
              />
              <Checklist
                label="Threads"
                choices={threads}
                picked={view.threadIds}
                counts={facets?.threads ?? null}
                onChange={(threadIds) => onChange({ threadIds })}
              />
            </>
          )}
          {folds === null && !clearable ? null : (
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2.5">
              {folds}
              {clearable ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto text-muted-foreground"
                  onClick={() =>
                    onChange({
                      status: DEFAULT_VIEW.status,
                      types: DEFAULT_VIEW.types,
                      priorities: DEFAULT_VIEW.priorities,
                      projectIds: DEFAULT_VIEW.projectIds,
                      threadIds: DEFAULT_VIEW.threadIds,
                      // Of the feed alone: elsewhere it is out of sight.
                      ...(feed ? { seen: DEFAULT_VIEW.seen, kinds: DEFAULT_VIEW.kinds } : {}),
                      query: DEFAULT_VIEW.query,
                    })
                  }
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
