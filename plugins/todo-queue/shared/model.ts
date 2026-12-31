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

/** Realtime channel the server publishes on after the user changes a shortcut. */
export const KEYMAP_CHANGED = "keymap-changed";

/** Realtime event: the screen and menu switches changed. */
export const UI_PREFS_CHANGED = "ui-prefs-changed";

/** Realtime channel: the projects that send notifications changed. */
export const PROJECT_NOTIFY_CHANGED = "project-notify-changed";

export const MAX_POINTS = 3;
export const MAX_OPTIONS = 5;
/** Questions one todo may hold; they must belong to the same topic. */
export const MAX_QUESTIONS = 4;
/** History entries kept on a todo; older ones drop off. */
export const MAX_HISTORY = 30;
/** How much of an agent's chat reply the history keeps. */
export const MAX_REPLY_EXCERPT = 3000;
/** The furthest ahead a todo can be deferred. */
export const MAX_DEFER_MS = 366 * 24 * 60 * 60 * 1000;
/** Longest free-text answer the user can send. */
export const MAX_ANSWER_TEXT = 4000;
/** Images the user can paste into the answer to one question. */
export const MAX_ANSWER_IMAGES = 6;
/** Largest image the user can paste, in bytes. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * An image the user pasted into an answer or note. BB keeps the file with the
 * thread's project; the thread gets it next to the message's text.
 */
export const attachedImageSchema = z.object({
  /** Where BB stored the upload, as its upload call returned it. */
  path: z.string().min(1).max(1000),
  name: z.string().max(255),
  mimeType: z.string().max(100).nullable(),
  /** The project BB stored it under, when the upload named one. */
  sourceProjectId: z.string().max(200).nullable(),
});
export type AttachedImage = z.infer<typeof attachedImageSchema>;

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

const questionSchema = z.object({
  /** The question's own wording; null when the todo's title is the question. */
  ask: z.string().nullable(),
  options: z.array(optionSchema),
  /** 1-based index into `options`; null when there is nothing to pick. */
  recommended: z.number().int().positive().nullable(),
});
export type TodoQuestion = z.infer<typeof questionSchema>;

export const HISTORY_KINDS = ["update", "note", "reply", "answer", "reopen"] as const;
export type TodoHistoryKind = (typeof HISTORY_KINDS)[number];

/**
 * One step in the exchange about a todo: the agent changed it (`update`), the
 * user sent something while keeping it open (`note`), or the agent answered in
 * chat to what the user sent (`reply`). A todo that was reopened also keeps
 * the answer it was closed with (`answer`) and why the agent opened it again
 * (`reopen`).
 */
const historyEntrySchema = z.object({
  atMs: z.number().int().nonnegative(),
  by: z.enum(["agent", "user"]),
  kind: z.enum(HISTORY_KINDS),
  text: z.string(),
  /** The revision an update or a reopening produced; null for the others. */
  revision: z.number().int().positive().nullable(),
  /** The thread message that carried a note, to open it there; else null. */
  messageSeq: z.number().int().nonnegative().nullable(),
  /** Images the user sent with a note or answer; absent when none. */
  images: z.array(attachedImageSchema).optional(),
});
export type TodoHistoryEntry = z.infer<typeof historyEntrySchema>;

/** The user's answer to one question. */
const answerSchema = z.object({
  /** 1-based index into the question's options; null for a free-text answer. */
  option: z.number().int().positive().nullable(),
  optionLabel: z.string().nullable(),
  text: z.string().nullable(),
  /** Images pasted into the answer; absent when none. */
  images: z.array(attachedImageSchema).optional(),
});
export type TodoAnswer = z.infer<typeof answerSchema>;

export const todoSchema = z.object({
  id: z.number().int().positive(),
  projectId: z.string(),
  threadId: z.string(),
  threadTitle: z.string().nullable(),
  threadArchived: z.boolean(),
  /** The machine the thread runs on, to open the files a todo cites. */
  hostId: z.string().nullable(),
  type: z.enum(TODO_TYPES),
  priority: z.enum(TODO_PRIORITIES),
  status: z.enum(TODO_STATUSES),
  title: z.string(),
  recommendation: z.string().nullable(),
  points: z.array(z.string()),
  /** At least one. A todo with one question usually asks it in its title. */
  questions: z.array(questionSchema).min(1),
  details: z.string().nullable(),
  revision: z.number().int().positive(),
  /** The last revision the user saw; 0 before the first view. */
  seenRevision: z.number().int().nonnegative(),
  /** True while the agent has replied in chat and the user has not seen it. */
  replyUnseen: z.boolean(),
  /** Times (`atMs`) of the agent's messages the user marked unread again. */
  keptUnread: z.array(z.number().int()),
  /** Hidden from the open list until this time; null when not deferred. */
  deferredUntilMs: z.number().int().nonnegative().nullable(),
  changeNote: z.string().nullable(),
  history: z.array(historyEntrySchema),
  createdAtMs: z.number().int().nonnegative(),
  updatedAtMs: z.number().int().nonnegative(),
  closedAtMs: z.number().int().nonnegative().nullable(),
  /** One answer per question, in order; null until the user answers. */
  answers: z.array(answerSchema).nullable(),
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

const questionInputSchema = z
  .object({
    ask: line.describe("The question in one line."),
    options: z
      .array(optionInputSchema)
      .optional()
      .describe(
        `2 to ${MAX_OPTIONS} mutually exclusive options. Omit when the answer is free text.`,
      ),
    recommended: z
      .number()
      .int()
      .optional()
      .describe(
        "1-based position of the option you recommend. Required when the question has options.",
      ),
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
      "The question in plain words, clear without the details. Put an issue key last.",
    ),
    recommendation: line
      .optional()
      .describe(
        "Your answer and what the user gets from it, in one sentence. Required except for fyi.",
      ),
    points: z
      .array(line)
      .optional()
      .describe(
        `Up to ${MAX_POINTS} lines, in this order: what happens today and why you ask, what changes, the main risk or cost.`,
      ),
    options: z
      .array(optionInputSchema)
      .optional()
      .describe(
        `For a todo with one question (its title): up to ${MAX_OPTIONS} mutually exclusive options that together cover the realistic choices. Required for decide. Omit for approve, review, do and fyi to get the standard pair. Omit for ask when the answer is free text.`,
      ),
    recommended: z
      .number()
      .int()
      .optional()
      .describe(
        "1-based position of the option you recommend. Required when you give two or more options.",
      ),
    questions: z
      .array(questionInputSchema)
      .optional()
      .describe(
        `Use instead of options when one topic needs several answers: up to ${MAX_QUESTIONS} related questions, each with its own options and recommended. The title then names the topic. Do not also pass options or recommended.`,
      ),
    details: z
      .string()
      .max(20_000)
      .optional()
      .describe(
        "Optional Markdown shown folded under the todo, for checking: one real example first, then tables, links or a diagram. Leave it out if the top part says it all.",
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
  questions: TodoQuestion[];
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

type OptionInput = z.infer<typeof optionInputSchema>;

/** Clean an option list and report what breaks the format. */
function normalizeOptions(
  problems: string[],
  field: string,
  given: readonly OptionInput[],
  limits: TodoLimits,
): TodoOption[] {
  const options = given.map((option) => {
    const detail = singleLine(option.detail ?? "");
    return {
      label: singleLine(option.label),
      detail: detail === "" ? null : detail,
    };
  });
  if (options.length > MAX_OPTIONS) {
    problems.push(
      `${field} has ${options.length} entries; the limit is ${MAX_OPTIONS}.`,
    );
  }
  options.forEach((option, index) => {
    const entry = `${field}[${index + 1}]`;
    if (option.label === "") problems.push(`${entry}.label is empty.`);
    checkLength(problems, `${entry}.label`, option.label, limits.optionLabel);
    if (option.detail !== null) {
      checkLength(
        problems,
        `${entry}.detail`,
        option.detail,
        limits.optionDetail,
      );
    }
    if (CATCH_ALL_OPTION.test(option.label)) {
      problems.push(
        `${entry} "${option.label}" is a catch-all. Remove it: the user can always type a free-text answer.`,
      );
    }
  });
  const labels = options.map((option) => option.label.toLowerCase());
  if (new Set(labels).size < labels.length) {
    problems.push(
      `${field} repeat a label; options must be mutually exclusive.`,
    );
  }
  return options;
}

/** Which option is recommended, or a problem when it is missing or off the list. */
function resolveRecommended(
  problems: string[],
  field: string,
  options: readonly TodoOption[],
  given: number | undefined,
  /** True when the plugin may pick option 1 itself. */
  defaultsToFirst: boolean,
): number | null {
  if (options.length === 0) {
    if (given !== undefined) {
      problems.push(`${field} is set but there are no options.`);
    }
    return null;
  }
  if (given === undefined) {
    if (defaultsToFirst) return 1;
    problems.push(
      `${field} is required: give the 1-based position of the option you recommend.`,
    );
    return null;
  }
  if (given < 1 || given > options.length) {
    problems.push(
      `${field} is ${given}; it must be between 1 and ${options.length}.`,
    );
    return null;
  }
  return given;
}

/** The one question of a todo that asks it in its title. */
function normalizeTitleQuestion(
  problems: string[],
  draft: TodoDraft,
  limits: TodoLimits,
): TodoQuestion {
  const given = draft.options ?? [];
  const usesDefaults = given.length === 0;
  const options = usesDefaults
    ? TYPE_INFO[draft.type].defaultOptions.map((label) => ({
        label,
        detail: null,
      }))
    : normalizeOptions(problems, "options", given, limits);
  if (draft.type === "decide" && options.length < 2) {
    problems.push("a decide todo needs at least 2 options.");
  }
  const recommended = resolveRecommended(
    problems,
    "recommended",
    options,
    draft.recommended,
    usesDefaults || options.length === 1,
  );
  return { ask: null, options, recommended };
}

/** Several related questions under one topic. */
function normalizeQuestionList(
  problems: string[],
  draft: TodoDraft,
  given: readonly z.infer<typeof questionInputSchema>[],
  limits: TodoLimits,
): TodoQuestion[] {
  if (draft.options !== undefined || draft.recommended !== undefined) {
    problems.push(
      "give either questions or options, not both: with questions, each question carries its own options and recommended.",
    );
  }
  if (given.length === 0) {
    problems.push(
      "questions is empty: give at least one, or leave it out and use options.",
    );
  }
  if (given.length > MAX_QUESTIONS) {
    problems.push(
      `questions has ${given.length} entries; the limit is ${MAX_QUESTIONS}. Keep a todo to one topic.`,
    );
  }
  const questions = given.map((question, index) => {
    const field = `questions[${index + 1}]`;
    const ask = singleLine(question.ask);
    if (ask === "") problems.push(`${field}.ask is empty.`);
    checkLength(problems, `${field}.ask`, ask, limits.title);
    const options = normalizeOptions(
      problems,
      `${field}.options`,
      question.options ?? [],
      limits,
    );
    if (draft.type === "decide" && options.length < 2) {
      problems.push(`${field} needs at least 2 options in a decide todo.`);
    } else if (options.length === 1) {
      problems.push(
        `${field} has 1 option; give at least 2, or none for a free-text answer.`,
      );
    }
    const recommended = resolveRecommended(
      problems,
      `${field}.recommended`,
      options,
      question.recommended,
      false,
    );
    return { ask, options, recommended };
  });
  const asks = questions.map((question) => question.ask.toLowerCase());
  if (new Set(asks).size < asks.length) {
    problems.push("questions repeat each other; each must ask something else.");
  }
  return questions;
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

  const questions =
    draft.questions === undefined
      ? [normalizeTitleQuestion(problems, draft, limits)]
      : normalizeQuestionList(problems, draft, draft.questions, limits);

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
      questions,
      details,
    },
  };
}

/**
 * Lay a patch over a stored todo and return the draft to validate. A field
 * left out of the patch keeps its stored value.
 */
export function applyPatch(current: Todo, patch: TodoPatch): TodoDraft {
  const draft: TodoDraft = {
    type: patch.type ?? current.type,
    priority: patch.priority ?? current.priority,
    title: patch.title ?? current.title,
    recommendation: patch.recommendation ?? current.recommendation ?? undefined,
    points: patch.points ?? current.points,
    details: patch.details ?? current.details ?? undefined,
  };
  const toInput = (option: TodoOption) => ({
    label: option.label,
    ...(option.detail === null ? {} : { detail: option.detail }),
  });
  if (patch.questions !== undefined) {
    draft.questions = patch.questions;
    // Passed through so the format check can refuse the mix.
    if (patch.options !== undefined) draft.options = patch.options;
    if (patch.recommended !== undefined) draft.recommended = patch.recommended;
    return draft;
  }
  const titleQuestion = asksInTitle(current) ? current.questions[0] : undefined;
  if (patch.options !== undefined || titleQuestion !== undefined) {
    draft.options = patch.options ?? titleQuestion?.options.map(toInput) ?? [];
    // A new option list invalidates the stored position, so the agent must
    // restate which option it recommends.
    const recommended =
      patch.recommended ??
      (patch.options === undefined
        ? (titleQuestion?.recommended ?? undefined)
        : undefined);
    if (recommended !== undefined) draft.recommended = recommended;
    return draft;
  }
  draft.questions = current.questions.map((question) => ({
    ask: question.ask ?? current.title,
    options: question.options.map(toInput),
    ...(question.recommended === null
      ? {}
      : { recommended: question.recommended }),
  }));
  if (patch.recommended !== undefined) draft.recommended = patch.recommended;
  return draft;
}

/** True when the todo has one question and its title asks it. */
export function asksInTitle(todo: Pick<Todo, "questions">): boolean {
  return todo.questions.length === 1 && todo.questions[0]?.ask === null;
}

/** The wording of a question: its own, or the title for a title question. */
export function questionText(
  todo: Pick<Todo, "title" | "questions">,
  index: number,
): string {
  return todo.questions[index]?.ask ?? todo.title;
}

export function isDone(status: TodoStatus): boolean {
  return status !== "open";
}

/** True while the user has not seen the todo's latest revision or reply. */
export function hasNews(
  todo: Pick<Todo, "revision" | "seenRevision" | "replyUnseen">,
): boolean {
  return todo.seenRevision < todo.revision || todo.replyUnseen;
}

/** True while a todo has news, or a message the user keeps unread. */
export function isUnseen(
  todo: Pick<Todo, "revision" | "seenRevision" | "replyUnseen" | "keptUnread">,
): boolean {
  return hasNews(todo) || todo.keptUnread.length > 0;
}

/** True while an open todo is set aside until a later time. */
export function isDeferred(
  todo: Pick<Todo, "status" | "deferredUntilMs">,
  nowMs: number,
): boolean {
  return (
    todo.status === "open" &&
    todo.deferredUntilMs !== null &&
    todo.deferredUntilMs > nowMs
  );
}

/**
 * True when the last word on an open todo is the user's: they sent something
 * and kept it open, and the agent has neither updated it nor replied since.
 */
export function awaitsAgent(todo: Pick<Todo, "status" | "history">): boolean {
  return todo.status === "open" && todo.history.at(-1)?.by === "user";
}

/** The latest thing the user sent while keeping the todo open, if any. */
export function lastUserNote(
  todo: Pick<Todo, "history">,
): TodoHistoryEntry | undefined {
  return [...todo.history].reverse().find((entry) => entry.kind === "note");
}

/**
 * A chat message without the lines that only drive a widget in the chat
 * (`::shell-task{id="3"}`): outside the chat they are noise.
 */
export function stripDirectives(text: string): string {
  return text
    .replace(/^[ \t]*::[\w-]+\{[^}\n]*\}[ \t]*$/gmu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** The name of the directive that marks a chat reply to a todo. */
export const REPLY_DIRECTIVE = "todo-reply";

// A marker counts only on a line of its own, so a sentence that mentions the
// wording is not taken for one. The directive form is what agents are asked
// to write; the bracket form is the older one and is still read.
const REPLY_DIRECTIVE_LINE =
  /^[ \t]*::todo-reply\{[ \t]*ids?[ \t]*=[ \t]*"([^"\n]*)"[ \t]*\}[ \t]*$/gimu;
// Emphasis or code marks around the bracket form are fine.
const REPLY_BRACKET_LINE =
  /^[ \t]*[*_`]*\[[ \t]*repl(?:y|ies)[ \t]+to[ \t]+todos?[ \t]+(#?\d+(?:[ \t]*(?:,|&|and)[ \t]*#?\d+)*)[ \t]*\][*_`]*[ \t]*$/gimu;

const CODE_BLOCK = /```[\s\S]*?(```|$)/gu;

/**
 * The line an agent ends a chat reply with to say which todo the reply is
 * for. Without it the reply can only be matched by its timing, which goes
 * wrong when several answers wait behind one running turn. In the chat the
 * line shows as a link that opens the todo.
 */
export function replyMarker(id: number): string {
  return `::${REPLY_DIRECTIVE}{id="${id}"}`;
}

/** Todo ids in a marker's list ("3, 5", "#3 and #5"): in order, each once. */
export function parseReplyIds(list: string): number[] {
  const ids: number[] = [];
  for (const digits of list.match(/\d+/gu) ?? []) {
    const id = Number(digits);
    if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The todos a chat reply names with a marker line: in order, each once. */
export function replyTargets(text: string): number[] {
  const plain = text.replace(CODE_BLOCK, "");
  const lists = [REPLY_DIRECTIVE_LINE, REPLY_BRACKET_LINE].flatMap((line) =>
    [...plain.matchAll(line)].map((match) => ({
      at: match.index,
      list: match[1] ?? "",
    })),
  );
  lists.sort((a, b) => a.at - b.at);
  return parseReplyIds(lists.map((entry) => entry.list).join(","));
}

/** The text without its marker lines: they are for the plugin, not the reader. */
export function stripReplyMarkers(text: string): string {
  return text
    .replace(REPLY_DIRECTIVE_LINE, "")
    .replace(REPLY_BRACKET_LINE, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

const DELIVERED_TAG = /^\[Todo #(\d+) (?:answered|note|question)\]/u;

/**
 * The todo a message from this plugin to a thread is about, when the message
 * is one the agent is expected to reply to: an answer, a note or a question.
 */
export function deliveredTodoId(message: string): number | null {
  const digits = DELIVERED_TAG.exec(message.trimStart())?.[1];
  if (digits === undefined) return null;
  const id = Number(digits);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A message as one line of plain words, for a folded card: Markdown marks,
 * code blocks, images' addresses and chat directives are left out.
 */
export function previewLine(text: string): string {
  return stripReplyMarkers(stripDirectives(text))
    .replace(CODE_BLOCK, " ")
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/gu, "$1")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/gu, "$1")
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gmu, " ")
    .replace(/^[ \t]*(#{1,6}|>+|[-*+]|\d+[.)])[ \t]+/gmu, "")
    .replace(/\|/gu, " ")
    .replace(/(\*\*|__|~~|`+)(?=\S)([^\n]*?\S)\1/gu, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)([^\n]*?\S)\2(?=$|[\s).,;:!?])/gmu, "$1$3")
    .replace(/\s+/gu, " ")
    .trim();
}

// Blocks the card renders the way chat does; other code is cut from replies.
const SHOWN_BLOCK = /^```(?:ui|mermaid)[ \t]*\n[\s\S]*\n```$/u;
export const MAX_SHOWN_BLOCK = 8000;

/**
 * A chat reply cut down to what the history keeps. Its words are capped; ui
 * and mermaid blocks stay whole, apart from the cap, unless one is huge.
 * Other code blocks become "[block]".
 */
export function excerptReply(text: string): string {
  const plain = stripReplyMarkers(stripDirectives(text))
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  let out = "";
  let room = MAX_REPLY_EXCERPT;
  const addWords = (words: string): boolean => {
    const characters = Array.from(words);
    if (characters.length <= room) {
      out += words;
      room -= characters.length;
      return true;
    }
    out = `${(out + characters.slice(0, room).join("")).trimEnd()}…`;
    return false;
  };
  let cursor = 0;
  for (const match of plain.matchAll(CODE_BLOCK)) {
    if (!addWords(plain.slice(cursor, match.index))) return out;
    cursor = match.index + match[0].length;
    const shown = SHOWN_BLOCK.test(match[0]) && match[0].length <= MAX_SHOWN_BLOCK;
    if (shown) out += match[0];
    else if (!addWords("[block]")) return out;
  }
  addWords(plain.slice(cursor));
  return out;
}
