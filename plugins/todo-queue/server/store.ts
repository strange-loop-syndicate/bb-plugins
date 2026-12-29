// SQLite persistence for todos. Every write that depends on the todo still
// being open checks that in the UPDATE itself, so two answers racing each
// other cannot both win.
import type Database from "better-sqlite3";
import {
  MAX_HISTORY,
  lastUserNote,
  type AttachedImage,
  type Delivery,
  type NormalizedTodo,
  type StatusScope,
  type Todo,
  type TodoAnswer,
  type TodoHistoryEntry,
  type TodoQuestion,
  type TodoPriority,
  type TodoStatus,
  type TodoType,
} from "../shared/model";

/** Append-only: never edit or reorder a shipped statement. */
export const MIGRATIONS: string[] = [
  `CREATE TABLE todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    thread_title TEXT,
    thread_archived INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL,
    priority TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    title TEXT NOT NULL,
    recommendation TEXT,
    points TEXT NOT NULL DEFAULT '[]',
    options TEXT NOT NULL DEFAULT '[]',
    recommended INTEGER,
    details TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    seen_revision INTEGER NOT NULL DEFAULT 0,
    change_note TEXT,
    history TEXT NOT NULL DEFAULT '[]',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    closed_at_ms INTEGER,
    answer_option INTEGER,
    answer_label TEXT,
    answer_text TEXT,
    close_reason TEXT,
    delivery TEXT,
    delivery_error TEXT
  );
  CREATE INDEX todos_status ON todos(status, created_at_ms);
  CREATE INDEX todos_thread ON todos(thread_id, status);`,
  // A todo may ask several questions. Each old row becomes one question that
  // its title asks, and its answer becomes that question's answer.
  `ALTER TABLE todos ADD COLUMN questions TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE todos ADD COLUMN answers TEXT;
  UPDATE todos SET
    questions = json_array(json_object(
      'ask', NULL, 'options', json(options), 'recommended', recommended)),
    answers = CASE WHEN status = 'answered' THEN json_array(json_object(
      'option', answer_option, 'optionLabel', answer_label,
      'text', answer_text)) ELSE NULL END;
  ALTER TABLE todos DROP COLUMN options;
  ALTER TABLE todos DROP COLUMN recommended;
  ALTER TABLE todos DROP COLUMN answer_option;
  ALTER TABLE todos DROP COLUMN answer_label;
  ALTER TABLE todos DROP COLUMN answer_text;`,
  // The history becomes the whole exchange about a todo (agent updates, the
  // user's notes, the agent's chat replies), a todo can be deferred, and it
  // remembers the machine its thread runs on.
  `ALTER TABLE todos ADD COLUMN deferred_until_ms INTEGER;
  ALTER TABLE todos ADD COLUMN reply_pending TEXT;
  ALTER TABLE todos ADD COLUMN reply_unseen INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE todos ADD COLUMN host_id TEXT;
  UPDATE todos SET history = (
    SELECT json_group_array(json_object(
      'atMs', json_extract(entry.value, '$.atMs'),
      'by', 'agent',
      'kind', 'update',
      'text', json_extract(entry.value, '$.note'),
      'revision', json_extract(entry.value, '$.revision'),
      'messageSeq', NULL) ORDER BY entry.key)
    FROM json_each(todos.history) AS entry)
  WHERE history <> '[]';`,
  // Messages the user marked unread again, by their time.
  `ALTER TABLE todos ADD COLUMN kept_unread TEXT NOT NULL DEFAULT '[]';`,
];

/** Whether the user has answered a todo or sent a note on it. */
function hasUserInput(row: TodoRow): boolean {
  return (
    row.status === "answered" ||
    row.reply_pending !== null ||
    toTodo(row).history.some((entry) => entry.by === "user")
  );
}

/** The user marks one message, named by its time, read or unread. */
export interface MessageMark {
  id: number;
  atMs: number;
  unread: boolean;
  /** The agent's newest message: reading it is seeing the todo's news. */
  newest: boolean;
}

/** Where a todo stands in getting the agent's chat reply into its history. */
export type ReplyPending =
  /** The user's message waits behind a running turn. */
  | "queued"
  /** The message reached the agent; its next finished turn is the reply. */
  | "armed";

interface TodoRow {
  id: number;
  project_id: string;
  thread_id: string;
  thread_title: string | null;
  thread_archived: number;
  host_id: string | null;
  type: TodoType;
  priority: TodoPriority;
  status: TodoStatus;
  title: string;
  recommendation: string | null;
  points: string;
  questions: string;
  details: string | null;
  revision: number;
  seen_revision: number;
  reply_unseen: number;
  kept_unread: string;
  reply_pending: ReplyPending | null;
  deferred_until_ms: number | null;
  change_note: string | null;
  history: string;
  created_at_ms: number;
  updated_at_ms: number;
  closed_at_ms: number | null;
  answers: string | null;
  close_reason: string | null;
  delivery: Delivery | null;
  delivery_error: string | null;
}

function toTodo(row: TodoRow): Todo {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    threadTitle: row.thread_title,
    threadArchived: row.thread_archived === 1,
    hostId: row.host_id,
    type: row.type,
    priority: row.priority,
    status: row.status,
    title: row.title,
    recommendation: row.recommendation,
    points: JSON.parse(row.points) as string[],
    questions: JSON.parse(row.questions) as TodoQuestion[],
    details: row.details,
    revision: row.revision,
    seenRevision: row.seen_revision,
    replyUnseen: row.reply_unseen === 1,
    keptUnread: JSON.parse(row.kept_unread) as number[],
    deferredUntilMs: row.deferred_until_ms,
    changeNote: row.change_note,
    history: JSON.parse(row.history) as TodoHistoryEntry[],
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
    closedAtMs: row.closed_at_ms,
    answers:
      row.status === "answered" && row.answers !== null
        ? (JSON.parse(row.answers) as TodoAnswer[])
        : null,
    closeReason: row.close_reason,
    delivery: row.delivery,
    deliveryError: row.delivery_error,
  };
}

export interface ThreadCounts {
  /** Open and waiting on the user now: deferred todos are not counted. */
  open: number;
  urgent: number;
  high: number;
  /** Open, but set aside until later. */
  deferred: number;
  /** Answered, dismissed or withdrawn. */
  done: number;
  /** Todos of any status, so a thread with only finished ones still counts. */
  total: number;
}

export interface QueueSummary extends ThreadCounts {
  byThread: Record<string, ThreadCounts>;
}

/** The most todos one list call returns. */
export const LIST_LIMIT = 500;

const STATUS_FILTER: Record<StatusScope, string> = {
  open: "status = 'open'",
  done: "status <> 'open'",
  all: "1 = 1",
};

// Open todos first by urgency then age; finished ones newest first.
const LIST_ORDER = `
  CASE WHEN status = 'open' THEN 0 ELSE 1 END,
  CASE WHEN status = 'open' THEN
    CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END
  ELSE 0 END,
  CASE WHEN status = 'open' THEN created_at_ms ELSE -COALESCE(closed_at_ms, updated_at_ms) END,
  id`;

/** The images field of a history entry: left out when there are none. */
function withImages(
  images: readonly AttachedImage[] | undefined,
): { images?: AttachedImage[] } {
  return images === undefined || images.length === 0 ? {} : { images: [...images] };
}

function appendHistory(
  history: readonly TodoHistoryEntry[],
  entry: TodoHistoryEntry,
): TodoHistoryEntry[] {
  return [...history, entry].slice(-MAX_HISTORY);
}

export class TodoStore {
  constructor(private readonly db: Database.Database) {}

  get(id: number): Todo | null {
    const row = this.db.prepare("SELECT * FROM todos WHERE id = ?").get(id) as
      | TodoRow
      | undefined;
    return row === undefined ? null : toTodo(row);
  }

  add(input: {
    projectId: string;
    threadId: string;
    threadTitle: string | null;
    hostId: string | null;
    todo: NormalizedTodo;
    nowMs: number;
  }): Todo {
    const { todo } = input;
    const result = this.db
      .prepare(
        `INSERT INTO todos
          (project_id, thread_id, thread_title, host_id, type, priority, title,
           recommendation, points, questions, details,
           created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.projectId,
        input.threadId,
        input.threadTitle,
        input.hostId,
        todo.type,
        todo.priority,
        todo.title,
        todo.recommendation,
        JSON.stringify(todo.points),
        JSON.stringify(todo.questions),
        todo.details,
        input.nowMs,
        input.nowMs,
      );
    return this.require(Number(result.lastInsertRowid));
  }

  /** Replace an open todo's content in place. Null when it is not open. */
  update(input: {
    id: number;
    todo: NormalizedTodo;
    note: string;
    threadTitle: string | null;
    hostId: string | null;
    nowMs: number;
  }): Todo | null {
    const apply = this.db.transaction((): Todo | null => {
      const current = this.get(input.id);
      if (current === null || current.status !== "open") return null;
      const revision = current.revision + 1;
      const history = appendHistory(current.history, {
        atMs: input.nowMs,
        by: "agent",
        kind: "update",
        text: input.note,
        revision,
        messageSeq: null,
      });
      const { todo } = input;
      this.db
        .prepare(
          `UPDATE todos SET
            type = ?, priority = ?, title = ?, recommendation = ?, points = ?,
            questions = ?, details = ?, revision = ?,
            change_note = ?, history = ?, updated_at_ms = ?,
            thread_title = COALESCE(?, thread_title),
            host_id = COALESCE(?, host_id)
           WHERE id = ? AND status = 'open'`,
        )
        .run(
          todo.type,
          todo.priority,
          todo.title,
          todo.recommendation,
          JSON.stringify(todo.points),
          JSON.stringify(todo.questions),
          todo.details,
          revision,
          input.note,
          JSON.stringify(history),
          input.nowMs,
          input.threadTitle,
          input.hostId,
          input.id,
        );
      return this.require(input.id);
    });
    return apply();
  }

  /**
   * Open a finished todo again with new content. The answer it was closed
   * with moves into the history, at the time it was given, so nothing the
   * user said is lost. Null when the todo is not answered or withdrawn.
   */
  reopen(input: {
    id: number;
    todo: NormalizedTodo;
    note: string;
    /** The answer the todo was closed with, as the history shows it. */
    earlierAnswer: string | null;
    /** The images that answer carried. */
    earlierImages?: readonly AttachedImage[];
    threadTitle: string | null;
    hostId: string | null;
    nowMs: number;
  }): Todo | null {
    const apply = this.db.transaction((): Todo | null => {
      const current = this.get(input.id);
      if (
        current === null ||
        (current.status !== "answered" && current.status !== "withdrawn")
      ) {
        return null;
      }
      const revision = current.revision + 1;
      let history = current.history;
      if (input.earlierAnswer !== null) {
        const answeredAtMs = current.closedAtMs ?? input.nowMs;
        // The agent may have replied in chat since: the answer goes before.
        const after = history.findIndex((entry) => entry.atMs >= answeredAtMs);
        const answer: TodoHistoryEntry = {
          atMs: answeredAtMs,
          by: "user",
          kind: "answer",
          text: input.earlierAnswer,
          revision: null,
          messageSeq: null,
          ...withImages(input.earlierImages),
        };
        history =
          after === -1
            ? [...history, answer]
            : [...history.slice(0, after), answer, ...history.slice(after)];
      }
      history = appendHistory(history, {
        atMs: input.nowMs,
        by: "agent",
        kind: "reopen",
        text: input.note,
        revision,
        messageSeq: null,
      });
      const { todo } = input;
      this.db
        .prepare(
          `UPDATE todos SET
            status = 'open', type = ?, priority = ?, title = ?,
            recommendation = ?, points = ?, questions = ?, details = ?,
            revision = ?, change_note = ?, history = ?, updated_at_ms = ?,
            closed_at_ms = NULL, close_reason = NULL, answers = NULL,
            delivery = NULL, delivery_error = NULL, deferred_until_ms = NULL,
            reply_unseen = 0,
            thread_title = COALESCE(?, thread_title),
            host_id = COALESCE(?, host_id)
           WHERE id = ? AND status IN ('answered', 'withdrawn')`,
        )
        .run(
          todo.type,
          todo.priority,
          todo.title,
          todo.recommendation,
          JSON.stringify(todo.points),
          JSON.stringify(todo.questions),
          todo.details,
          revision,
          input.note,
          JSON.stringify(history),
          input.nowMs,
          input.threadTitle,
          input.hostId,
          input.id,
        );
      return this.require(input.id);
    });
    return apply();
  }

  /**
   * Record something the user sent while keeping the todo open, against the
   * revision they saw. Null when it is not open any more or has been updated
   * since.
   */
  note(input: {
    id: number;
    revision: number;
    text: string;
    images?: readonly AttachedImage[];
    nowMs: number;
  }): Todo | null {
    const apply = this.db.transaction((): Todo | null => {
      const current = this.get(input.id);
      if (
        current === null ||
        current.status !== "open" ||
        current.revision !== input.revision
      ) {
        return null;
      }
      const history = appendHistory(current.history, {
        atMs: input.nowMs,
        by: "user",
        kind: "note",
        text: input.text,
        revision: null,
        messageSeq: null,
        ...withImages(input.images),
      });
      this.db
        .prepare(
          `UPDATE todos SET
            history = ?, updated_at_ms = ?, seen_revision = revision,
            reply_unseen = 0, kept_unread = '[]'
           WHERE id = ? AND status = 'open'`,
        )
        .run(JSON.stringify(history), input.nowMs, input.id);
      return this.require(input.id);
    });
    return apply();
  }

  /**
   * Record a question the user sent about a todo, whatever its status. The
   * todo itself does not change. Null when it is gone.
   */
  ask(input: {
    id: number;
    text: string;
    messageSeq: number | null;
    nowMs: number;
  }): Todo | null {
    const apply = this.db.transaction((): Todo | null => {
      const current = this.get(input.id);
      if (current === null) return null;
      const history = appendHistory(current.history, {
        atMs: input.nowMs,
        by: "user",
        kind: "note",
        text: input.text,
        revision: null,
        messageSeq: input.messageSeq,
      });
      this.db
        .prepare(
          `UPDATE todos SET
            history = ?, updated_at_ms = ?, seen_revision = revision,
            reply_unseen = 0, kept_unread = '[]'
           WHERE id = ?`,
        )
        .run(JSON.stringify(history), input.nowMs, input.id);
      return this.require(input.id);
    });
    return apply();
  }

  /** Point the user's latest note at the thread message that carried it. */
  setNoteMessage(id: number, messageSeq: number): void {
    const current = this.get(id);
    if (current === null) return;
    const note = lastUserNote(current);
    if (note === undefined) return;
    const history = current.history.map((entry) =>
      entry === note ? { ...entry, messageSeq } : entry,
    );
    this.db
      .prepare("UPDATE todos SET history = ? WHERE id = ?")
      .run(JSON.stringify(history), id);
  }

  /**
   * Set an open todo aside until a time, or bring it back with null. Null
   * when the todo is not open any more.
   */
  defer(input: { id: number; untilMs: number | null; nowMs: number }): Todo | null {
    const result = this.db
      .prepare(
        `UPDATE todos SET deferred_until_ms = ?, updated_at_ms = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(input.untilMs, input.nowMs, input.id);
    return result.changes === 0 ? null : this.require(input.id);
  }

  /** Open todos whose deferral ended in the given span, oldest first. */
  deferralsEnded(afterMs: number, uptoMs: number): Todo[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM todos
         WHERE status = 'open' AND deferred_until_ms > ? AND deferred_until_ms <= ?
         ORDER BY deferred_until_ms, id`,
      )
      .all(afterMs, uptoMs) as TodoRow[];
    return rows.map(toTodo);
  }

  setReplyPending(id: number, state: ReplyPending | null): void {
    this.db
      .prepare("UPDATE todos SET reply_pending = ? WHERE id = ?")
      .run(state, id);
  }

  /**
   * This todo's queued message went out: the reply to it is the next one.
   * Only that todo is armed. Other answers still waiting in the thread's
   * queue get their own turn, and with it their own reply.
   */
  armQueuedReply(threadId: string, id: number): boolean {
    const result = this.db
      .prepare(
        `UPDATE todos SET reply_pending = 'armed'
         WHERE id = ? AND thread_id = ? AND reply_pending = 'queued'`,
      )
      .run(id, threadId);
    return result.changes > 0;
  }

  /**
   * The thread's agent finished a turn. Record what it said on the todos the
   * reply is for, and return those todos as they are now.
   *
   * `named` holds the todos the reply names itself. When it names any that
   * this thread owns and the user has sent something on, the reply goes to
   * those and to no other. A reply that names none goes to every todo that
   * waits for one, matched by timing alone. An empty text only stops the wait.
   */
  recordAgentReply(
    threadId: string,
    text: string | null,
    named: readonly number[],
    nowMs: number,
  ): Todo[] {
    const apply = this.db.transaction((): Todo[] => {
      const rows = this.db
        .prepare("SELECT * FROM todos WHERE thread_id = ?")
        .all(threadId) as TodoRow[];
      const armed = rows.filter((row) => row.reply_pending === "armed");
      const targets =
        text === null
          ? []
          : rows.filter(
              (row) => named.includes(row.id) && hasUserInput(row),
            );
      const receivers = text === null ? [] : targets.length > 0 ? targets : armed;
      const recorded: Todo[] = [];
      for (const row of receivers) {
        const { history } = toTodo(row);
        const last = history.at(-1);
        // The same turn reported twice must not show up twice.
        const repeated =
          last !== undefined && last.kind === "reply" && last.text === text;
        if (repeated || text === null) continue;
        const next = appendHistory(history, {
          atMs: nowMs,
          by: "agent",
          kind: "reply",
          text,
          revision: null,
          messageSeq: null,
        });
        this.db
          .prepare("UPDATE todos SET history = ?, reply_unseen = 1 WHERE id = ?")
          .run(JSON.stringify(next), row.id);
        recorded.push(this.require(row.id));
      }
      // The turn that carried these messages is over, with or without a
      // reply for each. A message still in the queue keeps waiting.
      for (const row of armed) this.setReplyPending(row.id, null);
      return recorded;
    });
    return apply();
  }

  /** Remember the machine a thread runs on. Returns true when a row changed. */
  setHost(threadId: string, hostId: string): boolean {
    const result = this.db
      .prepare(
        "UPDATE todos SET host_id = ? WHERE thread_id = ? AND host_id IS NOT ?",
      )
      .run(hostId, threadId, hostId);
    return result.changes > 0;
  }

  /**
   * Record the user's answers, one per question, to the revision they saw.
   * Null when the todo is not open any more or has been updated since.
   */
  answer(input: {
    id: number;
    revision: number;
    answers: TodoAnswer[];
    nowMs: number;
  }): Todo | null {
    const result = this.db
      .prepare(
        `UPDATE todos SET
          status = 'answered', answers = ?, closed_at_ms = ?,
          updated_at_ms = ?, seen_revision = revision, reply_unseen = 0, kept_unread = '[]'
         WHERE id = ? AND status = 'open' AND revision = ?`,
      )
      .run(
        JSON.stringify(input.answers),
        input.nowMs,
        input.nowMs,
        input.id,
        input.revision,
      );
    return result.changes === 0 ? null : this.require(input.id);
  }

  /** Close without an answer. Null when the todo is not open any more. */
  close(input: {
    id: number;
    status: "dismissed" | "withdrawn";
    reason: string | null;
    nowMs: number;
  }): Todo | null {
    const result = this.db
      .prepare(
        `UPDATE todos SET
          status = ?, close_reason = ?, closed_at_ms = ?, updated_at_ms = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(input.status, input.reason, input.nowMs, input.nowMs, input.id);
    return result.changes === 0 ? null : this.require(input.id);
  }

  setDelivery(id: number, delivery: Delivery, error: string | null): Todo {
    this.db
      .prepare("UPDATE todos SET delivery = ?, delivery_error = ? WHERE id = ?")
      .run(delivery, error, id);
    return this.require(id);
  }

  /** Mark the current revision of each todo as seen. Returns rows changed. */
  markSeen(ids: number[]): number {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => "?").join(", ");
    const result = this.db
      .prepare(
        `UPDATE todos SET seen_revision = revision, reply_unseen = 0, kept_unread = '[]'
         WHERE id IN (${placeholders})
           AND (seen_revision < revision OR reply_unseen = 1 OR kept_unread <> '[]')`,
      )
      .run(...ids);
    return result.changes;
  }

  /** Mark one message of the agent read or unread. Returns rows changed. */
  markMessage({ id, atMs, unread, newest }: MessageMark): number {
    const todo = this.get(id);
    if (todo === null) return 0;
    const kept = todo.keptUnread.filter((other) => other !== atMs);
    if (unread) kept.push(atMs);
    const news = !unread && newest ? ", seen_revision = revision, reply_unseen = 0" : "";
    return this.db
      .prepare(`UPDATE todos SET kept_unread = ?${news} WHERE id = ?`)
      .run(JSON.stringify(kept), id).changes;
  }

  list(input: { threadId?: string; status: StatusScope }): {
    todos: Todo[];
    truncated: boolean;
  } {
    const where = [STATUS_FILTER[input.status]];
    const params: (string | number)[] = [];
    if (input.threadId !== undefined) {
      where.push("thread_id = ?");
      params.push(input.threadId);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM todos WHERE ${where.join(" AND ")}
         ORDER BY ${LIST_ORDER} LIMIT ?`,
      )
      .all(...params, LIST_LIMIT + 1) as TodoRow[];
    return {
      todos: rows.slice(0, LIST_LIMIT).map(toTodo),
      truncated: rows.length > LIST_LIMIT,
    };
  }

  countOpen(threadId: string): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM todos WHERE thread_id = ? AND status = 'open'",
      )
      .get(threadId) as { count: number };
    return row.count;
  }

  /** Counts per thread and overall; a todo deferred past `nowMs` is not open. */
  summary(nowMs: number): QueueSummary {
    // COALESCE keeps each test true or false: a comparison with a NULL
    // deferral is NULL, and a sum of nothing but NULLs is NULL too.
    const later = "COALESCE(deferred_until_ms, 0) > @now";
    const active = `status = 'open' AND NOT ${later}`;
    const rows = this.db
      .prepare(
        `SELECT thread_id,
          SUM(${active}) AS open,
          SUM(${active} AND priority = 'urgent') AS urgent,
          SUM(${active} AND priority = 'high') AS high,
          SUM(status = 'open' AND ${later}) AS deferred,
          SUM(status <> 'open') AS done,
          COUNT(*) AS total
         FROM todos GROUP BY thread_id`,
      )
      .all({ now: nowMs }) as (ThreadCounts & { thread_id: string })[];
    const summary: QueueSummary = {
      open: 0,
      urgent: 0,
      high: 0,
      deferred: 0,
      done: 0,
      total: 0,
      byThread: {},
    };
    for (const { thread_id: threadId, ...counts } of rows) {
      summary.open += counts.open;
      summary.urgent += counts.urgent;
      summary.high += counts.high;
      summary.deferred += counts.deferred;
      summary.done += counts.done;
      summary.total += counts.total;
      summary.byThread[threadId] = counts;
    }
    return summary;
  }

  /** Threads that still have an open todo. */
  threadsWithOpenTodos(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT thread_id FROM todos WHERE status = 'open'")
      .all() as { thread_id: string }[];
    return rows.map((row) => row.thread_id);
  }

  /** Returns true when a row changed. */
  setThreadArchived(threadId: string, archived: boolean): boolean {
    const flag = archived ? 1 : 0;
    const result = this.db
      .prepare(
        "UPDATE todos SET thread_archived = ? WHERE thread_id = ? AND thread_archived <> ?",
      )
      .run(flag, threadId, flag);
    return result.changes > 0;
  }

  /** Withdraw every open todo of a thread. Returns how many closed. */
  withdrawAllForThread(threadId: string, reason: string, nowMs: number): number {
    const result = this.db
      .prepare(
        `UPDATE todos SET
          status = 'withdrawn', close_reason = ?, closed_at_ms = ?, updated_at_ms = ?
         WHERE thread_id = ? AND status = 'open'`,
      )
      .run(reason, nowMs, nowMs, threadId);
    return result.changes;
  }

  private require(id: number): Todo {
    const todo = this.get(id);
    if (todo === null) throw new Error(`Todo #${id} disappeared mid-write`);
    return todo;
  }
}
