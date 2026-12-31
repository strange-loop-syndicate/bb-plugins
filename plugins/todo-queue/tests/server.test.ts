import {
  createFakePluginHost,
  makeQueueEntry,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import Database from "better-sqlite3";
import plugin from "../server";
import { REQUEST_MAX_AGE_MS, RequestStore } from "../server/requests";
import { MIGRATIONS, TodoStore } from "../server/store";
import { TODOS_CHANGED, isUnseen, todoSchema, type Todo } from "../shared/model";
import { UI_SWITCHES } from "../shared/ui-settings";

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

// The last line of an answer or a note the thread receives.
const MARKER_ASK =
  'End your reply in chat with the line ::todo-reply{id="1"}, alone on its line after a blank line, so that it is saved to this todo.';

interface SendCall {
  threadId: string;
  mode: string;
  input: { type: string; text: string; path?: string; sourceProjectId?: string }[];
}

async function setup(
  options: {
    settings?: Record<string, string | number | boolean>;
    /** Switches from the plugin's own settings sections. */
    prefs?: Record<string, boolean>;
    send?: (call: SendCall) => Promise<unknown>;
    thread?: (threadId: string) => ReturnType<typeof makeThreadResponse>;
    /** The project's name; null makes the lookup fail. Defaults to "Ops". */
    projectName?: string | null;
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
            environmentId: `env_of_${threadId}`,
          }),
        send: async (args) => {
          const call: SendCall = {
            threadId: args.threadId,
            mode: String(args.mode),
            input: args.input.map((part) => ({
              type: part.type,
              text: "text" in part ? part.text : "",
              ...("path" in part ? { path: part.path } : {}),
              ...("sourceProjectId" in part && part.sourceProjectId !== undefined
                ? { sourceProjectId: part.sourceProjectId }
                : {}),
            })),
          };
          sent.push(call);
          return options.send === undefined
            ? { ok: true, delivery: "sent", messageSequence: 1 }
            : options.send(call);
        },
      },
      projects: {
        get: async ({ projectId }: { projectId: string }) => {
          if (options.projectName === null) throw new Error("no such project");
          return { id: projectId, name: options.projectName ?? "Ops" } as never;
        },
        list: async () =>
          [
            { id: "proj_1", name: "Ops", kind: "standard" },
            { id: "proj_home", name: "Personal", kind: "personal" },
          ] as never,
      },
      environments: {
        get: async ({ environmentId }: { environmentId: string }) =>
          ({ id: environmentId, hostId: "host_1" }) as never,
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
  if (options.prefs !== undefined) {
    await harness.behavior.callRpc("setUiPrefs", { prefs: options.prefs });
  }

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
      "user_todo_reopen",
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
    expect(instructions).toContain("Write each todo for a reader with no context");
    expect(instructions).toContain("call user_todo_update on the existing todo");
    expect(instructions).toContain("open it again with user_todo_reopen");
    expect(instructions).toContain('end that reply with the line `::todo-reply{id="N"}`');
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
        atMs: expect.any(Number),
        by: "agent",
        kind: "update",
        text: "Benchmarks are in: BullMQ is 4x faster",
        revision: 2,
        messageSeq: null,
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

  it("puts no cap on a thread when the setting is 0", async () => {
    const { tool, list } = await setup({ settings: { maxOpenPerThread: 0 } });
    for (const title of ["One", "Two", "Three", "Four", "Five", "Six"]) {
      const result = await tool("user_todo_add", { ...decide, title });
      expect(result.isError).toBe(false);
    }
    const last = await tool("user_todo_add", { ...decide, title: "Seven" });
    expect(last.text).toContain("Other open todos in this thread (7 open):");
    expect(await list({ status: "all" })).toHaveLength(7);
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
        "", "---", "",
        'Choice: option 2, "BullMQ" (not your recommendation; you recommended option 1, "pg-boss")',
        "Note: Use the shared Redis cluster",
        "", "---", "",
        MARKER_ASK,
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
      `[Todo #1 answered] ask: "Name the staging domain"\n\n---\n\nAnswer: stage.example.com\n\n---\n\n${MARKER_ASK}`,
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
        "", "---", "",
        "Note: Not now",
        "", "---",
      ].join("\n"),
    );
  });
});

describe("pasted images", () => {
  const shot = (n: number) => ({
    path: `/uploads/proj_1/shot-${n}.png`,
    name: `shot-${n}.png`,
    mimeType: "image/png",
    sourceProjectId: n === 1 ? "proj_1" : null,
  });

  it("sends a note's images with its text and keeps them in the history", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);

    const noted = await rpc<Todo>("note", {
      id: 1,
      revision: 1,
      answers: [{ option: null, text: "This error again", images: [shot(1), shot(2)] }],
    });

    expect(noted.history.at(-1)).toMatchObject({
      kind: "note",
      text: "> Pick the queue backend\nThis error again",
      images: [shot(1), shot(2)],
    });
    const input = sent[0]?.input ?? [];
    expect(input.map((part) => part.type)).toEqual(["text", "localImage", "localImage"]);
    expect(input[0]?.text).toContain(
      "Answer: This error again\nImages: images 1-2 attached to this message",
    );
    // The project BB stored an upload under goes with it; none is left out.
    expect(input[1]).toMatchObject({ path: shot(1).path, sourceProjectId: "proj_1" });
    expect(input[2]).toEqual({ type: "localImage", text: "", path: shot(2).path });
  });

  it("takes images alone as an answer and numbers them by question", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", {
      type: "ask",
      title: "Settle the staging setup",
      recommendation: "Use the defaults.",
      questions: [
        { ask: "Which region?", options: [{ label: "EU" }, { label: "US" }], recommended: 1 },
        { ask: "What does the error look like?" },
      ],
    });

    const answered = await rpc<Todo>("answer", {
      id: 1,
      revision: 1,
      answers: [
        { option: 1, text: null, images: [shot(1)] },
        { option: null, text: null, images: [shot(2), shot(3)] },
      ],
    });

    expect(answered.status).toBe("answered");
    expect(answered.answers?.[1]).toEqual({
      option: null,
      optionLabel: null,
      text: null,
      images: [shot(2), shot(3)],
    });
    const text = sent[0]?.input[0]?.text ?? "";
    expect(text).toContain("  Images: image 1 attached to this message");
    expect(text).toContain("  Images: images 2-3 attached to this message");
    expect(sent[0]?.input.filter((part) => part.type === "localImage")).toHaveLength(3);
    // The agent reads it back from the list too.
    expect((await tool("user_todo_list", { status: "all" })).text).toContain(
      "Images: 2 images sent with the answer",
    );
  });

  it("refuses more images than one answer can carry", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);
    await expect(
      rpc("note", {
        id: 1,
        revision: 1,
        answers: [{ option: null, text: null, images: [1, 2, 3, 4, 5, 6, 7].map(shot) }],
      }),
    ).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it("sends the images again when a failed note is redelivered", async () => {
    let failing = true;
    const { tool, rpc, sent } = await setup({
      send: async () => {
        if (failing) throw new Error("thread is busy");
        return { ok: true, delivery: "sent", messageSequence: 4 };
      },
    });
    await tool("user_todo_add", decide);
    await rpc("note", {
      id: 1,
      revision: 1,
      answers: [{ option: null, text: null, images: [shot(1)] }],
    });

    failing = false;
    await rpc("redeliver", { id: 1 });
    expect(sent[1]?.input.map((part) => part.type)).toEqual(["text", "localImage"]);
    expect(sent[1]?.input[0]?.text).toContain("The user attached 1 image to this message.");
  });

  it("keeps an answer's images in the history when the todo is reopened", async () => {
    const { tool, rpc } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", {
      id: 1,
      revision: 1,
      answers: [{ option: 2, text: null, images: [shot(1)] }],
    });
    await tool("user_todo_reopen", { id: 1, note: "One more thing" });
    const [todo] = await rpc<{ todos: Todo[] }>("list", { status: "all" }).then((r) => r.todos);
    expect(todo?.history.find((entry) => entry.kind === "answer")).toMatchObject({
      text: "> Pick the queue backend\nBullMQ",
      images: [shot(1)],
    });
  });
});

describe("sending without closing", () => {
  it("sends the pick and note to the thread and keeps the todo open", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", decide);

    const noted = await rpc<Todo>("note", {
      id: 1,
      revision: 1,
      answers: [{ option: 1, text: "Go ahead, and tell me when it is live" }],
    });

    expect(noted).toMatchObject({
      status: "open",
      delivery: "sent",
      answers: null,
      // Sending shows the user has seen the todo.
      seenRevision: 1,
    });
    expect(noted.history).toEqual([
      {
        atMs: expect.any(Number),
        by: "user",
        kind: "note",
        text: "> Pick the queue backend\npg-boss — Go ahead, and tell me when it is live",
        revision: null,
        // Where the message sits in the thread, to open it there.
        messageSeq: 1,
      },
    ]);
    expect(sent[0]?.input[0]?.text).toBe(
      [
        '[Todo #1 note] decide: "Pick the queue backend"',
        "", "---", "",
        'Choice: option 1, "pg-boss" (your recommendation)',
        "Note: Go ahead, and tell me when it is live",
        "", "---", "",
        "The todo stays open: the user wants to follow this in the todo. Put the outcome into it with user_todo_update (they are notified), or close it with user_todo_close when nothing more is needed from them.",
        MARKER_ASK,
      ].join("\n"),
    );
    expect((await only()).status).toBe("open");
    // The agent reads what is waiting on it when it lists its todos.
    expect((await tool("user_todo_list", {})).text).toContain(
      "The user sent this and kept the todo open: pg-boss — Go ahead, and tell me when it is live",
    );
  });

  it("keeps the question a note answered after the agent changes it", async () => {
    const { tool, rpc, only } = await setup();
    await tool("user_todo_add", {
      type: "ask",
      title: "Settle the staging setup",
      recommendation: "Use the defaults.",
      questions: [
        { ask: "Which region?", options: [{ label: "EU" }, { label: "US" }], recommended: 1 },
        { ask: "Which domain?" },
      ],
    });
    await rpc("note", {
      id: 1,
      revision: 1,
      answers: [
        { option: 2, text: null },
        { option: null, text: null },
      ],
    });

    await tool("user_todo_update", {
      id: 1,
      note: "US has no capacity",
      questions: [
        { ask: "Which US zone?", options: [{ label: "East" }, { label: "West" }], recommended: 1 },
        { ask: "Which domain?" },
      ],
    });

    const todo = await only();
    expect(todo.questions[0]?.ask).toBe("Which US zone?");
    expect(todo.history.find((entry) => entry.kind === "note")?.text).toBe(
      "> Q1. Which region?\nUS",
    );
  });

  it("takes a note on some of several questions and leaves the rest alone", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", {
      type: "ask",
      title: "Settle the staging setup",
      recommendation: "Use the defaults.",
      questions: [
        { ask: "Which region?", options: [{ label: "EU" }, { label: "US" }], recommended: 1 },
        { ask: "Which domain?" },
      ],
    });

    const noted = await rpc<Todo>("note", {
      id: 1,
      revision: 1,
      answers: [
        { option: null, text: null },
        { option: null, text: "Is stage.example.com free?" },
      ],
    });

    // The history keeps the question as it was asked, set off as a quote.
    expect(noted.history.at(-1)?.text).toBe(
      "> Q2. Which domain?\nIs stage.example.com free?",
    );
    expect(sent[0]?.input[0]?.text).toContain(
      ["Q2. Which domain?", "  Answer: Is stage.example.com free?"].join("\n"),
    );
    expect(sent[0]?.input[0]?.text).not.toContain("Q1.");
    // The agent's list keeps the short form: it shows the questions already.
    expect((await tool("user_todo_list", {})).text).toContain(
      "The user sent this and kept the todo open: Q2: Is stage.example.com free?",
    );
  });

  it("refuses an empty note, a missing option and a stale revision", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);

    await expect(
      rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "  " }] }),
    ).rejects.toThrow("Pick an option or type a note to send.");
    await expect(
      rpc("note", { id: 1, revision: 1, answers: [{ option: 7, text: null }] }),
    ).rejects.toThrow("Todo #1 has no option 7.");
    await tool("user_todo_update", { id: 1, note: "raised", priority: "high" });
    await expect(
      rpc("note", { id: 1, revision: 1, answers: [{ option: 1, text: null }] }),
    ).rejects.toThrow("was updated while you were answering");
    expect(sent).toEqual([]);
  });

  it("notifies the user when the agent updates a todo", async () => {
    const { tool, rpc, pushes, only } = await setup();
    await tool("user_todo_add", decide);
    // A high or normal todo arriving is quiet by default.
    expect(pushes).toEqual([]);
    await tool("user_todo_update", { id: 1, note: "First pass", priority: "high" });
    expect(pushes).toHaveLength(1);

    await rpc("note", { id: 1, revision: 2, answers: [{ option: 1, text: null }] });
    await tool("user_todo_update", {
      id: 1,
      note: "Migrated; 2k jobs/s holds",
      points: ["Live since 10:00"],
    });

    expect(pushes).toHaveLength(2);
    expect(pushes[1]).toMatchObject({
      method: "notifications.send",
      input: {
        // The todo's own title; the text starts with the project and what happened.
        title: "Pick the queue backend",
        body: "[Ops, Updated] Migrated; 2k jobs/s holds",
        threadId: "thr_a",
      },
    });
    // The history holds both sides, in order.
    expect((await only()).history.map((entry) => [entry.by, entry.kind])).toEqual([
      ["agent", "update"],
      ["user", "note"],
      ["agent", "update"],
    ]);
  });

  it("leaves the project out of the text when it cannot be read", async () => {
    const { tool, pushes } = await setup({ projectName: null });
    await tool("user_todo_add", decide);
    await tool("user_todo_update", { id: 1, note: "First pass", priority: "high" });
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(pushes[0]).toMatchObject({ input: { body: "[Updated] First pass" } });
  });

  it("stays quiet about updates when that switch is off", async () => {
    const { tool, rpc, pushes } = await setup({ prefs: { notifyUpdate: false } });
    await tool("user_todo_add", decide);
    await rpc("note", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await tool("user_todo_update", { id: 1, note: "Done", priority: "high" });
    expect(pushes).toEqual([]);
  });

  it("keeps a note whose delivery failed, and can send it again", async () => {
    let failing = true;
    const { tool, rpc, sent } = await setup({
      send: async () => {
        if (failing) throw new Error("thread is busy");
        return { ok: true, delivery: "sent", messageSequence: 9 };
      },
    });
    await tool("user_todo_add", decide);

    const noted = await rpc<Todo>("note", {
      id: 1,
      revision: 1,
      answers: [{ option: null, text: "What does BullMQ cost?" }],
    });
    expect(noted).toMatchObject({
      status: "open",
      delivery: "failed",
      deliveryError: "thread is busy",
    });
    expect(noted.history.at(-1)).toMatchObject({ by: "user", messageSeq: null });

    failing = false;
    const resent = await rpc<Todo>("redeliver", { id: 1 });
    expect(resent).toMatchObject({ status: "open", delivery: "sent" });
    expect(resent.history.at(-1)).toMatchObject({ by: "user", messageSeq: 9 });
    expect(sent[1]?.input[0]?.text).toContain("[Todo #1 note]");
    expect(sent[1]?.input[0]?.text).toContain("What does BullMQ cost?");
  });
});

describe("the agent's chat reply", () => {
  const idle = (threadId: string, lastAssistantText: string | null) => ({
    thread: makeThreadResponse({ id: threadId }),
    lastAssistantText,
  });
  // The queue entry of a message this plugin sent, as it leaves the queue.
  const dispatched = (call: SendCall | undefined) => ({
    entry: makeQueueEntry({
      threadId: call?.threadId ?? "",
      originPluginId: "todo-queue",
      content: [{ type: "text", text: call?.input[0]?.text ?? "", mentions: [] }],
    }),
  });

  it("goes into the history of the todo the user just answered", async () => {
    const { tool, rpc, harness, only } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Done: pg-boss is wired in.\n\n```ts\nconst queue = boss();\n```"),
    );

    const todo = await only();
    expect(todo.history).toEqual([
      {
        atMs: expect.any(Number),
        by: "agent",
        kind: "reply",
        // Code blocks are left out of the excerpt.
        text: "Done: pg-boss is wired in.\n\n[block]",
        revision: null,
        messageSeq: null,
      },
    ]);
    // The user closed it before the reply came, so the reply is news.
    expect(todo.replyUnseen).toBe(true);

    // Only the first turn after the answer is the reply.
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Unrelated work"));
    expect((await only()).history).toHaveLength(1);
  });

  it("notifies the user of the reply, once per turn", async () => {
    const { tool, rpc, harness, pushes } = await setup();
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    await tool("user_todo_add", decide);
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "Cost?" }] });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "About $20 a month."));
    await flush();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      method: "notifications.send",
      input: {
        title: "Pick the queue backend",
        body: "[Ops, Reply] About $20 a month.",
        threadId: "thr_a",
      },
    });

    // The turn updates the todo and replies: the update was the notification.
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "And setup?" }] });
    await tool("user_todo_update", { id: 1, note: "Setup is an hour", points: ["One hour"] });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Updated the todo."));
    await flush();
    expect(pushes.map((push) => (push as { input: { body: string } }).input.body)).toEqual([
      "[Ops, Reply] About $20 a month.",
      "[Ops, Updated] Setup is an hour",
    ]);
  });

  it("keeps a ui block of the reply in the history, but not in the notification", async () => {
    const { tool, rpc, harness, pushes, only } = await setup();
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    await tool("user_todo_add", decide);
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "Spacing?" }] });
    const ui = '```ui\nCard("Spacing", [Metric("Gap", "48 px")])\n```';
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", `**Updated the menus.**\n\n${ui}\n\nReview passed.`),
    );
    await flush();

    expect((await only()).history.at(-1)?.text).toBe(
      `**Updated the menus.**\n\n${ui}\n\nReview passed.`,
    );
    expect(pushes[0]).toMatchObject({
      input: { body: "[Ops, Reply] Updated the menus. Review passed." },
    });
  });

  it("sends the reply when update notifications are off", async () => {
    const { tool, rpc, harness, pushes } = await setup({ prefs: { notifyUpdate: false } });
    await tool("user_todo_add", decide);
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "Cost?" }] });
    await tool("user_todo_update", { id: 1, note: "Priced it", points: ["$20 a month"] });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "About $20 a month."));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ input: { body: "[Ops, Reply] About $20 a month." } });
  });

  it("stays quiet about replies when that switch is off", async () => {
    const { tool, rpc, harness, pushes } = await setup({ prefs: { notifyReply: false } });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Done."));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pushes).toEqual([]);
  });

  it("marks an open todo as changed until the user sees the reply", async () => {
    const { tool, rpc, harness, only } = await setup();
    await tool("user_todo_add", decide);
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "Cost?" }] });

    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "About $20 a month."));

    expect(await only()).toMatchObject({ status: "open", replyUnseen: true });
    expect((await only()).history.map((entry) => entry.kind)).toEqual(["note", "reply"]);
    expect(await rpc("markSeen", { ids: [1] })).toEqual({ updated: 1 });
    expect((await only()).replyUnseen).toBe(false);
  });

  it("waits for a queued message to reach the agent before taking a reply", async () => {
    const { tool, rpc, harness, only, sent } = await setup({
      send: async () => ({ ok: true, delivery: "queued", queuedMessage: {} }),
    });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    // The turn that was running when the answer was queued ends first.
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Earlier work"));
    expect((await only()).history).toEqual([]);

    // Another plugin's queued message is not this todo's answer.
    await harness.behavior.emitThreadEvent("message.dispatched", {
      entry: makeQueueEntry({ threadId: "thr_a", originPluginId: "scheduled-send" }),
    });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Still not it"));
    expect((await only()).history).toEqual([]);

    await harness.behavior.emitThreadEvent("message.dispatched", dispatched(sent[0]));
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Wired in."));
    expect((await only()).history.map((entry) => entry.text)).toEqual(["Wired in."]);
  });

  it("gives each answer queued behind one turn its own reply", async () => {
    const { tool, rpc, harness, list, sent } = await setup({
      send: async () => ({ ok: true, delivery: "queued", queuedMessage: {} }),
    });
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await rpc("answer", { id: 2, revision: 1, answers: [{ option: 2, text: null }] });
    const replies = async () =>
      (await list({ status: "all" }))
        .sort((a, b) => a.id - b.id)
        .map((todo) => todo.history.map((entry) => entry.text));

    // The first answer goes out; the second still waits in the queue.
    await harness.behavior.emitThreadEvent("message.dispatched", dispatched(sent[0]));
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Queue is on pg-boss."));
    expect(await replies()).toEqual([["Queue is on pg-boss."], []]);

    await harness.behavior.emitThreadEvent("message.dispatched", dispatched(sent[1]));
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Cache is on Redis."));
    expect(await replies()).toEqual([["Queue is on pg-boss."], ["Cache is on Redis."]]);
  });

  it("saves a reply to the todo it names, without the marker line", async () => {
    const { tool, rpc, harness, list } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await rpc("answer", { id: 2, revision: 1, answers: [{ option: 2, text: null }] });
    const replies = async () =>
      (await list({ status: "all" }))
        .sort((a, b) => a.id - b.id)
        .map((todo) => todo.history.map((entry) => entry.text));

    // Both answers reached the agent, and its turn ends on the second one.
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Cache is on Redis.\n\n[Reply to todo #2]"),
    );
    expect(await replies()).toEqual([[], ["Cache is on Redis."]]);

    // The turn the first answer rode on is over: an unmarked turn later on
    // is not its reply.
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Unrelated work"));
    expect(await replies()).toEqual([[], ["Cache is on Redis."]]);

    // A marked reply still finds its todo, whenever it comes.
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Queue is on pg-boss.\n*[reply to todo 1]*"),
    );
    expect(await replies()).toEqual([["Queue is on pg-boss."], ["Cache is on Redis."]]);
  });

  it("saves one reply to every todo it names", async () => {
    const { tool, rpc, harness, list } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await rpc("note", { id: 2, revision: 1, answers: [{ option: null, text: "Cost?" }] });

    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Both are set up.\n[Reply to todo #1, #2]"),
    );

    const todos = await list({ status: "all" });
    expect(todos.map((todo) => todo.history.at(-1)?.text)).toEqual([
      "Both are set up.",
      "Both are set up.",
    ]);
    // The open one is flagged until the user reads the reply.
    expect(todos.find((todo) => todo.id === 2)?.replyUnseen).toBe(true);
  });

  it("ignores a marker for a todo the user sent nothing on, or of another thread", async () => {
    const { tool, rpc, harness, list } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Other" }, OTHER_THREAD);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    await rpc("answer", { id: 2, revision: 1, answers: [{ option: 1, text: null }] });
    await rpc("answer", { id: 3, revision: 1, answers: [{ option: 1, text: null }] });

    // #1 is still unanswered and #2 belongs to another thread, so the reply
    // falls back to the todo whose answer the turn carried.
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Redis it is.\n[Reply to todo #1, #2]"),
    );

    const todos = (await list({ status: "all" })).sort((a, b) => a.id - b.id);
    expect(todos.map((todo) => todo.history.map((entry) => entry.text))).toEqual([
      [],
      [],
      ["Redis it is."],
    ]);
  });

  it("does not save the same turn twice", async () => {
    const { tool, rpc, harness, only } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    const turn = idle("thr_a", 'Wired in.\n\n::todo-reply{id="1"}');

    await harness.behavior.emitThreadEvent("thread.idle", turn);
    await harness.behavior.emitThreadEvent("thread.idle", turn);

    expect((await only()).history.map((entry) => entry.text)).toEqual(["Wired in."]);
  });

  it("asks for the marker in an answer and a note, not in a dismissal", async () => {
    const { tool, rpc, sent } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });
    await tool("user_todo_add", { ...decide, title: "Pick the region" });
    await rpc("note", { id: 1, revision: 1, answers: [{ option: null, text: "Cost?" }] });
    await rpc("answer", { id: 2, revision: 1, answers: [{ option: 1, text: null }] });
    await rpc("dismiss", { id: 3, note: null });

    const lastLines = sent.map((call) => call.input[0]?.text.split("\n").at(-1));
    expect(lastLines[0]).toContain('::todo-reply{id="1"}');
    expect(lastLines[1]).toContain('::todo-reply{id="2"}');
    expect(sent[2]?.input[0]?.text).not.toContain("todo-reply");
  });

  it("leaves other threads and a dismissed todo alone", async () => {
    const { tool, rpc, harness, list } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_add", { ...decide, title: "Other" }, OTHER_THREAD);
    await rpc("dismiss", { id: 1, note: null });
    await rpc("answer", { id: 2, revision: 1, answers: [{ option: 1, text: null }] });

    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Noted, moving on."));

    const todos = await list({ status: "all" });
    expect(todos.find((todo) => todo.id === 1)?.history).toEqual([]);
    expect(todos.find((todo) => todo.id === 2)?.history).toEqual([]);
  });
});

describe("reopening", () => {
  const idle = (threadId: string, lastAssistantText: string | null) => ({
    thread: makeThreadResponse({ id: threadId }),
    lastAssistantText,
  });
  const steps = (todo: Todo) =>
    todo.history.map((entry) => [entry.by, entry.kind, entry.text]);

  it("opens an answered todo again and keeps the earlier answer in its history", async () => {
    const { tool, rpc, only, harness, pushes } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", {
      id: 1,
      revision: 1,
      answers: [{ option: 2, text: "Redis is already there" }],
    });
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "Noted, moving to BullMQ."),
    );

    const result = await tool("user_todo_reopen", {
      id: 1,
      note: "Which Redis: the shared one or a new one?",
      options: [{ label: "Shared" }, { label: "New instance" }],
      recommended: 1,
    });

    expect(result.isError).toBe(false);
    expect(result.text).toContain(
      'Reopened todo #1 [decide · normal] "Pick the queue backend" (rev 2).',
    );
    // The agent reads back what the user had said, even if it never arrived.
    expect(result.text).toContain(
      "The user's earlier answer stays in its history: BullMQ — Redis is already there",
    );
    const todo = await only();
    expect(todo).toMatchObject({
      status: "open",
      revision: 2,
      // Not seen yet: it shows as reopened until the user looks at it.
      seenRevision: 1,
      answers: null,
      closedAtMs: null,
      delivery: null,
      changeNote: "Which Redis: the shared one or a new one?",
    });
    expect(todo.questions[0]?.options.map((option) => option.label)).toEqual([
      "Shared",
      "New instance",
    ]);
    // The answer sits where it was given, before the agent's chat reply.
    expect(steps(todo)).toEqual([
      ["user", "answer", "> Pick the queue backend\nBullMQ — Redis is already there"],
      ["agent", "reply", "Noted, moving to BullMQ."],
      ["agent", "reopen", "Which Redis: the shared one or a new one?"],
    ]);
    // The user hears of the reply, then of the reopening: they had closed it.
    expect(pushes).toHaveLength(2);
    expect(pushes[0]).toMatchObject({
      input: { title: "Pick the queue backend", body: "[Ops, Reply] Noted, moving to BullMQ." },
    });
    expect(pushes[1]).toMatchObject({
      method: "notifications.send",
      input: {
        title: "Pick the queue backend",
        body: "[Ops, Reopened] Which Redis: the shared one or a new one?",
        threadId: "thr_a",
      },
    });

    // It is an ordinary open todo again.
    const again = await rpc<Todo>("answer", {
      id: 1,
      revision: 2,
      answers: [{ option: 1, text: null }],
    });
    expect(again).toMatchObject({ status: "answered", delivery: "sent" });
    expect(again.answers?.[0]).toMatchObject({ optionLabel: "Shared" });
  });

  it("opens a todo the agent withdrew, with the question as it was", async () => {
    const { tool, only } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_close", { id: 1, reason: "Solved another way" });

    const result = await tool("user_todo_reopen", {
      id: 1,
      note: "The other way failed in staging",
    });

    expect(result.isError).toBe(false);
    expect(result.text).not.toContain("earlier answer");
    const todo = await only();
    expect(todo).toMatchObject({ status: "open", closeReason: null, revision: 2 });
    expect(todo.questions[0]?.options.map((option) => option.label)).toEqual([
      "pg-boss",
      "BullMQ",
    ]);
    expect(steps(todo)).toEqual([
      ["agent", "reopen", "The other way failed in staging"],
    ]);
  });

  it("keeps every answer of a todo with several questions", async () => {
    const { tool, rpc, only } = await setup();
    const added = await tool("user_todo_add", {
      type: "ask",
      title: "Launch plan",
      recommendation: "Go on Monday with the Pro plan first.",
      questions: [
        { ask: "Which day?", options: [{ label: "Monday" }, { label: "Friday" }], recommended: 1 },
        { ask: "Who announces it?" },
      ],
    });
    expect(added.isError).toBe(false);
    await rpc("answer", {
      id: 1,
      revision: 1,
      answers: [
        { option: 1, text: null },
        { option: null, text: "Marketing" },
      ],
    });

    await tool("user_todo_reopen", { id: 1, note: "Monday is a holiday" });

    expect(steps(await only())).toEqual([
      ["user", "answer", "> Q1. Which day?\nMonday\n> Q2. Who announces it?\nMarketing"],
      ["agent", "reopen", "Monday is a holiday"],
    ]);
  });

  it("leaves a todo the user dismissed closed", async () => {
    const { tool, rpc, only } = await setup();
    await tool("user_todo_add", decide);
    await rpc("dismiss", { id: 1, note: "Not now" });

    const result = await tool("user_todo_reopen", { id: 1, note: "Still needed" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("was dismissed by the user, so it stays closed");
    expect((await only()).status).toBe("dismissed");
  });

  it("refuses an open todo, another thread's todo and a missing reason", async () => {
    const { tool, rpc, only } = await setup();
    await tool("user_todo_add", decide);

    const open = await tool("user_todo_reopen", { id: 1, note: "Again" });
    expect(open.isError).toBe(true);
    expect(open.text).toContain("is already open. Change it with user_todo_update.");

    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    const foreign = await tool("user_todo_reopen", { id: 1, note: "Again" }, OTHER_THREAD);
    expect(foreign.isError).toBe(true);
    expect(foreign.text).toContain("belongs to another thread");

    const silent = await tool("user_todo_reopen", { id: 1, note: "  " });
    expect(silent.isError).toBe(true);
    expect(silent.text).toContain("note is empty: say why you need the user on this again.");
    expect((await only()).status).toBe("answered");
  });

  it("counts a reopened todo toward the thread's cap", async () => {
    const { tool, rpc, list } = await setup({ settings: { maxOpenPerThread: 1 } });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await tool("user_todo_add", { ...decide, title: "Pick the cache" });

    const result = await tool("user_todo_reopen", { id: 1, note: "One more thing" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("this thread already has 1 open todos; the limit is 1.");
    expect(await list({ status: "open" })).toHaveLength(1);
  });

  it("tells an agent that changes a finished todo how to open it again", async () => {
    const { tool, rpc } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    const result = await tool("user_todo_update", { id: 1, note: "More", priority: "high" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("is answered, not open, so it cannot change.");
    expect(result.text).toContain("open it again with user_todo_reopen");
  });

  it("can be turned off in the settings", async () => {
    const { tool, rpc, only, harness } = await setup({ settings: { allowReopen: false } });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });

    const result = await tool("user_todo_reopen", { id: 1, note: "One more thing" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("reopening is turned off in the Todo Queue settings");
    expect((await only()).status).toBe("answered");

    // Nothing points agents at a tool that refuses.
    const update = await tool("user_todo_update", { id: 1, note: "More", priority: "high" });
    expect(update.text).toContain("Add a new todo if you still need the user.");
    expect(update.text).not.toContain("user_todo_reopen");
    const instructions =
      harness.inspection.registrations.agentTools[0]?.instructions ?? "";
    expect(instructions).not.toContain("user_todo_reopen");
  });

  it("stays quiet about a reopening when that switch is off", async () => {
    const { tool, rpc, pushes } = await setup({ prefs: { notifyReopen: false } });
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await tool("user_todo_reopen", { id: 1, note: "One more thing" });
    expect(pushes).toEqual([]);
  });
});

describe("deferring", () => {
  const NOW = Date.UTC(2026, 11, 8, 10, 0, 0);
  const HOUR = 3_600_000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sets a todo aside without telling the thread, and counts it apart", async () => {
    const { tool, rpc, sent, only } = await setup();
    await tool("user_todo_add", decide);

    const deferred = await rpc<Todo>("defer", { id: 1, untilMs: NOW + HOUR });

    expect(deferred).toMatchObject({ status: "open", deferredUntilMs: NOW + HOUR });
    expect(sent).toEqual([]);
    expect(await rpc("summary")).toMatchObject({ open: 0, deferred: 1, total: 1 });
    // The agent can see why no answer is coming yet.
    expect((await tool("user_todo_list", {})).text).toContain(
      "deferred by the user until 2026-12-08T11:00:00.000Z",
    );

    // Once the time has passed it counts as open again.
    vi.setSystemTime(NOW + HOUR + 1);
    expect(await rpc("summary")).toMatchObject({ open: 1, deferred: 0 });
    expect((await only()).deferredUntilMs).toBe(NOW + HOUR);
  });

  it("brings a todo back early", async () => {
    const { tool, rpc } = await setup();
    await tool("user_todo_add", decide);
    await rpc("defer", { id: 1, untilMs: NOW + HOUR });

    expect(await rpc<Todo>("defer", { id: 1, untilMs: null })).toMatchObject({
      deferredUntilMs: null,
    });
    expect(await rpc("summary")).toMatchObject({ open: 1, deferred: 0 });
  });

  it("refuses a past time, a time over a year away and a finished todo", async () => {
    const { tool, rpc } = await setup();
    await tool("user_todo_add", decide);

    await expect(rpc("defer", { id: 1, untilMs: NOW - 1 })).rejects.toThrow(
      "Pick a time in the future.",
    );
    await expect(
      rpc("defer", { id: 1, untilMs: NOW + 400 * 24 * HOUR }),
    ).rejects.toThrow("deferred for a year at most");
    await rpc("dismiss", { id: 1, note: null });
    await expect(rpc("defer", { id: 1, untilMs: NOW + HOUR })).rejects.toThrow(
      "not open",
    );
  });

  it("tells the user and open clients when a deferred todo is back", async () => {
    const { tool, rpc, harness, pushes } = await setup();
    await tool("user_todo_add", decide);
    await harness.behavior.runSchedule("deferred-todos");
    await rpc("defer", { id: 1, untilMs: NOW + HOUR });

    vi.setSystemTime(NOW + 30 * 60_000);
    await harness.behavior.runSchedule("deferred-todos");
    expect(pushes).toEqual([]);

    const before = harness.inspection.realtimeSignals.length;
    vi.setSystemTime(NOW + HOUR + 30_000);
    await harness.behavior.runSchedule("deferred-todos");
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      input: {
        title: "Pick the queue backend",
        body: expect.stringMatching(/^\[Ops, Back\] ./),
        threadId: "thr_a",
      },
    });
    expect(harness.inspection.realtimeSignals.length).toBe(before + 1);

    // It is announced once.
    vi.setSystemTime(NOW + HOUR + 90_000);
    await harness.behavior.runSchedule("deferred-todos");
    expect(pushes).toHaveLength(1);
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
        "", "---", "",
        "Q1. Which plan goes live first?",
        '  Choice: option 1, "Pro" (your recommendation)',
        "Q2. When do we ship?",
        '  Choice: option 1, "Tuesday" (not your recommendation; you recommended option 2, "After the audit")',
        "  Note: The audit can follow",
        "", "---", "",
        MARKER_ASK,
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
        "", "---", "",
        "Q1. Which domain?",
        "  Answer: stage.example.com",
        "Q2. Which region?",
        '  Choice: option 2, "us-east-1" (not your recommendation; you recommended option 1, "eu-west-1")',
        "", "---", "",
        MARKER_ASK,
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
    // Columns added later start empty.
    expect(store.get(3)).toMatchObject({
      history: [],
      hostId: null,
      deferredUntilMs: null,
      replyUnseen: false,
      keptUnread: [],
    });
    // The upgraded rows satisfy the same schema the app reads.
    for (const id of [1, 2, 3, 4]) {
      expect(todoSchema.safeParse(store.get(id)).success).toBe(true);
    }
    db.close();
  });
});

describe("upgrading stored history", () => {
  it("turns each change note into an agent update, in order", () => {
    const db = new Database(":memory:");
    for (const statement of MIGRATIONS.slice(0, 2)) db.exec(statement);
    db.prepare(
      `INSERT INTO todos
        (project_id, thread_id, type, priority, title, questions, history,
         revision, created_at_ms, updated_at_ms)
       VALUES ('proj_1', 'thr_a', 'ask', 'normal', 'Name it', ?, ?, 3, 1, 1)`,
    ).run(
      JSON.stringify([{ ask: null, options: [], recommended: null }]),
      JSON.stringify([
        { revision: 2, atMs: 10, note: "First change" },
        { revision: 3, atMs: 20, note: 'Second, with "quotes"' },
      ]),
    );

    for (const statement of MIGRATIONS.slice(2)) db.exec(statement);

    const todo = new TodoStore(db).get(1);
    expect(todo?.history).toEqual([
      { atMs: 10, by: "agent", kind: "update", text: "First change", revision: 2, messageSeq: null },
      {
        atMs: 20,
        by: "agent",
        kind: "update",
        text: 'Second, with "quotes"',
        revision: 3,
        messageSeq: null,
      },
    ]);
    expect(todoSchema.safeParse(todo).success).toBe(true);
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
      deferred: 0,
      done: 1,
      total: 3,
      byThread: {
        thr_a: { open: 1, urgent: 0, high: 1, deferred: 0, done: 1, total: 2 },
        thr_b: { open: 1, urgent: 1, high: 0, deferred: 0, done: 0, total: 1 },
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

  it("keeps single messages unread until the user reads them", async () => {
    const { tool, rpc, only } = await setup();
    await tool("user_todo_add", decide);
    const mark = (atMs: number, unread: boolean, newest: boolean) =>
      rpc("markMessage", { id: 1, atMs, unread, newest });

    // Reading an older message leaves the news on the todo.
    await mark(5, true, false);
    await mark(5, true, false);
    await mark(6, true, false);
    expect((await only()).keptUnread).toEqual([5, 6]);
    expect(await mark(5, false, false)).toEqual({ updated: 1 });
    expect(await only()).toMatchObject({ keptUnread: [6], seenRevision: 0 });
    // Reading the newest one leaves what was kept.
    await mark(7, false, true);
    expect(await only()).toMatchObject({ keptUnread: [6], seenRevision: 1 });
    expect(isUnseen(await only())).toBe(true);

    // Opening the todo reads everything in it.
    expect(await rpc("markSeen", { ids: [1] })).toEqual({ updated: 1 });
    expect(isUnseen(await only())).toBe(false);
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
      input: {
        title: "Prod is down",
        body: expect.stringMatching(/^\[Ops, Urgent\] ./),
        threadId: "thr_a",
      },
    });
  });

  it("tells about a high or normal todo only when that switch is on", async () => {
    const { tool, pushes } = await setup({ prefs: { notifyNew: true } });
    await tool("user_todo_add", { ...decide, priority: "high" });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      input: {
        title: "Pick the queue backend",
        body: expect.stringMatching(/^\[Ops, New\] ./),
        threadId: "thr_a",
      },
    });
  });

  it("sends nothing for a project whose notifications are off", async () => {
    const { tool, rpc, pushes, harness } = await setup();
    type Projects = { projects: { id: string; name: string; personal: boolean; on: boolean }[] };
    expect((await rpc<Projects>("projectNotify")).projects).toEqual([
      { id: "proj_1", name: "Ops", personal: false, on: true },
      { id: "proj_home", name: "Personal", personal: true, on: true },
    ]);

    const off = await rpc<Projects>("setProjectNotify", { projectId: "proj_1", on: false });
    expect(off.projects.map((project) => project.on)).toEqual([false, true]);
    expect(harness.inspection.realtimeSignals.map((signal) => signal.channel)).toContain(
      "project-notify-changed",
    );
    await tool("user_todo_add", { ...decide, priority: "urgent" });
    // The send is not awaited by the tool; give it the same chance it has
    // when the project is on.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pushes).toEqual([]);

    await rpc<Projects>("setProjectNotify", { projectId: "proj_1", on: true });
    await tool("user_todo_add", { ...decide, title: "Second", priority: "urgent" });
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(pushes[0]).toMatchObject({ input: { title: "Second" } });
  });

  it("sends no notification when the setting is off", async () => {
    const { tool, pushes } = await setup({ prefs: { notifyUrgent: false } });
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

    const reopened = await run([
      "reopen",
      "1",
      "--spec",
      JSON.stringify({ note: "Needed after all" }),
    ]);
    expect(reopened.stdout).toBe(
      'Reopened todo #1 [decide · urgent] "Pick the queue backend" (rev 3)',
    );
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

describe("a todo the user asks for from a chat message", () => {
  const request = {
    id: "req_1",
    threadId: "thr_a",
    messageSeq: 412,
    role: "assistant",
    quote: "The invoice cells add up to $6,420.\nThe PDF in Drive is the same size.",
    note: "Remind me to send it on Friday",
  };
  const RULES =
    "The user asks you to file a todo for them in the Todo Queue about a message in this thread. File it with user_todo_add and follow the todo rules: the title is the ask, your recommendation, and options where they help.";

  async function setupRequests() {
    const context = await setup();
    const provider = context.harness.inspection.registrations.mentionProviders.find(
      (candidate) => candidate.id === "todo-request",
    );
    if (provider === undefined) throw new Error("no todo-request mention provider");
    return { ...context, provider };
  }

  it("turns the request's pill into the ask the agent reads", async () => {
    const { rpc, provider } = await setupRequests();
    expect(await rpc("requestSave", request)).toEqual({ id: "req_1" });

    expect(provider.label).toBe("Todo requests");
    // The pill comes from a message's menu; it is never picked from a list.
    expect(await provider.search({ query: "inv" } as never)).toEqual([]);
    expect(await provider.resolve("req_1")).toEqual({
      context: [
        RULES,
        "The message (written by you, message 412 of this thread):",
        "> The invoice cells add up to $6,420.\n> The PDF in Drive is the same size.",
        "Their note on what the todo is for: Remind me to send it on Friday",
      ].join("\n\n"),
    });
  });

  it("says so when the user left no note, and whose message it is", async () => {
    const { rpc, provider } = await setupRequests();
    await rpc("requestSave", { ...request, role: "user", note: "  " });

    const { context } = await provider.resolve("req_1");
    expect(context).toContain("The message (written by the user, message 412 of this thread):");
    expect(context).toContain(
      "They left no note: take what the todo is for from the message and from the text they sent with this request.",
    );
    expect(context).not.toContain("Their note");
  });

  it("cuts a long message, which the agent has in its thread anyway", async () => {
    const { rpc, provider } = await setupRequests();
    await rpc("requestSave", { ...request, quote: "word ".repeat(3_000) });

    const { context } = await provider.resolve("req_1");
    expect(context).toContain("> […] (cut here; the whole message is in this thread)");
    expect(context.length).toBeLessThan(4_600);
  });

  it("asks about the selected passage alone when the user picked one", async () => {
    const { rpc, provider } = await setupRequests();
    await rpc("requestSave", {
      ...request,
      part: "selection",
      quote: "The PDF in Drive is the same size.",
      note: "",
    });

    const { context } = await provider.resolve("req_1");
    expect(context).toContain(
      "about a passage they selected in a message of this thread. The todo is about that passage only, not the rest of the message.",
    );
    expect(context).toContain(
      "The passage (from a message written by you, message 412 of this thread):\n\n> The PDF in Drive is the same size.",
    );
    expect(context).toContain("take what the todo is for from the passage");
    expect(context).not.toContain("The invoice cells");
  });

  it("lists BB's settings in groups, leaving the switches to their own sections", async () => {
    const { harness } = await setup();
    const declared = harness.inspection.registrations.settingsDescriptors as unknown as Record<
      string,
      { label: string; default?: unknown }
    >;
    const groups = Object.values(declared).map((entry) => entry.label.split(" · ")[0]);
    // Each group's settings sit together, in this order.
    expect([...new Set(groups)]).toEqual(["Agents", "Answers", "Links"]);
    expect(groups.filter((group, index) => group !== groups[index - 1])).toHaveLength(3);
    for (const key of Object.keys(UI_SWITCHES)) expect(declared[key]).toBeUndefined();
  });

  it("blocks the send when the request behind a pill is gone", async () => {
    const { provider } = await setupRequests();
    await expect(provider.resolve("req_missing")).rejects.toThrow(
      "This todo request no longer exists.",
    );
  });

  it("refuses a request without a message", async () => {
    const { rpc } = await setupRequests();
    await expect(rpc("requestSave", { ...request, quote: "   " })).rejects.toThrow();
    await expect(rpc("requestSave", { ...request, id: "no spaces" })).rejects.toThrow();
  });

  it("drops requests too old to be waiting in a draft", async () => {
    const data = new Map<string, unknown>();
    const store = new RequestStore({
      get: async <T>(key: string) => data.get(key) as T | undefined,
      set: async (key, value) => {
        data.set(key, value);
      },
      delete: async (key) => data.delete(key),
      list: async (prefix) => [...data.keys()].filter((key) => key.startsWith(prefix)),
    });
    const input = { ...request, role: "assistant" as const };
    await store.save({ ...input, id: "old" }, 0);
    await store.save({ ...input, id: "new" }, 1_000);
    data.set("todo-request:broken", { nonsense: true });
    data.set("deferrals-checked-ms", 5);

    expect(await store.collectGarbage(REQUEST_MAX_AGE_MS + 1)).toBe(2);
    expect([...data.keys()].sort()).toEqual(["deferrals-checked-ms", "todo-request:new"]);
    expect((await store.read("new"))?.quote).toBe(request.quote);
  });
});

describe("keys of the list shortcuts", () => {
  it("keeps the user's keys, drops a clash, and tells the app", async () => {
    const { rpc, harness } = await setup();
    const initial = await rpc<{ keymap: Record<string, string> }>("keymap");
    expect(initial.keymap).toMatchObject({ todoNext: "ArrowDown", note: "Alt+A" });

    const saved = await rpc<{ keymap: Record<string, string> }>("setKeymap", {
      keymap: { todoNext: "J", todoPrev: "J", send: "S", note: "" },
    });
    // todoPrev clashes with J and keeps Up; a plain S cannot send.
    expect(saved.keymap).toMatchObject({
      todoNext: "J",
      todoPrev: "ArrowUp",
      send: "Enter",
      note: "",
    });
    expect((await rpc<{ keymap: Record<string, string> }>("keymap")).keymap).toEqual(
      saved.keymap,
    );
    expect(harness.inspection.realtimeSignals.map((signal) => signal.channel)).toContain(
      "keymap-changed",
    );
  });
});

describe("switches under headings", () => {
  it("starts with every switch at its default, keeps a change, and tells the app", async () => {
    const { rpc, harness } = await setup();
    type Prefs = { prefs: Record<string, boolean> };
    const initial = await rpc<Prefs>("uiPrefs");
    expect(Object.keys(initial.prefs).sort()).toEqual(Object.keys(UI_SWITCHES).sort());
    // All on but one: a push for every new todo is opt-in.
    expect(Object.entries(initial.prefs).filter(([, on]) => !on)).toEqual([
      ["notifyNew", false],
    ]);

    await rpc<Prefs>("setUiPrefs", { prefs: { showComposerChip: false } });
    const saved = await rpc<Prefs>("setUiPrefs", { prefs: { hotkeys: false, bogus: false } });
    // An earlier change stays; an unknown name is dropped.
    expect(saved.prefs).toMatchObject({ showComposerChip: false, hotkeys: false, showHistory: true });
    expect(saved.prefs).not.toHaveProperty("bogus");
    expect((await rpc<Prefs>("uiPrefs")).prefs).toEqual(saved.prefs);
    expect(harness.inspection.realtimeSignals.map((signal) => signal.channel)).toContain(
      "ui-prefs-changed",
    );
  });
});

describe("questions about a todo", () => {
  const idle = (threadId: string, lastAssistantText: string | null) => ({
    thread: makeThreadResponse({ id: threadId }),
    lastAssistantText,
  });

  it("sends the question with its quote and saves the reply to the todo", async () => {
    const { tool, rpc, sent, harness, only } = await setup();
    await tool("user_todo_add", decide);
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 1, text: null }] });
    await harness.behavior.emitThreadEvent("thread.idle", idle("thr_a", "Wiring it in."));

    const asked = await rpc<Todo>("ask", {
      id: 1,
      text: "> Runs on the existing database\n\nWhich database exactly?",
    });

    expect(asked.status).toBe("answered");
    expect(asked.history.at(-1)).toMatchObject({
      by: "user",
      kind: "note",
      text: "> Runs on the existing database\n\nWhich database exactly?",
      messageSeq: 1,
    });
    const message = sent[1]?.input[0]?.text ?? "";
    expect(message).toMatch(/^\[Todo #1 question\] decide: /u);
    expect(message).toContain("which is answered and stays closed");
    expect(message).toContain("> Runs on the existing database\n\nWhich database exactly?");
    expect(message).toContain('::todo-reply{id="1"}');

    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", 'The main Postgres, db-1.\n\n::todo-reply{id="1"}'),
    );
    const todo = await only();
    expect(todo.status).toBe("answered");
    expect(todo.history.at(-1)).toMatchObject({
      by: "agent",
      kind: "reply",
      text: "The main Postgres, db-1.",
    });
    // The user closed it before the reply came, so the reply is news.
    expect(todo.replyUnseen).toBe(true);
  });

  it("takes the next turn as the reply when the agent leaves out the marker", async () => {
    const { tool, rpc, harness, only } = await setup();
    await tool("user_todo_add", decide);
    await tool("user_todo_close", { id: 1, reason: "Not needed" });

    await rpc("ask", { id: 1, text: "Why was it not needed?" });
    await harness.behavior.emitThreadEvent(
      "thread.idle",
      idle("thr_a", "The ops team picked one already."),
    );

    expect((await only()).history.at(-1)).toMatchObject({
      kind: "reply",
      text: "The ops team picked one already.",
    });
  });

  it("asks about an open todo without changing it", async () => {
    const { tool, rpc, sent, harness, only } = await setup();
    await tool("user_todo_add", decide);

    const asked = await rpc<Todo>("ask", { id: 1, text: "> Needs a Redis instance\n\nWhich one?" });
    expect(asked).toMatchObject({ status: "open", revision: 1 });
    const message = sent[0]?.input[0]?.text ?? "";
    expect(message).toMatch(/^\[Todo #1 question\] decide: /u);
    expect(message).toContain("still open and waits for their answer");

    await harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr_a" }),
      lastAssistantText: 'The shared one, redis-2.\n\n::todo-reply{id="1"}',
    });
    const todo = await only();
    expect(todo.history.at(-1)).toMatchObject({ kind: "reply", text: "The shared one, redis-2." });
    // On an open todo the answer is flagged as new.
    expect(todo.replyUnseen).toBe(true);
    // Asking on shows that the user has read it.
    await rpc("ask", { id: 1, text: "Is it backed up?" });
    expect((await only()).replyUnseen).toBe(false);
    // The user can still answer the revision they saw.
    await rpc("answer", { id: 1, revision: 1, answers: [{ option: 2, text: null }] });
  });

  it("refuses an empty question and records nothing for a failed send", async () => {
    let failing = false;
    const { tool, rpc, only } = await setup({
      send: async () => {
        if (failing) throw new Error("thread is busy");
        return { ok: true, delivery: "sent", messageSequence: 3 };
      },
    });
    await tool("user_todo_add", decide);

    await tool("user_todo_close", { id: 1, reason: "Done" });
    await expect(rpc("ask", { id: 1, text: "   " })).rejects.toThrow("Type a question");

    failing = true;
    await expect(rpc("ask", { id: 1, text: "Still there?" })).rejects.toThrow(
      "thread is busy",
    );
    // Nothing is recorded, and the outcome's own delivery is left alone.
    const todo = await only();
    expect(todo.history.filter((entry) => entry.by === "user")).toEqual([]);
    expect(todo.delivery).toBeNull();
  });
});
