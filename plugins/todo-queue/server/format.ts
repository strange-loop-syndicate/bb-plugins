// Plain-text renderings of a todo: what agents read back from the tools and
// the CLI, and the message a thread receives when the user answers.
import {
  asksInTitle,
  type Todo,
  type TodoAnswer,
  type TodoQuestion,
} from "../shared/model";

function quote(text: string): string {
  return `"${text}"`;
}

/** `#12 [decide · high] "Pick the queue backend" (rev 2)` */
export function formatTodoLine(todo: Todo): string {
  const revision = todo.revision > 1 ? ` (rev ${todo.revision})` : "";
  const status = todo.status === "open" ? "" : ` — ${todo.status}`;
  return `#${todo.id} [${todo.type} · ${todo.priority}] ${quote(todo.title)}${revision}${status}`;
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

/** A todo with its recommendation, questions, and outcome, for list output. */
export function formatTodoBlock(todo: Todo): string {
  const lines = [formatTodoLine(todo)];
  if (todo.recommendation !== null) {
    lines.push(`  Recommendation: ${todo.recommendation}`);
  }
  for (const point of todo.points) lines.push(`  - ${point}`);
  lines.push(...formatQuestions(todo));
  lines.push(...formatClosure(todo));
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
  const titled = asksInTitle(todo);
  const indent = titled ? "" : "  ";
  todo.questions.forEach((question, index) => {
    if (!titled) lines.push(`Q${index + 1}. ${question.ask ?? todo.title}`);
    const answer = todo.answers?.[index];
    if (answer === undefined) {
      lines.push(`${indent}No answer.`);
      return;
    }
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
  });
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
