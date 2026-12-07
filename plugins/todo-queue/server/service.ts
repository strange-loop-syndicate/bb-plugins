// The todo queue's rules, independent of how a caller reaches them. Agent
// tools, the CLI, and the frontend RPC all go through this one service, so a
// rule such as "only the owning thread may edit a todo" holds on every route.
import {
  MAX_ANSWER_TEXT,
  applyPatch,
  charLength,
  normalizeDraft,
  singleLine,
  type Delivery,
  type StatusScope,
  type Todo,
  type TodoAnswer,
  type TodoDraft,
  type TodoPatch,
  type TodoPolicy,
} from "../shared/model";
import {
  formatAnswerMessage,
  formatDismissMessage,
  formatProblems,
  formatTodoLine,
} from "./format";
import type { QueueSummary, TodoStore } from "./store";

export type TodoErrorCode = "invalid" | "not_found" | "conflict" | "forbidden";

/** An expected refusal: the caller did something the rules do not allow. */
export class TodoError extends Error {
  constructor(
    readonly code: TodoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TodoError";
  }
}

export interface ServicePolicy extends TodoPolicy {
  maxOpenPerThread: number;
  pushUrgent: boolean;
}

export type ThreadState = "active" | "archived" | "deleted";

export interface ServiceDeps {
  store: TodoStore;
  policy(): Promise<ServicePolicy>;
  /** The thread's current title, or null when it cannot be read. */
  threadTitle(threadId: string): Promise<string | null>;
  /** Post a message into the thread. Rejects when it cannot be delivered. */
  sendToThread(threadId: string, text: string): Promise<Delivery>;
  /** Alert the user about an urgent todo outside the app's own surfaces. */
  notifyUrgent(todo: Todo): Promise<void>;
  /** Null when the thread's state cannot be read right now. */
  threadState(threadId: string): Promise<ThreadState | null>;
  /** Tell every open client that the queue changed. */
  changed(): void;
  now(): number;
  warn(message: string): void;
}

/** The thread a tool or CLI call comes from. */
export interface CallerThread {
  threadId: string;
  projectId: string;
}

export const DELETED_THREAD_REASON = "The thread was deleted.";

const AGENT_REOPEN_HINT = " Add a new todo if you still need the user.";

export class TodoService {
  constructor(private readonly deps: ServiceDeps) {}

  async add(
    caller: CallerThread,
    draft: TodoDraft,
  ): Promise<{ todo: Todo; open: Todo[]; maxOpen: number }> {
    const { store } = this.deps;
    const policy = await this.deps.policy();
    const openNow = store.list({ threadId: caller.threadId, status: "open" });
    if (openNow.todos.length >= policy.maxOpenPerThread) {
      throw new TodoError(
        "conflict",
        [
          `This thread already has ${openNow.todos.length} open todos; the limit is ${policy.maxOpenPerThread}.`,
          "Update the one this belongs to, or close one that is no longer needed:",
          ...openNow.todos.map((todo) => `  ${formatTodoLine(todo)}`),
        ].join("\n"),
      );
    }
    const normalized = normalizeDraft(draft, policy);
    if (!normalized.ok) {
      throw new TodoError(
        "invalid",
        formatProblems("Todo not added", normalized.problems),
      );
    }
    const todo = store.add({
      projectId: caller.projectId,
      threadId: caller.threadId,
      threadTitle: await this.deps.threadTitle(caller.threadId),
      todo: normalized.todo,
      nowMs: this.deps.now(),
    });
    this.deps.changed();
    if (todo.priority === "urgent" && policy.pushUrgent) this.pushUrgent(todo);
    return {
      todo,
      open: store.list({ threadId: caller.threadId, status: "open" }).todos,
      maxOpen: policy.maxOpenPerThread,
    };
  }

  async update(
    caller: CallerThread,
    id: number,
    patch: TodoPatch,
  ): Promise<Todo> {
    const current = this.ownOpenTodo(caller, id);
    const policy = await this.deps.policy();
    const problems: string[] = [];

    const { note: rawNote, ...fields } = patch;
    const note = singleLine(rawNote);
    if (note === "") problems.push("note is empty: say what changed and why.");
    if (charLength(note) > policy.limits.note) {
      problems.push(
        `note is ${charLength(note)} characters; the limit is ${policy.limits.note}.`,
      );
    }
    // A note with no field change would stack commentary on the todo instead
    // of folding the new information into it.
    if (Object.values(fields).every((value) => value === undefined)) {
      problems.push(
        "no field changed: put the new information into title, recommendation, points, options, priority, or details.",
      );
    }
    const normalized = normalizeDraft(applyPatch(current, patch), policy);
    if (!normalized.ok) problems.push(...normalized.problems);
    if (problems.length > 0 || !normalized.ok) {
      throw new TodoError(
        "invalid",
        formatProblems(`Todo #${id} not updated`, problems),
      );
    }

    const updated = this.deps.store.update({
      id,
      todo: normalized.todo,
      note,
      threadTitle: await this.deps.threadTitle(caller.threadId),
      nowMs: this.deps.now(),
    });
    if (updated === null) throw this.notOpen(id, AGENT_REOPEN_HINT);
    this.deps.changed();
    const becameUrgent =
      updated.priority === "urgent" && current.priority !== "urgent";
    if (becameUrgent && policy.pushUrgent) this.pushUrgent(updated);
    return updated;
  }

  async withdraw(
    caller: CallerThread,
    id: number,
    reason: string,
  ): Promise<Todo> {
    this.ownOpenTodo(caller, id);
    const policy = await this.deps.policy();
    const line = singleLine(reason);
    const problems: string[] = [];
    if (line === "") problems.push("reason is empty: say why it is no longer needed.");
    if (charLength(line) > policy.limits.note) {
      problems.push(
        `reason is ${charLength(line)} characters; the limit is ${policy.limits.note}.`,
      );
    }
    if (problems.length > 0) {
      throw new TodoError(
        "invalid",
        formatProblems(`Todo #${id} not closed`, problems),
      );
    }
    const closed = this.deps.store.close({
      id,
      status: "withdrawn",
      reason: line,
      nowMs: this.deps.now(),
    });
    if (closed === null) throw this.notOpen(id, AGENT_REOPEN_HINT);
    this.deps.changed();
    return closed;
  }

  list(input: { threadId?: string; status: StatusScope }): {
    todos: Todo[];
    truncated: boolean;
  } {
    return this.deps.store.list(input);
  }

  get(id: number): Todo {
    const todo = this.deps.store.get(id);
    if (todo === null) throw new TodoError("not_found", `No todo #${id}.`);
    return todo;
  }

  summary(): QueueSummary {
    return this.deps.store.summary();
  }

  markSeen(ids: number[]): number {
    return this.deps.store.markSeen(ids);
  }

  /** Record the user's answer and send it to the thread that asked. */
  async answer(input: {
    id: number;
    /** The revision the user was looking at when they answered. */
    revision: number;
    /** One entry per question, in order. */
    answers: { option: number | null; text: string | null }[];
  }): Promise<Todo> {
    const current = this.get(input.id);
    if (current.status !== "open") throw this.notOpen(input.id);
    if (current.revision !== input.revision) throw this.updatedMeanwhile(input.id);
    const { questions } = current;
    if (input.answers.length !== questions.length) {
      throw new TodoError(
        "invalid",
        `Todo #${input.id} has ${questions.length} ${questions.length === 1 ? "question" : "questions"}; got ${input.answers.length} ${input.answers.length === 1 ? "answer" : "answers"}.`,
      );
    }
    // A todo with one question keeps the short wording; with several, each
    // refusal names the question it is about.
    const several = questions.length > 1;
    const answers = questions.map((question, index): TodoAnswer => {
      const given = input.answers[index] ?? { option: null, text: null };
      const where = several ? `Question ${index + 1}: ` : "";
      const trimmed = (given.text ?? "").trim();
      const text = trimmed === "" ? null : trimmed;
      if (text !== null && charLength(text) > MAX_ANSWER_TEXT) {
        throw new TodoError(
          "invalid",
          `${where}The answer is ${charLength(text)} characters; the limit is ${MAX_ANSWER_TEXT}.`,
        );
      }
      const { option } = given;
      if (option !== null && (option < 1 || option > question.options.length)) {
        throw new TodoError(
          "invalid",
          several
            ? `Question ${index + 1} of todo #${input.id} has no option ${option}.`
            : `Todo #${input.id} has no option ${option}.`,
        );
      }
      if (option === null && text === null) {
        throw new TodoError(
          "invalid",
          where +
            (question.options.length === 0
              ? "Type an answer."
              : "Pick an option or type an answer."),
        );
      }
      return {
        option,
        optionLabel:
          option === null
            ? null
            : (question.options[option - 1]?.label ?? null),
        text,
      };
    });
    const answered = this.deps.store.answer({
      id: input.id,
      revision: input.revision,
      answers,
      nowMs: this.deps.now(),
    });
    if (answered === null) {
      // Lost a race: either someone closed it or the agent just updated it.
      const latest = this.deps.store.get(input.id);
      throw latest?.status === "open"
        ? this.updatedMeanwhile(input.id)
        : this.notOpen(input.id);
    }
    return this.deliver(answered, formatAnswerMessage(answered));
  }

  /** Close a todo without answering it, and tell the thread to stop waiting. */
  async dismiss(input: { id: number; note: string | null }): Promise<Todo> {
    const current = this.get(input.id);
    if (current.status !== "open") throw this.notOpen(input.id);
    const trimmed = (input.note ?? "").trim();
    const dismissed = this.deps.store.close({
      id: input.id,
      status: "dismissed",
      reason: trimmed === "" ? null : trimmed,
      nowMs: this.deps.now(),
    });
    if (dismissed === null) throw this.notOpen(input.id);
    return this.deliver(dismissed, formatDismissMessage(dismissed));
  }

  /** Send a recorded answer or dismissal again after delivery failed. */
  async redeliver(id: number): Promise<Todo> {
    const todo = this.get(id);
    if (todo.status !== "answered" && todo.status !== "dismissed") {
      throw new TodoError(
        "conflict",
        `Todo #${id} has nothing to deliver: it is ${todo.status}.`,
      );
    }
    if (todo.delivery !== "failed") {
      throw new TodoError(
        "conflict",
        `Todo #${id} was already delivered to its thread.`,
      );
    }
    return this.deliver(
      todo,
      todo.status === "answered"
        ? formatAnswerMessage(todo)
        : formatDismissMessage(todo),
    );
  }

  threadArchived(threadId: string, archived: boolean): void {
    if (this.deps.store.setThreadArchived(threadId, archived)) {
      this.deps.changed();
    }
  }

  threadDeleted(threadId: string): void {
    const closed = this.deps.store.withdrawAllForThread(
      threadId,
      DELETED_THREAD_REASON,
      this.deps.now(),
    );
    if (closed > 0) this.deps.changed();
  }

  /**
   * Catch up on thread archives and deletions that happened while the plugin
   * was not loaded, since those events are not replayed.
   */
  async reconcile(): Promise<void> {
    for (const threadId of this.deps.store.threadsWithOpenTodos()) {
      const state = await this.deps.threadState(threadId);
      if (state === null) continue;
      if (state === "deleted") this.threadDeleted(threadId);
      else this.threadArchived(threadId, state === "archived");
    }
  }

  private async deliver(todo: Todo, message: string): Promise<Todo> {
    let delivered: Todo;
    try {
      const delivery = await this.deps.sendToThread(todo.threadId, message);
      delivered = this.deps.store.setDelivery(todo.id, delivery, null);
    } catch (cause) {
      // The answer is already recorded, so a failed send must not lose it:
      // keep it and let the user send it again.
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.deps.warn(`Todo #${todo.id}: delivery to its thread failed: ${reason}`);
      delivered = this.deps.store.setDelivery(todo.id, "failed", reason);
    }
    this.deps.changed();
    return delivered;
  }

  private pushUrgent(todo: Todo): void {
    this.deps.notifyUrgent(todo).catch((cause: unknown) => {
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.deps.warn(`Todo #${todo.id}: urgent notification failed: ${reason}`);
    });
  }

  private ownOpenTodo(caller: CallerThread, id: number): Todo {
    const todo = this.get(id);
    if (todo.threadId !== caller.threadId) {
      throw new TodoError(
        "forbidden",
        `Todo #${id} belongs to another thread. A thread can change only its own todos.`,
      );
    }
    if (todo.status !== "open") throw this.notOpen(id, AGENT_REOPEN_HINT);
    return todo;
  }

  // An option's position can mean something else after an update, so an
  // answer to an older revision is refused instead of guessed at.
  private updatedMeanwhile(id: number): TodoError {
    return new TodoError(
      "conflict",
      `Todo #${id} was updated while you were answering. Check the new version, then answer again.`,
    );
  }

  private notOpen(id: number, hint = ""): TodoError {
    const todo = this.deps.store.get(id);
    return new TodoError(
      "conflict",
      `Todo #${id} is ${todo?.status ?? "gone"}, not open, so it cannot change.${hint}`,
    );
  }
}
