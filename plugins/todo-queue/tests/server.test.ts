import {
  createFakePluginHost,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import Database from "better-sqlite3";
import plugin from "../server";
import { MIGRATIONS, TodoStore } from "../server/store";
import { TODOS_CHANGED, todoSchema, type Todo } from "../shared/model";

const THREAD = { threadId: "thr_a", projectId: "proj_1" };
const OTHER_THREAD = { threadId: "thr_b", projectId: "proj_1" };

const decide = {
  type: "decide",
  title: "Pick the queue backend",
  recommendation: "Use pg-boss: it reuses our Postgres.",
  points: ["No new infrastructure"],
  options: [
    { label: "pg-boss", detail: "Runs on the existing database" },
    { label: "BullMQ", detail: "Needs a Redis instance" },
  ],
  recommended: 1,
};

interface SendCall {
  threadId: string;
  mode: string;
  input: { type: string; text: string }[];
}

async function setup(
  options: {
    settings?: Record<string, string | number | boolean>;
    send?: (call: SendCall) => Promise<unknown>;
    thread?: (threadId: string) => ReturnType<typeof makeThreadResponse>;
  } = {},
) {
  const sent: SendCall[] = [];
  const pushes: unknown[] = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: "todo-queue",
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    sdk: {
      threads: {
        get: async ({ threadId }: { threadId: string }) =>
          options.thread?.(threadId) ??
          makeThreadResponse({
            id: threadId,
            projectId: "proj_1",
            title: `Title of ${threadId}`,
          }),
        send: async (args) => {
          const call: SendCall = {
            threadId: args.threadId,
            mode: String(args.mode),
            input: args.input.map((part) => ({
              type: part.type,
              text: "text" in part ? part.text : "",
            })),
          };
          sent.push(call);
          return options.send === undefined
            ? { ok: true, delivery: "sent", messageSequence: 1 }
            : options.send(call);
        },
      },
      plugins: {
        callRpc: async (call: unknown) => {
          pushes.push(call);
          return { ok: true, channels: [] };
        },
      },
    },
  });
  await plugin(bb);

  const tool = async (name: string, input: unknown, ctx = THREAD) => {
    const result = await harness.behavior.callAgentTool(name, input, ctx);
    return typeof result === "string"
      ? { text: result, isError: false }
      : {
          text: result.content.map((part) => ("text" in part ? part.text : "")).join(""),
          isError: result.isError === true,
        };
  };
  const rpc = <T>(method: string, input: unknown = null) =>
    harness.behavior.callRpc(method, input) as Promise<T>;
  const list = async (input: { threadId?: string; status: string }) =>
    (await rpc<{ todos: Todo[] }>("list", input)).todos;
  const only = async (): Promise<Todo> => {
    const todos = await list({ status: "all" });
    expect(todos).toHaveLength(1);
    return todos[0] as Todo;
  };
  return { harness, tool, rpc, list, only, sent, pushes };
}

describe("agent tools", () => {
  it("tells every agent that the queue is the only way to ask the user", async () => {
    const { harness } = await setup();
    const tools = harness.inspection.registrations.agentTools;

    expect(tools.map((tool) => tool.name)).toEqual([
      "user_todo_add",
      "user_todo_update",
      "user_todo_close",
      "user_todo_list",
    ]);
    // One block of guidance, attached once so it is not repeated per tool.
    expect(tools.filter((tool) => tool.instructions !== null)).toHaveLength(1);
    const instructions = tools[0]?.instructions ?? "";
    expect(instructions).toContain("is the only way to ask the user");
    // Other plugins and chat stay for showing things, not for asking.
    expect(instructions).toContain("Ask only through a todo");
    expect(instructions).toContain("Use UI blocks and other plugins only to show things");
    expect(instructions).toContain("go in one todo as `questions` (up to 4)");
    expect(instructions).toContain("call user_todo_update on the existing todo");
    expect(instructions.length).toBeLessThanOrEqual(4096);
  });

  it("adds a todo to the calling thread and tells the agent how to update it", async () => {
    const { tool, only, harness } = await setup();
    const result = await tool("user_todo_add", decide);

    expect(result.isError).toBe(false);
    expect(result.text).toContain(
      'Added todo #1 [decide · normal] "Pick the queue backend".',
    );
    expect(result.text).toContain("call user_todo_update with id 1");
    const todo = await only();
    expect(todo).toMatchObject({
      id: 1,
      threadId: "thr_a",
      projectId: "proj_1",
      threadTitle: "Title of thr_a",
      status: "open",
      priority: "normal",
      revision: 1,
      seenRevision: 0,
      questions: [{ ask: null, recommended: 1 }],
    });
    expect(harness.inspection.realtimeSignals.map((signal) => signal.channel)).toEqual([
      TODOS_CHANGED,
    ]);
  });

  it("rejects an over-long todo with the exact overages and stores nothing", async () => {
    const { tool, list } = await setup();
    const result = await tool("user_todo_add", {
      ...decide,
      title: "x".repeat(90),
    });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("title is 90 characters; the limit is 80.");
    expect(await list({ status: "all" })).toEqual([]);
  });

  it("follows the brevity setting", async () => {
    const { tool } = await setup({ settings: { brevity: "tight" } });
    const result = await tool("user_todo_add", {
      ...decide,
      title: "x".repeat(70),
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("title is 70 characters; the limit is 60.");
  });

  it("updates in place: same id, next revision, note in the history", async () => {
    const { tool, only } = await setup();
    await tool("user_todo_add", decide);
    const result = await tool("user_todo_update", {
      id: 1,
      note: "Benchmarks are in: BullMQ is 4x faster",
      recommendation: "Use BullMQ: the benchmark needs its throughput.",
      recommended: 2,
      priority: "high",
    });

    expect(result.isError).toBe(false);
    const todo = await only();
    expect(todo).toMatchObject({
      id: 1,
      revision: 2,
      priority: "high",
      questions: [{ recommended: 2 }],
      recommendation: "Use BullMQ: the benchmark needs its throughput.",
      changeNote: "Benchmarks are in: BullMQ is 4x faster",
      title: "Pick the queue backend",
    });
    expect(todo.history).toEqual([
      {
        revision: 2,
        atMs: expect.any(Number),
        note: "Benchmarks are in: BullMQ is 4x faster",
      },
    ]);
  });

  it("refuses an update that only adds commentary", async () => {
    const { tool, only } = await setup();
    await tool("user_todo_add", decide);
    const result = await tool("user_todo_update", {
      id: 1,
      note: "Still waiting on this",
    });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("no field changed");
    expect((await only()).revision).toBe(1);
  });

  it("stops a thread from stacking todos past the cap", async () => {
    const { tool, list } = await setup({ settings: { maxOpenPerThread: 2 } });
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    const third = await tool("user_todo_add", { ...decide, title: "Pick the bus" });

    expect(third.isError).toBe(true);
    expect(third.text).toContain("already has 2 open todos; the limit is 2");
    expect(third.text).toContain('#1 [decide · normal] "Pick the queue backend"');
    expect(await list({ status: "all" })).toHaveLength(2);

    // Another thread has its own allowance.
    const other = await tool("user_todo_add", decide, OTHER_THREAD);
    expect(other.isError).toBe(false);
  });

  it("lets a thread change only its own todos", async () => {
    const { tool, only } = await setup();
    await tool("user_todo_add", decide);

    const update = await tool(
      "user_todo_update",
      { id: 1, note: "hijack", priority: "urgent" },
      OTHER_THREAD,
    );
    const close = await tool(
      "user_todo_close",
      { id: 1, reason: "not mine" },
      OTHER_THREAD,
    );

    expect(update.isError).toBe(true);
    expect(update.text).toContain("belongs to another thread");
    expect(close.isError).toBe(true);
    expect(await only()).toMatchObject({ status: "open", priority: "normal" });
  });

  it("withdraws a todo with a reason and lists it as done", async () => {
    const { tool } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_close", { id: 1, reason: "Found it in the docs" });

    expect((await tool("user_todo_list", {})).text).toBe(
      "This thread has no open todos.",
    );
    const done = await tool("user_todo_list", { status: "done" });
    expect(done.text).toContain("— withdrawn");
    expect(done.text).toContain("Withdrawn: Found it in the docs");
  });

  it("lists only the calling thread's todos", async () => {
    const { tool } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Other thread's todo" }, OTHER_THREAD);

    const mine = await tool("user_todo_list", {});
    expect(mine.text).toContain("Pick the queue backend");
    expect(mine.text).not.toContain("Other thread's todo");
  });

  it("lists a todo in full, so the agent can see what an update would replace", async () => {
    const { tool } = await setup();
    await tool("user_todo_add", decide);

    expect((await tool("user_todo_list", {})).text).toBe(
      [
        '#1 [decide · normal] "Pick the queue backend"',
        "  Recommendation: Use pg-boss: it reuses our Postgres.",
        "  - No new infrastructure",
        "  1. pg-boss (recommended) — Runs on the existing database",
        "  2. BullMQ — Needs a Redis instance",
      ].join("\n"),
    );
  });
});

describe("answering", () => {
  it("records the answer and sends it to the thread that asked", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", decide);

    const answered = await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [{ option: 2, text: "Use the shared Redis cluster" }],
    });

    expect(answered).toMatchObject({
      status: "answered",
      delivery: "sent",
      answers: [
        {
          option: 2,
          optionLabel: "BullMQ",
          text: "Use the shared Redis cluster",
        },
      ],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ threadId: "thr_a", mode: "auto" });
    expect(sent[0]?.input[0]?.text).toBe(
      [
        '[Todo #1 answered] decide: "Pick the queue backend"',
        'Choice: option 2, "BullMQ" (not your recommendation; you recommended option 1, "pg-boss")',
        "Note: Use the shared Redis cluster",
      ].join("\n"),
    );
    // Finished todos stay readable.
    expect((await only()).status).toBe("answered");
    expect((await tool("user_todo_list", { status: "done" })).text).toContain(
      'Answer: option 2, "BullMQ"',
    );
  });

  it("accepts free text alone, with or without options", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", {
      type: "ask",
      title: "Name the staging domain",
      recommendation: "staging.example.com matches the prod pattern.",
    });

    const answered = await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [{ option: null, text: "stage.example.com" }],
    });

    expect(answered.answers).toEqual([
      { option: null, optionLabel: null, text: "stage.example.com" },
    ]);
    expect(sent[0]?.input[0]?.text).toBe(
      '[Todo #1 answered] ask: "Name the staging domain"\nAnswer: stage.example.com',
    );
  });

  it("refuses an empty answer and an option that does not exist", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", decide);

    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: null, text: "  " }] }),
    ).rejects.toThrow("Pick an option or type an answer.");
    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: 3, text: null }] }),
    ).rejects.toThrow("has no option 3");
    expect(sent).toEqual([]);
    expect((await only()).status).toBe("open");
  });

  it("refuses an answer to a revision the agent has since replaced", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_update", {
      id: 1,
      note: "Swapped the order",
      options: [{ label: "BullMQ" }, { label: "pg-boss" }],
      recommended: 2,
    });

    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] }),
    ).rejects.toThrow("was updated while you were answering");
    expect(sent).toEqual([]);
    expect((await only()).status).toBe("open");
  });

  it("reports a stale answer as stale even when its option no longer exists", async () => {
    const { tool, rpc } = await setup();
    await tool("user_todo_add", {
      ...decide,
      options: [{ label: "pg-boss" }, { label: "BullMQ" }, { label: "SQS" }],
    });
    await tool("user_todo_update", {
      id: 1,
      note: "SQS is ruled out",
      options: [{ label: "pg-boss" }, { label: "BullMQ" }],
      recommended: 1,
    });

    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: 3, text: null }] }),
    ).rejects.toThrow("was updated while you were answering");
  });

  it("answers once: a second answer is refused and nothing is re-sent", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: 2, text: null }] }),
    ).rejects.toThrow("is answered, not open");
    expect(sent).toHaveLength(1);
  });

  it("keeps the answer when delivery fails, and can send it again", async () => {
    let failing = true;
    const { tool, rpc, sent } = await setup({
      send: async () => {
        if (failing) throw new Error("thread is archived");
        return { ok: true, delivery: "queued", queuedMessage: {} };
      },
    });
    await tool("user_todo_add", decide);

    const answered = await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [{ option: 1, text: null }],
    });
    expect(answered).toMatchObject({
      status: "answered",
      delivery: "failed",
      deliveryError: "thread is archived",
      answers: [{ option: 1, optionLabel: "pg-boss" }],
    });

    failing = false;
    const resent = await rpc<Todo>("redeliver", { id: 1 });
    expect(resent).toMatchObject({ delivery: "queued", deliveryError: null });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.input[0]?.text).toBe(sent[0]?.input[0]?.text);

    await expect(rpc("redeliver", { id: 1 })).rejects.toThrow(
      "already delivered",
    );
  });

  it("uses the delivery mode from settings", async () => {
    const { tool, rpc, sent } = await setup({
      settings: { deliveryMode: "steer-if-active" },
    });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    expect(sent[0]?.mode).toBe("steer-if-active");
  });

  it("dismisses without an answer and tells the thread to stop waiting", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);

    const dismissed = await rpc<Todo>("dismiss", { id: 1, note: "Not now" });

    expect(dismissed).toMatchObject({
      status: "dismissed",
      closeReason: "Not now",
      answers: null,
    });
    expect(sent[0]?.input[0]?.text).toBe(
      [
        '[Todo #1 dismissed] decide: "Pick the queue backend"',
        "The user closed this todo without answering it. Do not wait for an answer.",
        "Note: Not now",
      ].join("\n"),
    );
  });
});

describe("several questions in one todo", () => {
  const launch = {
    type: "decide",
    title: "Pricing page launch",
    recommendation: "Ship Pro first, after the audit.",
    questions: [
      {
        ask: "Which plan goes live first?",
        options: [{ label: "Pro", detail: "Most signups" }, { label: "Basic" }],
        recommended: 1,
      },
      {
        ask: "When do we ship?",
        options: [{ label: "Tuesday" }, { label: "After the audit" }],
        recommended: 2,
      },
    ],
  };
  const setup2 = {
    type: "ask",
    title: "Staging setup",
    recommendation: "Mirror production.",
    questions: [
      { ask: "Which domain?" },
      {
        ask: "Which region?",
        options: [{ label: "eu-west-1" }, { label: "us-east-1" }],
        recommended: 1,
      },
    ],
  };

  it("lists each question with its options", async () => {
    const { tool } = await setup();
    expect((await tool("user_todo_add", launch)).isError).toBe(false);

    expect((await tool("user_todo_list", {})).text).toBe(
      [
        '#1 [decide · normal] "Pricing page launch"',
        "  Recommendation: Ship Pro first, after the audit.",
        "  Q1. Which plan goes live first?",
        "    1. Pro (recommended) — Most signups",
        "    2. Basic",
        "  Q2. When do we ship?",
        "    1. Tuesday",
        "    2. After the audit (recommended)",
      ].join("\n"),
    );
  });

  it("records one answer per question and sends them in one message", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", launch);

    const answered = await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [
        { option: 1, text: null },
        { option: 1, text: " The audit can follow " },
      ],
    });

    expect(answered.answers).toEqual([
      { option: 1, optionLabel: "Pro", text: null },
      { option: 1, optionLabel: "Tuesday", text: "The audit can follow" },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.input[0]?.text).toBe(
      [
        '[Todo #1 answered] decide: "Pricing page launch"',
        "Q1. Which plan goes live first?",
        '  Choice: option 1, "Pro" (your recommendation)',
        "Q2. When do we ship?",
        '  Choice: option 1, "Tuesday" (not your recommendation; you recommended option 2, "After the audit")',
        "  Note: The audit can follow",
      ].join("\n"),
    );
    expect((await tool("user_todo_list", { status: "done" })).text).toBe(
      [
        '#1 [decide · normal] "Pricing page launch" — answered',
        "  Recommendation: Ship Pro first, after the audit.",
        "  Q1. Which plan goes live first?",
        "    1. Pro (recommended) — Most signups",
        "    2. Basic",
        '    Answer: option 1, "Pro"',
        "  Q2. When do we ship?",
        "    1. Tuesday",
        "    2. After the audit (recommended)",
        '    Answer: option 1, "Tuesday"',
        "    Note: The audit can follow",
      ].join("\n"),
    );
  });

  it("takes free text for a question without options", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", setup2);

    await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [
        { option: null, text: "stage.example.com" },
        { option: 2, text: null },
      ],
    });

    expect(sent[0]?.input[0]?.text).toBe(
      [
        '[Todo #1 answered] ask: "Staging setup"',
        "Q1. Which domain?",
        "  Answer: stage.example.com",
        "Q2. Which region?",
        '  Choice: option 2, "us-east-1" (not your recommendation; you recommended option 1, "eu-west-1")',
      ].join("\n"),
    );
  });

  it("needs an answer to every question and names the one that is missing", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", setup2);

    await expect(
      rpc("answer", { id: 1, revision: 1, answers: [{ option: null, text: "stage" }] }),
    ).rejects.toThrow("Todo #1 has 2 questions; got 1 answer.");
    await expect(
      rpc("answer", {
        id: 1,
        revision: 1,
        answers: [
          { option: null, text: " " },
          { option: 1, text: null },
        ],
      }),
    ).rejects.toThrow("Question 1: Type an answer.");
    await expect(
      rpc("answer", {
        id: 1,
        revision: 1,
        answers: [
          { option: null, text: "stage" },
          { option: null, text: null },
        ],
      }),
    ).rejects.toThrow("Question 2: Pick an option or type an answer.");
    await expect(
      rpc("answer", {
        id: 1,
        revision: 1,
        answers: [
          { option: 1, text: null },
          { option: 1, text: null },
        ],
      }),
    ).rejects.toThrow("Question 1 of todo #1 has no option 1.");
    expect(sent).toEqual([]);
    expect((await only()).status).toBe("open");
  });

  it("replaces the questions in an update and keeps them otherwise", async () => {
    const { tool, only } = await setup();
    await tool("user_todo_add", launch);

    await tool("user_todo_update", { id: 1, note: "Audit moved up", priority: "high" });
    expect((await only()).questions).toHaveLength(2);

    const result = await tool("user_todo_update", {
      id: 1,
      note: "Date is settled",
      questions: [launch.questions[0]],
    });
    expect(result.isError).toBe(false);
    const todo = await only();
    expect(todo.revision).toBe(3);
    expect(todo.questions).toEqual([
      {
        ask: "Which plan goes live first?",
        options: [
          { label: "Pro", detail: "Most signups" },
          { label: "Basic", detail: null },
        ],
        recommended: 1,
      },
    ]);
  });
});

describe("upgrading stored todos", () => {
  it("turns each old todo into one titled question and keeps its answer", () => {
    const db = new Database(":memory:");
    db.exec(MIGRATIONS[0] ?? "");
    const insert = db.prepare(
      `INSERT INTO todos
        (project_id, thread_id, type, priority, status, title, options,
         recommended, answer_option, answer_label, answer_text,
         created_at_ms, updated_at_ms)
       VALUES ('proj_1', 'thr_a', ?, 'normal', ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    );
    const options = JSON.stringify([
      { label: "pg-boss", detail: "Runs on the existing database" },
      { label: "BullMQ", detail: null },
    ]);
    insert.run("decide", "answered", "Pick the queue", options, 1, 2, "BullMQ", "Shared Redis");
    insert.run("ask", "answered", "Name the domain", "[]", null, null, null, "stage.example.com");
    insert.run("decide", "open", "Pick the region", options, 2, null, null, null);
    insert.run("decide", "dismissed", "Pick the cache", options, 1, null, null, null);

    for (const statement of MIGRATIONS.slice(1)) db.exec(statement);

    const store = new TodoStore(db);
    expect(store.get(1)).toMatchObject({
      questions: [
        {
          ask: null,
          options: [
            { label: "pg-boss", detail: "Runs on the existing database" },
            { label: "BullMQ", detail: null },
          ],
          recommended: 1,
        },
      ],
      answers: [{ option: 2, optionLabel: "BullMQ", text: "Shared Redis" }],
    });
    expect(store.get(2)).toMatchObject({
      questions: [{ ask: null, options: [], recommended: null }],
      answers: [{ option: null, optionLabel: null, text: "stage.example.com" }],
    });
    expect(store.get(3)).toMatchObject({
      status: "open",
      questions: [{ ask: null, recommended: 2 }],
      answers: null,
    });
    expect(store.get(4)).toMatchObject({ status: "dismissed", answers: null });
    // The upgraded rows satisfy the same schema the app reads.
    for (const id of [1, 2, 3, 4]) {
      expect(todoSchema.safeParse(store.get(id)).success).toBe(true);
    }
    db.close();
  });
});

describe("the queue across threads", () => {
  it("lists every thread's todos, urgent first, and summarises open counts", async () => {
    const { tool, rpc, list } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Second", priority: "high" });
    await tool(
      "user_todo_add",
      { ...decide, title: "Third", priority: "urgent" },
      OTHER_THREAD,
    );
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    expect((await list({ status: "open" })).map((todo) => todo.title)).toEqual([
      "Third",
      "Second",
    ]);
    expect((await list({ status: "done" })).map((todo) => todo.id)).toEqual([1]);
    expect(
      (await list({ status: "all", threadId: "thr_b" })).map((todo) => todo.id),
    ).toEqual([3]);
    expect(await rpc("summary")).toEqual({
      open: 2,
      urgent: 1,
      high: 1,
      byThread: {
        thr_a: { open: 1, urgent: 0, high: 1, total: 2 },
        thr_b: { open: 1, urgent: 1, high: 0, total: 1 },
      },
    });
  });

  it("marks todos seen, and unseen again after an update", async () => {
    const { tool, rpc, only } = await setup();
    await tool("user_todo_add", decide);

    expect(await rpc("markSeen", { ids: [1] })).toEqual({ updated: 1 });
    expect((await only()).seenRevision).toBe(1);
    expect(await rpc("markSeen", { ids: [1] })).toEqual({ updated: 0 });

    await tool("user_todo_update", { id: 1, note: "raised", priority: "high" });
    expect(await only()).toMatchObject({ revision: 2, seenRevision: 1 });
  });

  it("pushes a notification for an urgent todo, and when one becomes urgent", async () => {
    const { tool, pushes } = await setup();
    await tool("user_todo_add", decide);
    expect(pushes).toEqual([]);

    await tool("user_todo_add", { ...decide, title: "Prod is down", priority: "urgent" });
    await tool("user_todo_update", { id: 1, note: "Now blocking", priority: "urgent" });

    expect(pushes).toHaveLength(2);
    expect(pushes[0]).toMatchObject({
      pluginId: "push-notifications",
      method: "notifications.send",
      input: { title: "Urgent todo: Prod is down", threadId: "thr_a" },
    });
  });

  it("sends no notification when the setting is off", async () => {
    const { tool, pushes } = await setup({ settings: { pushUrgent: false } });
    await tool("user_todo_add", { ...decide, priority: "urgent" });
    expect(pushes).toEqual([]);
  });
});

describe("thread lifecycle", () => {
  it("keeps todos of an archived thread open and flags them", async () => {
    const { tool, harness, only } = await setup();
    await tool("user_todo_add", decide);

    await harness.behavior.emitThreadEvent("thread.archived", {
      thread: makeThreadResponse({ id: "thr_a" }),
    });
    expect(await only()).toMatchObject({ status: "open", threadArchived: true });

    await harness.behavior.emitThreadEvent("thread.unarchived", {
      thread: makeThreadResponse({ id: "thr_a" }),
    });
    expect((await only()).threadArchived).toBe(false);
  });

  it("withdraws the open todos of a deleted thread", async () => {
    const { tool, harness, only } = await setup();
    await tool("user_todo_add", decide);

    await harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_a" }),
    });

    expect(await only()).toMatchObject({
      status: "withdrawn",
      closeReason: "The thread was deleted.",
    });
  });

  it("catches up on a thread archived while the plugin was not loaded", async () => {
    const archived = new Set<string>();
    const { tool, list } = await setup({
      thread: (threadId) =>
        makeThreadResponse({
          id: threadId,
          projectId: "proj_1",
          title: "A thread",
          archivedAt: archived.has(threadId) ? 1 : null,
        }),
    });
    await tool("user_todo_add", decide);
    archived.add("thr_a");

    // The first read starts the catch-up; it lands before the next one.
    await list({ status: "open" });
    await vi.waitFor(async () => {
      expect((await list({ status: "open" }))[0]?.threadArchived).toBe(true);
    });
  });
});

describe("bb todo", () => {
  it("adds, shows, updates, lists and closes from a thread's shell", async () => {
    const { harness } = await setup();
    const ctx = { ...THREAD, signal: new AbortController().signal };
    const run = (argv: string[]) => harness.behavior.runCli(argv, ctx);

    const added = await run(["add", "--spec", JSON.stringify(decide)]);
    expect(added).toMatchObject({
      exitCode: 0,
      stdout: 'Added todo #1 [decide · normal] "Pick the queue backend"',
    });

    const updated = await run([
      "update",
      "1",
      "--spec",
      JSON.stringify({ note: "Now urgent", priority: "urgent" }),
    ]);
    expect(updated.stdout).toBe(
      'Updated todo #1 [decide · urgent] "Pick the queue backend" (rev 2)',
    );

    const shown = await run(["show", "1", "--json"]);
    expect(JSON.parse(shown.stdout)).toMatchObject({ id: 1, revision: 2 });

    const listed = await run(["list"]);
    expect(listed.stdout).toContain("1. pg-boss (recommended)");

    const closed = await run(["close", "1", "--reason", "No longer needed"]);
    expect(closed.exitCode).toBe(0);
    expect((await run(["list"])).stdout).toBe("No todos.");
  });

  it("explains a bad spec and a missing thread", async () => {
    const { harness } = await setup();
    const signal = new AbortController().signal;

    const noThread = await harness.behavior.runCli(
      ["add", "--spec", JSON.stringify(decide)],
      { signal },
    );
    expect(noThread.exitCode).toBe(1);
    expect(noThread.stderr).toContain("no thread: a todo belongs to a thread");

    const badJson = await harness.behavior.runCli(["add", "--spec", "{nope"], {
      ...THREAD,
      signal,
    });
    expect(badJson.exitCode).toBe(1);
    expect(badJson.stderr).toContain("--spec is not valid JSON");

    const tooLong = await harness.behavior.runCli(
      ["add", "--spec", JSON.stringify({ ...decide, title: "x".repeat(90) })],
      { ...THREAD, signal },
    );
    expect(tooLong.exitCode).toBe(1);
    expect(tooLong.stderr).toContain("title is 90 characters; the limit is 80.");
  });

  it("offers no way to answer a todo", async () => {
    const { harness } = await setup();
    const result = await harness.behavior.runCli(["answer", "1", "--option", "1"], {
      ...THREAD,
      signal: new AbortController().signal,
    });
    expect(result.exitCode).not.toBe(0);
  });
});
