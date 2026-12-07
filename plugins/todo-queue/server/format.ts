// Plain-text renderings of a todo: what agents read back from the tools and
// the CLI, and the message a thread receives when the user answers.
import { type Todo } from "../shared/model";

function quote(text: string): string {
  return `"${text}"`;
}

/** `#12 [decide · high] "Pick the queue backend" (rev 2)` */
export function formatTodoLine(todo: Todo): string {
  const revision = todo.revision > 1 ? ` (rev ${todo.revision})` : "";
  const status = todo.status === "open" ? "" : ` — ${todo.status}`;
  return `#${todo.id} [${todo.type} · ${todo.priority}] ${quote(todo.title)}${revision}${status}`;
}

function formatOutcome(todo: Todo): string[] {
  const lines: string[] = [];
  if (todo.status === "answered" && todo.answer !== null) {
    const { option, optionLabel, text } = todo.answer;
    if (option !== null) {
      lines.push(`  Answer: option ${option}, ${quote(optionLabel ?? "")}`);
    }
    if (text !== null) {
      lines.push(`  ${option === null ? "Answer" : "Note"}: ${text}`);
    }
  } else if (todo.status === "dismissed") {
    lines.push(
      `  Dismissed by the user without an answer${todo.closeReason === null ? "." : `: ${todo.closeReason}`}`,
    );
  } else if (todo.status === "withdrawn") {
    lines.push(`  Withdrawn: ${todo.closeReason ?? "no reason given"}`);
  }
  return lines;
}

/** A todo with its recommendation, options, and outcome, for list output. */
export function formatTodoBlock(todo: Todo): string {
  const lines = [formatTodoLine(todo)];
  if (todo.recommendation !== null) {
    lines.push(`  Recommendation: ${todo.recommendation}`);
  }
  for (const point of todo.points) lines.push(`  - ${point}`);
  todo.options.forEach((option, index) => {
    const position = index + 1;
    const mark = position === todo.recommended ? " (recommended)" : "";
    const detail = option.detail === null ? "" : ` — ${option.detail}`;
    lines.push(`  ${position}. ${option.label}${mark}${detail}`);
  });
  lines.push(...formatOutcome(todo));
  return lines.join("\n");
}

export function formatTodoList(todos: Todo[], empty: string): string {
  if (todos.length === 0) return empty;
  return todos.map(formatTodoBlock).join("\n");
}

/** The message a thread gets when the user answers one of its todos. */
export function formatAnswerMessage(todo: Todo): string {
  const lines = [
    `[Todo #${todo.id} answered] ${todo.type}: ${quote(todo.title)}`,
  ];
  const answer = todo.answer;
  if (answer !== null && answer.option !== null) {
    const verdict =
      todo.recommended === null
        ? ""
        : answer.option === todo.recommended
          ? " (your recommendation)"
          : ` (not your recommendation; you recommended option ${todo.recommended}, ${quote(todo.options[todo.recommended - 1]?.label ?? "")})`;
    lines.push(
      `Choice: option ${answer.option}, ${quote(answer.optionLabel ?? "")}${verdict}`,
    );
  }
  if (answer !== null && answer.text !== null) {
    lines.push(`${answer.option === null ? "Answer" : "Note"}: ${answer.text}`);
  }
  return lines.join("\n");
}

/** The message a thread gets when the user dismisses one of its todos. */
export function formatDismissMessage(todo: Todo): string {
  const lines = [
    `[Todo #${todo.id} dismissed] ${todo.type}: ${quote(todo.title)}`,
    "The user closed this todo without answering it. Do not wait for an answer.",
  ];
  if (todo.closeReason !== null) lines.push(`Note: ${todo.closeReason}`);
  return lines.join("\n");
}

export function formatProblems(action: string, problems: string[]): string {
  return [
    `${action} — fix ${problems.length === 1 ? "this" : `these ${problems.length} problems`} and call again:`,
    ...problems.map((problem) => `- ${problem}`),
  ].join("\n");
}
