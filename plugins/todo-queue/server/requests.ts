// Todo requests: the user picked "Create a todo" on a chat message. Each one
// is stored until its pill is sent, when it becomes context for the agent.
import {
  todoRequestSchema,
  type TodoRequest,
  type TodoRequestInput,
} from "../shared/request";

/** The slice of plugin key-value storage the requests need. */
export interface RequestKv {
  get<T>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  list(prefix: string): Promise<string[]>;
}

const PREFIX = "todo-request:";
// A pill can wait in a draft or in a scheduled message; past this it is stale.
export const REQUEST_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
// The agent already has the message in its thread; this much identifies it.
const QUOTE_IN_CONTEXT = 4_000;

export class RequestStore {
  constructor(private readonly kv: RequestKv) {}

  async save(input: TodoRequestInput, nowMs: number): Promise<TodoRequest> {
    const request: TodoRequest = todoRequestSchema.parse({ ...input, createdAtMs: nowMs });
    await this.kv.set(PREFIX + request.id, request);
    return request;
  }

  async read(id: string): Promise<TodoRequest | null> {
    const parsed = todoRequestSchema.safeParse(await this.kv.get(PREFIX + id));
    return parsed.success ? parsed.data : null;
  }

  /** Drop requests too old to be waiting in a draft. Returns how many went. */
  async collectGarbage(nowMs: number): Promise<number> {
    let removed = 0;
    for (const key of await this.kv.list(PREFIX)) {
      const request = await this.read(key.slice(PREFIX.length));
      if (request !== null && nowMs - request.createdAtMs <= REQUEST_MAX_AGE_MS) continue;
      await this.kv.delete(key);
      removed += 1;
    }
    return removed;
  }
}

/** What the agent reads in place of the pill. */
export function formatTodoRequest(request: TodoRequest): string {
  const whole = request.quote.replace(/\r\n?/gu, "\n");
  const cut = whole.length > QUOTE_IN_CONTEXT;
  const quote = (cut ? whole.slice(0, QUOTE_IN_CONTEXT).trimEnd() : whole)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  const author = request.role === "assistant" ? "written by you" : "written by the user";
  const note = request.note.trim();
  const passage = request.part === "selection";
  const subject = passage ? "passage" : "message";
  return [
    passage
      ? "The user asks you to file a todo for them in the Todo Queue about a passage they selected in a message of this thread. The todo is about that passage only, not the rest of the message. File it with user_todo_add and follow the todo rules: the title is the ask, your recommendation, and options where they help."
      : "The user asks you to file a todo for them in the Todo Queue about a message in this thread. File it with user_todo_add and follow the todo rules: the title is the ask, your recommendation, and options where they help.",
    passage
      ? `The passage (from a message ${author}, message ${request.messageSeq} of this thread):`
      : `The message (${author}, message ${request.messageSeq} of this thread):`,
    quote + (cut ? `\n> […] (cut here; the whole ${subject} is in this thread)` : ""),
    note === ""
      ? `They left no note: take what the todo is for from the ${subject} and from the text they sent with this request.`
      : `Their note on what the todo is for: ${note}`,
  ].join("\n\n");
}
