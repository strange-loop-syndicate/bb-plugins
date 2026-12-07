// The todo data model, shared by the server and the frontend bundle.
//
// Keep this file browser-safe: it may import zod and nothing else, because
// app.tsx bundles it for the labels, limits, and types the UI shares with the
// server.
import { z } from "zod";

export const TODO_TYPES = [
  "ask",
  "decide",
  "review",
  "approve",
  "do",
  "fyi",
] as const;
export type TodoType = (typeof TODO_TYPES)[number];

export const TODO_PRIORITIES = ["urgent", "high", "normal"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

export const TODO_STATUSES = [
  "open",
  "answered",
  "dismissed",
  "withdrawn",
] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

/** How the list endpoints group the four statuses. */
export const STATUS_SCOPES = ["open", "done", "all"] as const;
export type StatusScope = (typeof STATUS_SCOPES)[number];

export const DELIVERIES = ["sent", "queued", "deferred", "failed"] as const;
export type Delivery = (typeof DELIVERIES)[number];

export interface TodoOption {
  label: string;
  /** One line on what picking this option leads to. */
  detail: string | null;
}

interface TypeInfo {
  label: string;
  /** What the user is asked to do, for tool descriptions and tooltips. */
  hint: string;
  /** A BB built-in icon name; the host has no icon for other names. */
  icon: string;
  /** Options the plugin supplies when the agent gives none. */
  defaultOptions: readonly string[];
}

export const TYPE_INFO: Record<TodoType, TypeInfo> = {
  ask: {
    label: "Ask",
    hint: "answer a question",
    icon: "MessageQuestion",
    defaultOptions: [],
  },
  decide: {
    label: "Decide",
    hint: "pick one of several options",
    icon: "Fork",
    defaultOptions: [],
  },
  review: {
    label: "Review",
    hint: "look at an artifact and judge it",
    icon: "Eye",
    defaultOptions: ["Looks good", "Needs changes"],
  },
  approve: {
    label: "Approve",
    hint: "give a yes or no before work continues",
    icon: "SecurityCheck",
    defaultOptions: ["Approve", "Reject"],
  },
  do: {
    label: "Do",
    hint: "take an action only the user can take",
    icon: "UserRound",
    defaultOptions: ["Done", "Won't do"],
  },
  fyi: {
    label: "FYI",
    hint: "read and acknowledge",
    icon: "Info",
    defaultOptions: ["Acknowledge"],
  },
};

export const PRIORITY_INFO: Record<
  TodoPriority,
  { label: string; rank: number }
> = {
  urgent: { label: "Urgent", rank: 0 },
  high: { label: "High", rank: 1 },
  normal: { label: "Normal", rank: 2 },
};

/** Realtime channel the server publishes on after every queue change. */
export const TODOS_CHANGED = "todos-changed";

export const MAX_POINTS = 3;
export const MAX_OPTIONS = 5;
/** Change notes kept on a todo; older ones drop off. */
export const MAX_HISTORY = 20;
/** Longest free-text answer the user can send. */
export const MAX_ANSWER_TEXT = 4000;

/** Per-field length caps, in characters. */
export interface TodoLimits {
  title: number;
  recommendation: number;
  point: number;
  optionLabel: number;
  optionDetail: number;
  details: number;
  note: number;
}

export const BREVITY_LEVELS = ["tight", "standard", "roomy"] as const;
export type BrevityLevel = (typeof BREVITY_LEVELS)[number];

export const BREVITY_PRESETS: Record<BrevityLevel, TodoLimits> = {
  tight: {
    title: 60,
    recommendation: 120,
    point: 90,
    optionLabel: 32,
    optionDetail: 80,
    details: 800,
    note: 100,
  },
  standard: {
    title: 80,
    recommendation: 160,
    point: 120,
    optionLabel: 40,
    optionDetail: 120,
    details: 1500,
    note: 120,
  },
  roomy: {
    title: 120,
    recommendation: 240,
    point: 180,
    optionLabel: 60,
    optionDetail: 180,
    details: 4000,
    note: 160,
  },
};

export interface TodoPolicy {
  limits: TodoLimits;
  /** False rejects any `details` body. */
  allowDetails: boolean;
}

// Wire schemas ---------------------------------------------------------------

const optionSchema = z.object({
  label: z.string(),
  detail: z.string().nullable(),
});

const historyEntrySchema = z.object({
  revision: z.number().int().positive(),
  atMs: z.number().int().nonnegative(),
  note: z.string(),
});
export type TodoHistoryEntry = z.infer<typeof historyEntrySchema>;

const answerSchema = z.object({
  /** 1-based index into `options`; null for a free-text answer. */
  option: z.number().int().positive().nullable(),
  optionLabel: z.string().nullable(),
  text: z.string().nullable(),
});
export type TodoAnswer = z.infer<typeof answerSchema>;

export const todoSchema = z.object({
  id: z.number().int().positive(),
  projectId: z.string(),
  threadId: z.string(),
  threadTitle: z.string().nullable(),
  threadArchived: z.boolean(),
  type: z.enum(TODO_TYPES),
  priority: z.enum(TODO_PRIORITIES),
  status: z.enum(TODO_STATUSES),
  title: z.string(),
  recommendation: z.string().nullable(),
  points: z.array(z.string()),
  options: z.array(optionSchema),
  /** 1-based index into `options`; null when there is nothing to pick. */
  recommended: z.number().int().positive().nullable(),
  details: z.string().nullable(),
  revision: z.number().int().positive(),
  /** The last revision the user saw; 0 before the first view. */
  seenRevision: z.number().int().nonnegative(),
  changeNote: z.string().nullable(),
  history: z.array(historyEntrySchema),
  createdAtMs: z.number().int().nonnegative(),
  updatedAtMs: z.number().int().nonnegative(),
  closedAtMs: z.number().int().nonnegative().nullable(),
  answer: answerSchema.nullable(),
  /** Why an agent withdrew it, or the user's note on a dismissal. */
  closeReason: z.string().nullable(),
  delivery: z.enum(DELIVERIES).nullable(),
  deliveryError: z.string().nullable(),
});
export type Todo = z.infer<typeof todoSchema>;

// Agent input ----------------------------------------------------------------

// Length caps here are only a backstop against absurd input. The configured
// limits are checked in `normalizeDraft`, which reports every overage at once
// so an agent can fix a todo in one retry.
const line = z.string().max(2000);

const optionInputSchema = z
  .object({
    label: line.describe("Short name of the option."),
    detail: line
      .optional()
      .describe("One line: what happens if the user picks this option."),
  })
  .strict();

export const todoDraftSchema = z
  .object({
    type: z
      .enum(TODO_TYPES)
      .describe(
        "ask = answer a question, decide = pick between options, review = judge an artifact, approve = yes/no gate, do = an action only the user can take, fyi = read and acknowledge.",
      ),
    priority: z
      .enum(TODO_PRIORITIES)
      .optional()
      .describe(
        "urgent = you are blocked and it cannot wait, high = needed today, normal = everything else (default).",
      ),
    title: line.describe(
      "The ask in one line, starting with a verb: what the user must do.",
    ),
    recommendation: line
      .optional()
      .describe(
        "Your recommended answer in one sentence, with the reason. Required except for fyi.",
      ),
    points: z
      .array(line)
      .optional()
      .describe(
        `Up to ${MAX_POINTS} supporting points for the recommendation. Each one line; no overlap between points, no gaps (MECE).`,
      ),
    options: z
      .array(optionInputSchema)
      .optional()
      .describe(
        `Up to ${MAX_OPTIONS} mutually exclusive options that together cover the realistic choices. Required for decide. Omit for approve, review, do and fyi to get the standard pair. Omit for ask when the answer is free text.`,
      ),
    recommended: z
      .number()
      .int()
      .optional()
      .describe(
        "1-based position of the option you recommend. Required when you give two or more options.",
      ),
    details: z
      .string()
      .max(20_000)
      .optional()
      .describe(
        "Optional Markdown shown folded under the todo: a diagram, a UI card, a table, links. Leave out unless the user needs it to answer.",
      ),
  })
  .strict();
export type TodoDraft = z.infer<typeof todoDraftSchema>;

export const todoPatchSchema = todoDraftSchema
  .partial()
  .extend({
    note: line.describe(
      "One line on what changed and why, shown to the user next to the todo.",
    ),
  })
  .strict();
export type TodoPatch = z.infer<typeof todoPatchSchema>;

/** A draft that passed every rule, ready to store. */
export interface NormalizedTodo {
  type: TodoType;
  priority: TodoPriority;
  title: string;
  recommendation: string | null;
  points: string[];
  options: TodoOption[];
  recommended: number | null;
  details: string | null;
}

export type NormalizeResult =
  | { ok: true; todo: NormalizedTodo }
  | { ok: false; problems: string[] };

/** Characters as a reader counts them, so an emoji is one, not two. */
export function charLength(text: string): number {
  return Array.from(text).length;
}

/** One line: runs of whitespace, newlines included, become a single space. */
export function singleLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

// A catch-all option breaks mutual exclusivity, and the user can always type
// a free-text answer instead of picking.
const CATCH_ALL_OPTION =
  /^(other|others|something else|none of the above|none of these|n\/a)$/iu;

function checkLength(
  problems: string[],
  field: string,
  value: string,
  limit: number,
): void {
  const length = charLength(value);
  if (length > limit) {
    problems.push(`${field} is ${length} characters; the limit is ${limit}.`);
  }
}

/**
 * Apply every format rule to a draft. Returns the stored shape, or the full
 * list of problems so the caller can fix them in one pass.
 */
export function normalizeDraft(
  draft: TodoDraft,
  policy: TodoPolicy,
): NormalizeResult {
  const { limits } = policy;
  const problems: string[] = [];
  const type = draft.type;
  const typeLabel = TYPE_INFO[type].label.toLowerCase();

  const title = singleLine(draft.title);
  if (title === "") problems.push("title is empty.");
  checkLength(problems, "title", title, limits.title);

  const recommendationText = singleLine(draft.recommendation ?? "");
  const recommendation = recommendationText === "" ? null : recommendationText;
  if (recommendation === null && type !== "fyi") {
    problems.push(
      `recommendation is required for a ${typeLabel} todo: state the answer you recommend in one sentence.`,
    );
  }
  if (recommendation !== null) {
    checkLength(
      problems,
      "recommendation",
      recommendation,
      limits.recommendation,
    );
  }

  const points = (draft.points ?? [])
    .map(singleLine)
    .filter((point) => point !== "");
  if (points.length > MAX_POINTS) {
    problems.push(
      `points has ${points.length} entries; the limit is ${MAX_POINTS}. Merge overlapping points.`,
    );
  }
  points.forEach((point, index) => {
    checkLength(problems, `points[${index + 1}]`, point, limits.point);
  });
  if (new Set(points.map((point) => point.toLowerCase())).size < points.length) {
    problems.push("points repeat each other; each point must be distinct.");
  }

  const givenOptions = draft.options ?? [];
  const usesDefaults = givenOptions.length === 0;
  const options: TodoOption[] = usesDefaults
    ? TYPE_INFO[type].defaultOptions.map((label) => ({ label, detail: null }))
    : givenOptions.map((option) => {
        const detail = singleLine(option.detail ?? "");
        return {
          label: singleLine(option.label),
          detail: detail === "" ? null : detail,
        };
      });
  if (type === "decide" && options.length < 2) {
    problems.push("a decide todo needs at least 2 options.");
  }
  if (options.length > MAX_OPTIONS) {
    problems.push(
      `options has ${options.length} entries; the limit is ${MAX_OPTIONS}.`,
    );
  }
  options.forEach((option, index) => {
    const field = `options[${index + 1}]`;
    if (option.label === "") problems.push(`${field}.label is empty.`);
    checkLength(problems, `${field}.label`, option.label, limits.optionLabel);
    if (option.detail !== null) {
      checkLength(
        problems,
        `${field}.detail`,
        option.detail,
        limits.optionDetail,
      );
    }
    if (CATCH_ALL_OPTION.test(option.label)) {
      problems.push(
        `${field} "${option.label}" is a catch-all. Remove it: the user can always type a free-text answer.`,
      );
    }
  });
  const labels = options.map((option) => option.label.toLowerCase());
  if (new Set(labels).size < labels.length) {
    problems.push(
      "options repeat a label; options must be mutually exclusive.",
    );
  }

  let recommended: number | null = draft.recommended ?? null;
  if (options.length === 0) {
    if (recommended !== null) {
      problems.push("recommended is set but there are no options.");
    }
    recommended = null;
  } else if (recommended === null) {
    if (usesDefaults || options.length === 1) {
      recommended = 1;
    } else {
      problems.push(
        "recommended is required: give the 1-based position of the option you recommend.",
      );
    }
  } else if (recommended < 1 || recommended > options.length) {
    problems.push(
      `recommended is ${recommended}; it must be between 1 and ${options.length}.`,
    );
  }

  const detailsText = (draft.details ?? "").trim();
  const details = detailsText === "" ? null : detailsText;
  if (details !== null) {
    if (!policy.allowDetails) {
      problems.push(
        "details is turned off in this plugin's settings; remove it.",
      );
    } else {
      checkLength(problems, "details", details, limits.details);
    }
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    todo: {
      type,
      priority: draft.priority ?? "normal",
      title,
      recommendation,
      points,
      options,
      recommended,
      details,
    },
  };
}

/**
 * Lay a patch over a stored todo and return the draft to validate. A field
 * left out of the patch keeps its stored value.
 */
export function applyPatch(current: Todo, patch: TodoPatch): TodoDraft {
  const optionsReplaced = patch.options !== undefined;
  const draft: TodoDraft = {
    type: patch.type ?? current.type,
    priority: patch.priority ?? current.priority,
    title: patch.title ?? current.title,
    recommendation: patch.recommendation ?? current.recommendation ?? undefined,
    points: patch.points ?? current.points,
    options: optionsReplaced
      ? patch.options
      : current.options.map((option) => ({
          label: option.label,
          ...(option.detail === null ? {} : { detail: option.detail }),
        })),
    details: patch.details ?? current.details ?? undefined,
  };
  // A new option list invalidates the stored position, so the agent must
  // restate which option it recommends.
  const recommended =
    patch.recommended ??
    (optionsReplaced ? undefined : (current.recommended ?? undefined));
  if (recommended !== undefined) draft.recommended = recommended;
  return draft;
}

export function isDone(status: TodoStatus): boolean {
  return status !== "open";
}

/** True while the user has not seen the todo's current revision. */
export function isUnseen(todo: Pick<Todo, "revision" | "seenRevision">): boolean {
  return todo.seenRevision < todo.revision;
}
