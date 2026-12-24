// Plain-text renderings of a todo: what agents read back from the tools and
// the CLI, and the message a thread receives when the user answers.
import {
  asksInTitle,
  awaitsAgent,
  isDeferred,
  replyMarker,
  singleLine,
  type AttachedImage,
  type Todo,
  type TodoAnswer,
  type TodoQuestion,
} from "../shared/model";

function quote(text: string): string {
  return `"${text}"`;
}

/** Every image in a set of answers, in question order. */
export function imagesOf(
  answers: readonly (TodoAnswer | null | undefined)[],
): AttachedImage[] {
  return answers.flatMap((answer) => answer?.images ?? []);
}

function countImages(count: number): string {
  return count === 1 ? "1 image" : `${count} images`;
}

/** `image 1` or `images 2-3`: where a question's images sit in the message. */
function imageRange(first: number, count: number): string {
  return count === 1 ? `image ${first}` : `images ${first}-${first + count - 1}`;
}

/** `#12 [decide · high] "Pick the queue backend" (rev 2)` */
export function formatTodoLine(todo: Todo, nowMs?: number): string {
  const revision = todo.revision > 1 ? ` (rev ${todo.revision})` : "";
  const status = todo.status === "open" ? "" : ` — ${todo.status}`;
  const deferred =
    nowMs !== undefined && isDeferred(todo, nowMs) && todo.deferredUntilMs !== null
      ? ` — deferred by the user until ${new Date(todo.deferredUntilMs).toISOString()}`
      : "";
  return `#${todo.id} [${todo.type} · ${todo.priority}] ${quote(todo.title)}${revision}${status}${deferred}`;
}

function formatOptions(question: TodoQuestion, indent: string): string[] {
  return question.options.map((option, index) => {
    const position = index + 1;
    const mark = position === question.recommended ? " (recommended)" : "";
    const detail = option.detail === null ? "" : ` — ${option.detail}`;
    return `${indent}${position}. ${option.label}${mark}${detail}`;
  });
}

function formatAnswer(answer: TodoAnswer, indent: string): string[] {
  const lines: string[] = [];
  if (answer.option !== null) {
    lines.push(
      `${indent}Answer: option ${answer.option}, ${quote(answer.optionLabel ?? "")}`,
    );
  }
  if (answer.text !== null) {
    lines.push(
      `${indent}${answer.option === null ? "Answer" : "Note"}: ${answer.text}`,
    );
  }
  const images = answer.images?.length ?? 0;
  if (images > 0) {
    lines.push(`${indent}Images: ${countImages(images)} sent with the answer`);
  }
  return lines;
}

/** Each question with its options and, once answered, the user's answer. */
function formatQuestions(todo: Todo): string[] {
  const titled = asksInTitle(todo);
  const indent = titled ? "  " : "    ";
  const lines: string[] = [];
  todo.questions.forEach((question, index) => {
    if (!titled) lines.push(`  Q${index + 1}. ${question.ask ?? todo.title}`);
    lines.push(...formatOptions(question, indent));
    const answer =
      todo.status === "answered" ? todo.answers?.[index] : undefined;
    if (answer !== undefined) lines.push(...formatAnswer(answer, indent));
  });
  return lines;
}

function formatClosure(todo: Todo): string[] {
  const lines: string[] = [];
  if (todo.status === "dismissed") {
    lines.push(
      `  Dismissed by the user without an answer${todo.closeReason === null ? "." : `: ${todo.closeReason}`}`,
    );
  } else if (todo.status === "withdrawn") {
    lines.push(`  Withdrawn: ${todo.closeReason ?? "no reason given"}`);
  }
  return lines;
}

/**
 * A note from the history without the questions `recordAnswers` quotes above
 * each answer: the list shows the questions already. "> Q2. …" leaves "Q2: ".
 */
function withoutQuestions(text: string): string {
  let prefix = "";
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    const quoted = /^>\s?(.*)$/u.exec(line);
    if (quoted === null) {
      lines.push(`${prefix}${line}`);
      prefix = "";
      continue;
    }
    const number = /^(Q\d+)\. /u.exec(quoted[1] ?? "")?.[1];
    if (number !== undefined) prefix = `${number}: `;
  }
  return lines.join("\n");
}

/** A todo with its recommendation, questions, and outcome, for list output. */
export function formatTodoBlock(todo: Todo, nowMs?: number): string {
  const lines = [formatTodoLine(todo, nowMs)];
  if (todo.recommendation !== null) {
    lines.push(`  Recommendation: ${todo.recommendation}`);
  }
  for (const point of todo.points) lines.push(`  - ${point}`);
  lines.push(...formatQuestions(todo));
  // What the user sent while keeping the todo open is still waiting on the
  // agent until the agent updates the todo.
  const last = todo.history.at(-1);
  if (awaitsAgent(todo) && last !== undefined) {
    lines.push(
      `  The user sent this and kept the todo open: ${singleLine(withoutQuestions(last.text))}`,
    );
  }
  lines.push(...formatClosure(todo));
  return lines.join("\n");
}

export function formatTodoList(todos: Todo[], empty: string, nowMs?: number): string {
  if (todos.length === 0) return empty;
  return todos.map((todo) => formatTodoBlock(todo, nowMs)).join("\n");
}

/** One answer as the user's history shows it: `Approve — after 6pm`. */
function summarizeAnswer(answer: TodoAnswer): string {
  const parts = [answer.optionLabel, answer.text].filter(
    (part): part is string => part !== null,
  );
  // The history shows the images themselves; an answer of images alone
  // still needs words in a list of several.
  const images = answer.images?.length ?? 0;
  if (parts.length === 0 && images > 0) return countImages(images);
  return parts.join(" — ");
}

/**
 * What the user sent while keeping a todo open, as its history keeps it.
 * `answers` has one entry per question; null marks a question left alone.
 */
export function summarizeNote(
  todo: Todo,
  answers: readonly (TodoAnswer | null)[],
): string {
  if (asksInTitle(todo)) {
    const only = answers[0] ?? null;
    return only === null ? "" : summarizeAnswer(only);
  }
  return answers
    .flatMap((answer, index) =>
      answer === null ? [] : [`Q${index + 1}: ${summarizeAnswer(answer)}`],
    )
    .join("\n");
}

/**
 * What the user sent, as the history keeps it: each answer under the question
 * it answered, quoted as asked then. A later update may change the question.
 */
export function recordAnswers(
  todo: Todo,
  answers: readonly (TodoAnswer | null)[],
): string {
  const asked = (question: string, answer: TodoAnswer) =>
    [...question.split("\n").map((line) => `> ${line}`), summarizeAnswer(answer)].join("\n");
  if (asksInTitle(todo)) {
    const only = answers[0] ?? null;
    return only === null ? "" : asked(todo.title, only);
  }
  return todo.questions
    .flatMap((question, index) => {
      const answer = answers[index] ?? null;
      return answer === null
        ? []
        : [asked(`Q${index + 1}. ${question.ask ?? todo.title}`, answer)];
    })
    .join("\n");
}

/**
 * Asks the agent to name the todo in its chat reply. It rides on the message
 * itself, so it also reaches a session that started before the plugin's
 * instructions said so.
 */
export function replyMarkerAsk(todo: Pick<Todo, "id">): string {
  return `End your reply in chat with the line ${replyMarker(todo.id)}, alone on its line after a blank line, so that it is saved to this todo.`;
}

/**
 * Fences what the user wrote off from the plugin's own lines, so the user's
 * words stand apart in the chat. The blank lines keep Markdown from turning
 * the line before the rule into a heading.
 */
export const USER_TEXT_RULE = "---";

export function fenceUserText(lines: readonly string[]): string[] {
  return ["", USER_TEXT_RULE, "", ...lines, "", USER_TEXT_RULE, ""];
}

export const NOTE_FOLLOW_UP =
  "The todo stays open: the user wants to follow this in the todo. Put the outcome into it with user_todo_update (they are notified), or close it with user_todo_close when nothing more is needed from them.";

/** The message a thread gets when the user sends something and keeps the todo open. */
export function formatNoteMessage(
  todo: Todo,
  answers: readonly (TodoAnswer | null)[],
): string {
  const body: string[] = [];
  const titled = asksInTitle(todo);
  const indent = titled ? "" : "  ";
  const counter = { next: 1 };
  todo.questions.forEach((question, index) => {
    const answer = answers[index] ?? null;
    if (answer === null) return;
    if (!titled) body.push(`Q${index + 1}. ${question.ask ?? todo.title}`);
    body.push(...formatChoice(question, answer, indent, counter));
  });
  return [
    `[Todo #${todo.id} note] ${todo.type}: ${quote(todo.title)}`,
    ...fenceUserText(body),
    NOTE_FOLLOW_UP,
    replyMarkerAsk(todo),
  ].join("\n");
}

/** The same message rebuilt from the history, to send a failed one again. */
export function formatNoteMessageFromHistory(
  todo: Todo,
  text: string,
  imageCount = 0,
): string {
  return [
    `[Todo #${todo.id} note] ${todo.type}: ${quote(todo.title)}`,
    ...fenceUserText([text]),
    ...(imageCount > 0
      ? [`The user attached ${countImages(imageCount)} to this message.`]
      : []),
    NOTE_FOLLOW_UP,
    replyMarkerAsk(todo),
  ].join("\n");
}

function formatChoice(
  question: TodoQuestion,
  answer: TodoAnswer,
  indent: string,
  /** The number the question's first image has among the message's images. */
  counter: { next: number },
): string[] {
  const lines: string[] = [];
  if (answer.option !== null) {
    const { recommended } = question;
    const verdict =
      recommended === null
        ? ""
        : answer.option === recommended
          ? " (your recommendation)"
          : ` (not your recommendation; you recommended option ${recommended}, ${quote(question.options[recommended - 1]?.label ?? "")})`;
    lines.push(
      `${indent}Choice: option ${answer.option}, ${quote(answer.optionLabel ?? "")}${verdict}`,
    );
  }
  if (answer.text !== null) {
    lines.push(
      `${indent}${answer.option === null ? "Answer" : "Note"}: ${answer.text}`,
    );
  }
  const images = answer.images?.length ?? 0;
  if (images > 0) {
    lines.push(
      `${indent}Images: ${imageRange(counter.next, images)} attached to this message`,
    );
    counter.next += images;
  }
  return lines;
}

/** The message a thread gets when the user answers one of its todos. */
export function formatAnswerMessage(todo: Todo): string {
  const body: string[] = [];
  const titled = asksInTitle(todo);
  const indent = titled ? "" : "  ";
  const counter = { next: 1 };
  todo.questions.forEach((question, index) => {
    if (!titled) body.push(`Q${index + 1}. ${question.ask ?? todo.title}`);
    const answer = todo.answers?.[index];
    if (answer === undefined) {
      body.push(`${indent}No answer.`);
      return;
    }
    body.push(...formatChoice(question, answer, indent, counter));
  });
  return [
    `[Todo #${todo.id} answered] ${todo.type}: ${quote(todo.title)}`,
    ...fenceUserText(body),
    replyMarkerAsk(todo),
  ].join("\n");
}

const CLOSED_AS: Record<Exclude<Todo["status"], "open">, string> = {
  answered: "answered",
  dismissed: "dismissed by the user",
  withdrawn: "withdrawn",
};

/**
 * The message a thread gets when the user asks about one of its todos,
 * usually quoting a part of it. The todo itself does not change.
 */
export function formatQuestionMessage(todo: Todo, text: string): string {
  const { status } = todo;
  const open = status === "open";
  return [
    `[Todo #${todo.id} question] ${todo.type}: ${quote(todo.title)}`,
    status === "open"
      ? "The user asks about this todo, which is still open and waits for their answer:"
      : `The user asks about this todo, which is ${CLOSED_AS[status]} and stays closed:`,
    ...fenceUserText([text]),
    open
      ? "Answer in chat. If your answer changes what you ask, update the todo with user_todo_update."
      : "Answer in chat. Reopen the todo only if you need the user again on it.",
    replyMarkerAsk(todo),
  ].join("\n");
}

/** The message a thread gets when the user dismisses one of its todos. */
export function formatDismissMessage(todo: Todo): string {
  const lines = [
    `[Todo #${todo.id} dismissed] ${todo.type}: ${quote(todo.title)}`,
    "The user closed this todo without answering it. Do not wait for an answer.",
  ];
  if (todo.closeReason !== null) {
    lines.push(...fenceUserText([`Note: ${todo.closeReason}`]));
  }
  return lines.join("\n").trimEnd();
}

export function formatProblems(action: string, problems: string[]): string {
  return [
    `${action} — fix ${problems.length === 1 ? "this" : `these ${problems.length} problems`} and call again:`,
    ...problems.map((problem) => `- ${problem}`),
  ].join("\n");
}
