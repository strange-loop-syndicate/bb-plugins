// Filter and sort controls for a list of todos. The Todos page shows every
// control; a thread's tab is narrow, so it folds the filters behind a button.
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  DEFAULT_VIEW,
  GROUP_KEYS,
  GROUP_LABELS,
  SORT_KEYS,
  SORT_LABELS,
  STATUS_LABELS,
  countActiveFilters,
  type QueueView,
} from "@/lib/queue";
import {
  PRIORITY_INFO,
  STATUS_SCOPES,
  TODO_PRIORITIES,
  TODO_TYPES,
  TYPE_INFO,
} from "../shared/model";

export interface FilterChoice {
  id: string;
  label: string;
}

const SELECT_CLASS =
  "h-8 min-w-0 max-w-[14rem] cursor-pointer rounded-md border border-input bg-transparent px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={SELECT_CLASS}
    >
      {children}
    </select>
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
}: {
  view: QueueView;
  onChange(patch: Partial<QueueView>): void;
  /** True in a thread's tab: no project or thread filter, filters folded. */
  compact: boolean;
  projects: FilterChoice[];
  threads: FilterChoice[];
}) {
  const activeFilters = countActiveFilters(view);
  const [filtersOpen, setFiltersOpen] = useState(!compact || activeFilters > 0);
  const showFilters = !compact || filtersOpen;

  return (
    <div className="space-y-2" role="toolbar" aria-label="Filter and sort todos">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Status"
          className="inline-flex overflow-hidden rounded-md border border-input"
        >
          {STATUS_SCOPES.map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={view.status === status}
              onClick={() => onChange({ status })}
              className={cn(
                "h-8 cursor-pointer px-3 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                view.status === status
                  ? "bg-state-active font-medium text-foreground"
                  : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
              )}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
        <Select
          label="Sort"
          value={view.sort}
          onChange={(value) =>
            onChange({ sort: SORT_KEYS.find((key) => key === value) ?? "priority" })
          }
        >
          {SORT_KEYS.filter((key) => !compact || key !== "thread").map((key) => (
            <option key={key} value={key}>
              {SORT_LABELS[key]}
            </option>
          ))}
        </Select>
        {compact ? null : (
          <Select
            label="Group"
            value={view.group}
            onChange={(value) =>
              onChange({ group: GROUP_KEYS.find((key) => key === value) ?? "none" })
            }
          >
            {GROUP_KEYS.map((key) => (
              <option key={key} value={key}>
                {GROUP_LABELS[key]}
              </option>
            ))}
          </Select>
        )}
        {compact ? (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <Icon name="Filter" aria-hidden />
            Filters{activeFilters > 0 ? ` (${activeFilters})` : ""}
          </Button>
        ) : null}
        {activeFilters > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              onChange({
                types: DEFAULT_VIEW.types,
                priorities: DEFAULT_VIEW.priorities,
                projectId: null,
                threadId: null,
                query: "",
              })
            }
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {showFilters ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={view.query}
            onChange={(event) => onChange({ query: event.target.value })}
            placeholder="Search todos"
            aria-label="Search todos"
            className="h-8 w-44 text-xs"
          />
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
              </Toggle>
            ))}
          </div>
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
              </Toggle>
            ))}
          </div>
          {compact || projects.length < 2 ? null : (
            <Select
              label="Project"
              value={view.projectId ?? ""}
              onChange={(value) => onChange({ projectId: value === "" ? null : value })}
            >
              <option value="">All projects</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.label}
                </option>
              ))}
            </Select>
          )}
          {compact || threads.length < 2 ? null : (
            <Select
              label="Thread"
              value={view.threadId ?? ""}
              onChange={(value) => onChange({ threadId: value === "" ? null : value })}
            >
              <option value="">All threads</option>
              {threads.map((thread) => (
                <option key={thread.id} value={thread.id}>
                  {thread.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      ) : null}
    </div>
  );
}
