// SQLite persistence for todos. Every write that depends on the todo still
// being open checks that in the UPDATE itself, so two answers racing each
// other cannot both win.
import type Database from "better-sqlite3";
import {
  MAX_HISTORY,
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
];

interface TodoRow {
  id: number;
  project_id: string;
  thread_id: string;
  thread_title: string | null;
  thread_archived: number;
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
  open: number;
  urgent: number;
  high: number;
  /** Todos of any status, so a thread with only finished ones still counts. */
  total: number;
}

export interface QueueSummary {
  open: number;
  urgent: number;
  high: number;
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
    todo: NormalizedTodo;
    nowMs: number;
  }): Todo {
    const { todo } = input;
    const result = this.db
      .prepare(
        `INSERT INTO todos
          (project_id, thread_id, thread_title, type, priority, title,
           recommendation, points, questions, details,
           created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.projectId,
        input.threadId,
        input.threadTitle,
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
    nowMs: number;
  }): Todo | null {
    const apply = this.db.transaction((): Todo | null => {
      const current = this.get(input.id);
      if (current === null || current.status !== "open") return null;
      const revision = current.revision + 1;
      const history = [
        ...current.history,
        { revision, atMs: input.nowMs, note: input.note },
      ].slice(-MAX_HISTORY);
      const { todo } = input;
      this.db
        .prepare(
          `UPDATE todos SET
            type = ?, priority = ?, title = ?, recommendation = ?, points = ?,
            questions = ?, details = ?, revision = ?,
            change_note = ?, history = ?, updated_at_ms = ?,
            thread_title = COALESCE(?, thread_title)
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
          input.id,
        );
      return this.require(input.id);
    });
    return apply();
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
          updated_at_ms = ?, seen_revision = revision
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
        `UPDATE todos SET seen_revision = revision
         WHERE id IN (${placeholders}) AND seen_revision < revision`,
      )
      .run(...ids);
    return result.changes;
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

  summary(): QueueSummary {
    const rows = this.db
      .prepare(
        `SELECT thread_id,
          SUM(status = 'open') AS open,
          SUM(status = 'open' AND priority = 'urgent') AS urgent,
          SUM(status = 'open' AND priority = 'high') AS high,
          COUNT(*) AS total
         FROM todos GROUP BY thread_id`,
      )
      .all() as (ThreadCounts & { thread_id: string })[];
    const summary: QueueSummary = { open: 0, urgent: 0, high: 0, byThread: {} };
    for (const row of rows) {
      summary.open += row.open;
      summary.urgent += row.urgent;
      summary.high += row.high;
      summary.byThread[row.thread_id] = {
        open: row.open,
        urgent: row.urgent,
        high: row.high,
        total: row.total,
      };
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
