// The todo queue's rules, independent of how a caller reaches them. Agent
// tools, the CLI, and the frontend RPC all go through this one service, so a
// rule such as "only the owning thread may edit a todo" holds on every route.
import {
  MAX_ANSWER_IMAGES,
  MAX_ANSWER_TEXT,
  MAX_DEFER_MS,
  applyPatch,
  charLength,
  deliveredTodoId,
  excerptReply,
  previewLine,
  replyTargets,
  lastUserNote,
  normalizeDraft,
  singleLine,
  type AttachedImage,
  type Delivery,
  type StatusScope,
  type Todo,
  type TodoAnswer,
  type TodoDraft,
  type TodoPatch,
  type TodoPolicy,
  type TodoQuestion,
} from "../shared/model";
import {
  formatAnswerMessage,
  formatDismissMessage,
  formatNoteMessage,
  formatNoteMessageFromHistory,
  formatProblems,
  formatQuestionMessage,
  formatTodoLine,
  imagesOf,
  recordAnswers,
  summarizeNote,
} from "./format";
import type { MessageMark, QueueSummary, TodoStore } from "./store";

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
  notify: NotifyPolicy;
  /** Lets an agent open a todo again after the user answered it. */
  allowReopen: boolean;
}

/** Which events send the user a push notification. */
export interface NotifyPolicy {
  /** An urgent todo is added, or a todo is raised to urgent. */
  urgent: boolean;
  /** A high or normal todo is added. */
  created: boolean;
  /** An agent updates an open todo. */
  updated: boolean;
  /** An agent reopens a todo, or a deferred todo is due again. */
  reopened: boolean;
  /** The agent's chat reply to an answer or note reaches a todo's history. */
  replied: boolean;
  /** Projects whose todos never send a notification, whatever the event. */
  mutedProjects: readonly string[];
}

/** What happened to a todo, in the first word of its notification. */
type NotifyAction = "Urgent" | "New" | "Updated" | "Reopened" | "Back" | "Reply";

/** What one question got from the user, before it is checked. */
export interface AnswerInput {
  option: number | null;
  text: string | null;
  /** Images the user pasted, already uploaded to BB. */
  images?: AttachedImage[];
}

// A type alias, not an interface, so it passes as a JSON object to an RPC.
export type Notification = {
  title: string;
  body: string;
  threadId: string;
};

export type ThreadState = "active" | "archived" | "deleted";

export interface ServiceDeps {
  store: TodoStore;
  policy(): Promise<ServicePolicy>;
  /** The thread's current title, or null when it cannot be read. */
  threadTitle(threadId: string): Promise<string | null>;
  /** The machine the thread runs on, or null when it cannot be read. */
  threadHost(threadId: string): Promise<string | null>;
  /** The project's name, or null when it cannot be read. */
  projectName(projectId: string): Promise<string | null>;
  /**
   * Post a message into the thread. Rejects when it cannot be delivered.
   * `messageSeq` is the message's place in the thread once it is there.
   */
  sendToThread(
    threadId: string,
    text: string,
    images: readonly AttachedImage[],
  ): Promise<{ delivery: Delivery; messageSeq: number | null }>;
  /** Alert the user outside the app's own surfaces. */
  notify(notification: Notification): Promise<void>;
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

const NEW_TODO_HINT = " Add a new todo if you still need the user.";
const REOPEN_HINT =
  " If you need the user on the same topic again, open it again with user_todo_reopen; for another topic add a new todo.";

/** True when a thread with `open` open todos may not get another; 0 means no cap. */
function atCap(open: number, policy: ServicePolicy): boolean {
  return policy.maxOpenPerThread > 0 && open >= policy.maxOpenPerThread;
}

export class TodoService {
  constructor(private readonly deps: ServiceDeps) {}

  async add(
    caller: CallerThread,
    draft: TodoDraft,
  ): Promise<{ todo: Todo; open: Todo[]; maxOpen: number }> {
    const { store } = this.deps;
    const policy = await this.deps.policy();
    const openNow = store.list({ threadId: caller.threadId, status: "open" });
    if (atCap(openNow.todos.length, policy)) {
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
      hostId: await this.deps.threadHost(caller.threadId),
      todo: normalized.todo,
      nowMs: this.deps.now(),
    });
    this.deps.changed();
    if (todo.priority === "urgent") {
      if (policy.notify.urgent) this.pushUrgent(todo, policy.notify);
    } else if (policy.notify.created) {
      this.push(todo, "New", todo.recommendation ?? "", policy.notify);
    }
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
    const policy = await this.deps.policy();
    const current = this.ownOpenTodo(caller, id, policy);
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
      hostId: await this.deps.threadHost(caller.threadId),
      nowMs: this.deps.now(),
    });
    if (updated === null) throw this.notOpen(id, this.closedHint(id, policy));
    this.deps.changed();
    const becameUrgent =
      updated.priority === "urgent" && current.priority !== "urgent";
    if (becameUrgent && policy.notify.urgent) {
      this.pushUrgent(updated, policy.notify);
    } else if (policy.notify.updated) {
      this.push(updated, "Updated", note, policy.notify);
    }
    return updated;
  }

  async withdraw(
    caller: CallerThread,
    id: number,
    reason: string,
  ): Promise<Todo> {
    const policy = await this.deps.policy();
    this.ownOpenTodo(caller, id, policy);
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
    if (closed === null) throw this.notOpen(id, this.closedHint(id, policy));
    this.deps.changed();
    return closed;
  }

  /**
   * Open one of the thread's finished todos again, because the agent needs
   * the user on the same topic once more. Only a todo the user answered or
   * the agent withdrew: a dismissal is the user saying no.
   */
  async reopen(
    caller: CallerThread,
    id: number,
    patch: TodoPatch,
  ): Promise<{ todo: Todo; earlierAnswer: string | null }> {
    const policy = await this.deps.policy();
    if (!policy.allowReopen) {
      throw new TodoError(
        "forbidden",
        `Todo #${id} not reopened: reopening is turned off in the Todo Queue settings.${NEW_TODO_HINT}`,
      );
    }
    const current = this.ownTodo(caller, id);
    if (current.status === "open") {
      throw new TodoError(
        "conflict",
        `Todo #${id} is already open. Change it with user_todo_update.`,
      );
    }
    if (current.status === "dismissed") {
      throw new TodoError(
        "conflict",
        `Todo #${id} was dismissed by the user, so it stays closed. Add a new todo only if something new came up that they must see.`,
      );
    }
    const { store } = this.deps;
    const openNow = store.list({ threadId: caller.threadId, status: "open" });
    if (atCap(openNow.todos.length, policy)) {
      throw new TodoError(
        "conflict",
        [
          `Todo #${id} not reopened: this thread already has ${openNow.todos.length} open todos; the limit is ${policy.maxOpenPerThread}.`,
          "Update the one this belongs to, or close one that is no longer needed:",
          ...openNow.todos.map((todo) => `  ${formatTodoLine(todo)}`),
        ].join("\n"),
      );
    }

    const problems: string[] = [];
    const note = singleLine(patch.note);
    if (note === "") {
      problems.push("note is empty: say why you need the user on this again.");
    }
    if (charLength(note) > policy.limits.note) {
      problems.push(
        `note is ${charLength(note)} characters; the limit is ${policy.limits.note}.`,
      );
    }
    const normalized = normalizeDraft(applyPatch(current, patch), policy);
    if (!normalized.ok) problems.push(...normalized.problems);
    if (problems.length > 0 || !normalized.ok) {
      throw new TodoError(
        "invalid",
        formatProblems(`Todo #${id} not reopened`, problems),
      );
    }

    const answered = current.status === "answered" ? current.answers : null;
    const earlierAnswer =
      answered !== null ? summarizeNote(current, answered) : null;
    const earlierImages = answered !== null ? imagesOf(answered) : [];
    const reopened = store.reopen({
      id,
      todo: normalized.todo,
      note,
      earlierAnswer:
        answered === null || (earlierAnswer === "" && earlierImages.length === 0)
          ? null
          : recordAnswers(current, answered),
      earlierImages,
      threadTitle: await this.deps.threadTitle(caller.threadId),
      hostId: await this.deps.threadHost(caller.threadId),
      nowMs: this.deps.now(),
    });
    if (reopened === null) {
      throw new TodoError(
        "conflict",
        `Todo #${id} changed while you were reopening it. Read it with user_todo_list, then try again.`,
      );
    }
    this.deps.changed();
    if (reopened.priority === "urgent" && policy.notify.urgent) {
      this.pushUrgent(reopened, policy.notify);
    } else if (policy.notify.reopened) {
      // The user had closed it: they would not look for it on their own.
      this.push(reopened, "Reopened", note, policy.notify);
    }
    return { todo: reopened, earlierAnswer };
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
    return this.deps.store.summary(this.deps.now());
  }

  markSeen(ids: number[]): number {
    return this.deps.store.markSeen(ids);
  }

  markMessage(input: MessageMark): number {
    return this.deps.store.markMessage(input);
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
    const answers = questions.map((question, index): TodoAnswer => {
      const answer = this.checkAnswer(current, index, input.answers[index]);
      if (answer !== null) return answer;
      throw new TodoError(
        "invalid",
        this.questionPrefix(current, index) +
          (question.options.length === 0
            ? "Type an answer."
            : "Pick an option or type an answer."),
      );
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
    return this.deliver(
      answered,
      formatAnswerMessage(answered),
      imagesOf(answered.answers ?? []),
    );
  }

  /**
   * Send the thread what the user picked or typed so far and keep the todo
   * open, so the agent can act on it and report back in the same todo.
   */
  async note(input: {
    id: number;
    /** The revision the user was looking at. */
    revision: number;
    /** One entry per question, in order; an empty entry leaves it alone. */
    answers: AnswerInput[];
  }): Promise<Todo> {
    const current = this.get(input.id);
    if (current.status !== "open") throw this.notOpen(input.id);
    if (current.revision !== input.revision) throw this.updatedMeanwhile(input.id);
    const answers = current.questions.map((_, index) =>
      this.checkAnswer(current, index, input.answers[index]),
    );
    if (answers.every((answer) => answer === null)) {
      throw new TodoError("invalid", "Pick an option or type a note to send.");
    }
    const images = imagesOf(answers);
    const noted = this.deps.store.note({
      id: input.id,
      revision: input.revision,
      text: recordAnswers(current, answers),
      images,
      nowMs: this.deps.now(),
    });
    if (noted === null) {
      const latest = this.deps.store.get(input.id);
      throw latest?.status === "open"
        ? this.updatedMeanwhile(input.id)
        : this.notOpen(input.id);
    }
    return this.deliver(noted, formatNoteMessage(noted, answers), images);
  }

  /**
   * Send the thread a question the user has about a todo, usually quoting a
   * part of it. The todo itself does not change; the agent's chat reply goes
   * into its history. Nothing is recorded unless the message got out, so a
   * failed send leaves the user's text in their box to try again.
   */
  async ask(input: { id: number; text: string }): Promise<Todo> {
    const current = this.get(input.id);
    const text = input.text.trim();
    if (text === "") throw new TodoError("invalid", "Type a question to send.");
    if (charLength(text) > MAX_ANSWER_TEXT) {
      throw new TodoError(
        "invalid",
        `The question is ${charLength(text)} characters; the limit is ${MAX_ANSWER_TEXT}.`,
      );
    }
    const sent = await this.deps.sendToThread(
      current.threadId,
      formatQuestionMessage(current, text),
      [],
    );
    const asked = this.deps.store.ask({
      id: input.id,
      text,
      messageSeq: sent.messageSeq,
      nowMs: this.deps.now(),
    });
    if (asked === null) throw new TodoError("not_found", `Todo #${input.id} is gone.`);
    this.deps.store.setReplyPending(
      input.id,
      sent.delivery === "sent" ? "armed" : "queued",
    );
    this.deps.changed();
    return this.get(input.id);
  }

  /**
   * Set an open todo aside until a time, or bring it back now with null. The
   * thread is not told: a deferral changes when the user answers, not what.
   */
  defer(input: { id: number; untilMs: number | null }): Todo {
    const current = this.get(input.id);
    if (current.status !== "open") throw this.notOpen(input.id);
    const nowMs = this.deps.now();
    if (input.untilMs !== null) {
      if (input.untilMs <= nowMs) {
        throw new TodoError("invalid", "Pick a time in the future.");
      }
      if (input.untilMs > nowMs + MAX_DEFER_MS) {
        throw new TodoError("invalid", "A todo can be deferred for a year at most.");
      }
    }
    const deferred = this.deps.store.defer({
      id: input.id,
      untilMs: input.untilMs,
      nowMs,
    });
    if (deferred === null) throw this.notOpen(input.id);
    this.deps.changed();
    return deferred;
  }

  /**
   * Bring back the todos whose deferral ended after `sinceMs`: refresh every
   * client and tell the user they are waiting again.
   */
  async wakeDeferred(sinceMs: number): Promise<number> {
    const due = this.deps.store.deferralsEnded(sinceMs, this.deps.now());
    if (due.length === 0) return 0;
    this.deps.changed();
    const policy = await this.deps.policy();
    if (policy.notify.reopened) {
      for (const todo of due) {
        this.push(todo, "Back", todo.recommendation ?? "", policy.notify);
      }
    }
    return due.length;
  }

  /**
   * A message of this plugin left the thread's queue and reached the agent.
   * The text says which todo it carries.
   */
  messageDispatched(threadId: string, text: string): void {
    const id = deliveredTodoId(text);
    if (id !== null) this.deps.store.armQueuedReply(threadId, id);
  }

  /**
   * The thread's agent finished a turn. What it said goes into the history
   * of the todos it names with a reply marker. Without a marker it goes to
   * the todos whose answer or note the turn carried.
   */
  agentReplied(threadId: string, text: string | null): void {
    const reply = text === null ? "" : excerptReply(text);
    const recorded = this.deps.store.recordAgentReply(
      threadId,
      reply === "" ? null : reply,
      text === null ? [] : replyTargets(text),
      this.deps.now(),
    );
    if (recorded.length === 0) return;
    this.deps.changed();
    void this.pushReplies(recorded).catch((cause: unknown) => {
      this.deps.warn(`reply notifications failed: ${String(cause)}`);
    });
  }

  private async pushReplies(todos: readonly Todo[]): Promise<void> {
    const { notify } = await this.deps.policy();
    if (!notify.replied) return;
    for (const todo of todos) {
      // One notification per turn: the update or reopening already told the
      // user, and the reply is in the todo's history when they open it.
      if (alreadyNotifiedThisTurn(todo, notify)) continue;
      const reply = todo.history.at(-1);
      // A notification is plain text: no Markdown marks or ui blocks.
      this.push(todo, "Reply", previewLine(reply?.text ?? ""), notify);
    }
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

  /** Send a recorded answer, note or dismissal again after delivery failed. */
  async redeliver(id: number): Promise<Todo> {
    const todo = this.get(id);
    const note = todo.status === "open" ? lastUserNote(todo) : undefined;
    if (
      todo.status === "withdrawn" ||
      (todo.status === "open" && note === undefined)
    ) {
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
      note !== undefined
        ? formatNoteMessageFromHistory(todo, note.text, note.images?.length ?? 0)
        : todo.status === "answered"
          ? formatAnswerMessage(todo)
          : formatDismissMessage(todo),
      note !== undefined
        ? (note.images ?? [])
        : todo.status === "answered"
          ? imagesOf(todo.answers ?? [])
          : [],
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
      if (state === "deleted") {
        this.threadDeleted(threadId);
        continue;
      }
      this.threadArchived(threadId, state === "archived");
      // Todos filed before the plugin kept the machine learn it here.
      const hostId = await this.deps.threadHost(threadId);
      if (hostId !== null && this.deps.store.setHost(threadId, hostId)) {
        this.deps.changed();
      }
    }
  }

  /** Where a refusal points when a todo has several questions. */
  private questionPrefix(todo: Todo, index: number): string {
    return todo.questions.length > 1 ? `Question ${index + 1}: ` : "";
  }

  /**
   * Check what the user gave for one question. Returns null when they gave
   * nothing, and refuses an option that is not on the list or a text that is
   * too long.
   */
  private checkAnswer(
    todo: Todo,
    index: number,
    given: AnswerInput | undefined,
  ): TodoAnswer | null {
    const question: TodoQuestion | undefined = todo.questions[index];
    if (question === undefined || given === undefined) return null;
    // A todo with one question keeps the short wording; with several, each
    // refusal names the question it is about.
    const several = todo.questions.length > 1;
    const trimmed = (given.text ?? "").trim();
    const text = trimmed === "" ? null : trimmed;
    if (text !== null && charLength(text) > MAX_ANSWER_TEXT) {
      throw new TodoError(
        "invalid",
        `${this.questionPrefix(todo, index)}The answer is ${charLength(text)} characters; the limit is ${MAX_ANSWER_TEXT}.`,
      );
    }
    const images = given.images ?? [];
    if (images.length > MAX_ANSWER_IMAGES) {
      throw new TodoError(
        "invalid",
        `${this.questionPrefix(todo, index)}${images.length} images; the limit is ${MAX_ANSWER_IMAGES}.`,
      );
    }
    const { option } = given;
    if (option !== null && (option < 1 || option > question.options.length)) {
      throw new TodoError(
        "invalid",
        several
          ? `Question ${index + 1} of todo #${todo.id} has no option ${option}.`
          : `Todo #${todo.id} has no option ${option}.`,
      );
    }
    if (option === null && text === null && images.length === 0) return null;
    return {
      option,
      optionLabel:
        option === null ? null : (question.options[option - 1]?.label ?? null),
      text,
      ...(images.length > 0 ? { images } : {}),
    };
  }

  private async deliver(
    todo: Todo,
    message: string,
    images: readonly AttachedImage[] = [],
  ): Promise<Todo> {
    let delivered: Todo;
    try {
      const sent = await this.deps.sendToThread(todo.threadId, message, images);
      if (todo.status === "open" && sent.messageSeq !== null) {
        this.deps.store.setNoteMessage(todo.id, sent.messageSeq);
      }
      // What the agent says next goes into the todo's history. A message
      // queued behind a running turn has to reach the agent first. A
      // dismissal asks for nothing, so no reply is expected.
      if (todo.status !== "dismissed") {
        this.deps.store.setReplyPending(
          todo.id,
          sent.delivery === "sent" ? "armed" : "queued",
        );
      }
      delivered = this.deps.store.setDelivery(todo.id, sent.delivery, null);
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

  private pushUrgent(todo: Todo, notify: NotifyPolicy): void {
    this.push(todo, "Urgent", todo.recommendation ?? "", notify);
  }

  /**
   * Fire a notification without holding the caller up on it. The title is
   * the todo's; the text starts with the project and what happened, as in
   * "[Ops, Updated]", then the detail. Without a project name it says only
   * what happened. A project the user muted sends nothing.
   */
  private push(todo: Todo, action: NotifyAction, text: string, notify: NotifyPolicy): void {
    if (notify.mutedProjects.includes(todo.projectId)) return;
    void this.sendPush(todo, action, text).catch((cause: unknown) => {
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.deps.warn(`Todo #${todo.id}: notification failed: ${reason}`);
    });
  }

  private async sendPush(todo: Todo, action: NotifyAction, text: string): Promise<void> {
    const project = await this.deps.projectName(todo.projectId);
    const tag = project === null ? action : `${project}, ${action}`;
    const notification: Notification = {
      title: todo.title,
      body: `[${tag}] ${text}`.trim(),
      threadId: todo.threadId,
    };
    await this.deps.notify(notification);
  }

  private ownTodo(caller: CallerThread, id: number): Todo {
    const todo = this.get(id);
    if (todo.threadId !== caller.threadId) {
      throw new TodoError(
        "forbidden",
        `Todo #${id} belongs to another thread. A thread can change only its own todos.`,
      );
    }
    return todo;
  }

  private ownOpenTodo(
    caller: CallerThread,
    id: number,
    policy: ServicePolicy,
  ): Todo {
    const todo = this.ownTodo(caller, id);
    if (todo.status !== "open") throw this.notOpen(id, this.closedHint(id, policy));
    return todo;
  }

  /** What an agent can do about a todo that is closed. */
  private closedHint(id: number, policy: ServicePolicy): string {
    const status = this.deps.store.get(id)?.status;
    return policy.allowReopen && (status === "answered" || status === "withdrawn")
      ? REOPEN_HINT
      : NEW_TODO_HINT;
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

/**
 * Whether the turn whose reply just went into the todo's history also
 * updated or reopened it with a notification. The turn's own entries are
 * the agent's, after the user's last input and any earlier reply.
 */
function alreadyNotifiedThisTurn(todo: Todo, notify: NotifyPolicy): boolean {
  const urgent = todo.priority === "urgent" && notify.urgent;
  for (let index = todo.history.length - 2; index >= 0; index -= 1) {
    const entry = todo.history[index]!;
    if (entry.by === "user" || entry.kind === "reply") return false;
    if (entry.kind === "update" && (urgent || notify.updated)) return true;
    if (entry.kind === "reopen" && (urgent || notify.reopened)) return true;
  }
  return false;
}
