import {
  createFakePluginHost,
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ROLE_MISSING,
  ROLE_TEXT_LIMIT,
  type Page,
  type Role,
  type Rule,
  type ThreadState,
} from "../contract";
import { register } from "../server";

const BOOKS = "p_books";
const GARDEN = "p_garden";
const EVERYONE: Rule = { roleId: null, projectId: null };
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const undo of cleanup.splice(0)) await undo();
});

function seed(root: string, name: string) {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(
    join(root, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: About ${name}\n---\nBody`,
  );
}

function setup() {
  const home = mkdtempSync(join(tmpdir(), "project-kit-"));
  const library = join(home, "plugin", "skills");
  const shared = join(home, "data", "skills");
  for (const name of ["book-index", "plant-list", "proofread"])
    seed(library, name);
  seed(shared, "map-legend");
  const host = createFakePluginHost({
    pluginId: "project-kit",
    agentSkillIds: ["book-index", "plant-list", "proofread", "map-legend"],
    sdk: {
      projects: {
        list: (async () => [
          { id: BOOKS, name: "Books" },
          { id: GARDEN, name: "Garden" },
        ]) as never,
      },
      threads: { list: (async () => []) as never },
    },
  });
  let harness = host.harness;
  const { sdk } = harness.inspection;
  register(host.bb, library, shared);
  cleanup.push(
    () => harness.lifecycle.dispose(),
    () => rmSync(home, { recursive: true, force: true }),
  );

  const rpc = <T = null>(method: string, input: unknown = {}) =>
    harness.behavior.callRpc(method, input) as Promise<T>;
  /** Runs what BB runs for a session. BB drops the answer of a callback that throws. */
  const session = async (
    id: string,
    project = BOOKS,
    extra: { sourceThreadId?: string; ticket?: unknown; role?: unknown } = {},
  ) => {
    const given = await harness.behavior
      .resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: { id, sourceThreadId: extra.sourceThreadId ?? null },
          project: { id: project },
          pluginMetadata: JSON.parse(
            JSON.stringify({ ticket: extra.ticket, role: extra.role }),
          ),
        }),
      )
      .catch(() => ({ tools: [], skills: [] as string[], instructions: null }));
    const text = harness.inspection.registrations.instructionProvider?.({
      threadId: id,
      projectId: project,
    });
    return { ...given, instructions: text ?? given.instructions };
  };
  return {
    harness: () => harness,
    sdk,
    library,
    shared,
    rpc,
    session,
    db: host.bb.storage.database(),
    page: () => rpc<Page>("page"),
    role: (name: string, text = `You are the ${name}.`) =>
      rpc<Role>("saveRole", { id: null, name, text, version: 0 }),
    give: (threadId: string | null, roleId: string | null) =>
      rpc("setThread", { threadId, roleId }),
    state: (threadId: string | null) =>
      rpc<ThreadState>("thread", { threadId }),
    /** Adds one entry to the list that is stored now. */
    rule: async (
      skill: string,
      roleId: string | null,
      projectId: string | null,
    ) => {
      const { skills } = await rpc<Page>("page");
      const shown = skills.find((s) => s.name === skill)?.rules ?? [];
      const rules = [...shown, { roleId, projectId }];
      return rpc("setRules", { skill, shown, rules });
    },
    /** Saves a list. `shown` is what the owner's page had for the skill. */
    set: (skill: string, shown: Rule[], rules: Rule[]) =>
      rpc("setRules", { skill, shown, rules }),
    /** BB asks the hook about a message. `data` is what the plugin's picker sent with it. */
    dispatch: async (id: string, data?: unknown, pluginId = "project-kit") =>
      harness.inspection.registrations.hooks["message.dispatch"]!(
        makeMessageDispatchHookContext({
          origin: "app",
          initiator: "user",
          attempt: "start-turn",
          senderThreadId: null,
          thread: { id, sourceThreadId: null, createdAt: Date.now() },
          experimental_submission:
            data === undefined ? null : { pluginId, data },
        } as never),
      ),
    async reload() {
      const next = await harness.lifecycle.reload((bb) =>
        register(bb, library, shared),
      );
      harness = next.harness;
    },
  };
}

describe("roles", () => {
  it("creates, renames, edits and deletes a role", async () => {
    const kit = setup();
    const made = await kit.role("Reviewer", "Check the work.");
    const renamed = await kit.rpc<Role>("saveRole", {
      ...{ id: made.id, version: made.version },
      name: "Checker",
      text: "Check each page.",
    });
    expect((await kit.page()).roles).toEqual([
      { ...renamed, name: "Checker", text: "Check each page.", threads: 0 },
    ]);
    await kit.reload();
    expect((await kit.page()).roles).toHaveLength(1);
    await kit.rpc("deleteRole", { id: made.id });
    expect((await kit.page()).roles).toEqual([]);
  });

  it("refuses an empty text, a text over the limit and a used name", async () => {
    const kit = setup();
    await kit.role("Reviewer", "x".repeat(ROLE_TEXT_LIMIT));
    await expect(
      kit.role("Long", "x".repeat(ROLE_TEXT_LIMIT + 1)),
    ).rejects.toThrow();
    await expect(kit.role("Empty", " \n")).rejects.toThrow();
    await expect(kit.role("reviewer")).rejects.toThrow("has this name");
    expect((await kit.page()).roles).toHaveLength(1);
  });

  it("refuses to overwrite a newer text", async () => {
    const kit = setup();
    const old = await kit.role("Reviewer");
    const input = { id: old.id, name: "Reviewer", version: old.version };
    await kit.rpc("saveRole", { ...input, text: "Newer." });
    await expect(
      kit.rpc("saveRole", { ...input, text: "Older." }),
    ).rejects.toThrow("another window");
    expect((await kit.page()).roles[0]!.text).toBe("Newer.");
  });
});

describe("the role of a thread", () => {
  it("puts the full text in the first session and adds no tool", async () => {
    const kit = setup();
    const text = "Read each line. ".repeat(600).slice(0, 9_000);
    const { id } = await kit.role("Reviewer", text);
    await kit.give("t1", id);
    const given = await kit.session("t1");
    expect(given.instructions).toBe(text);
    expect(given.tools).toEqual([]);
    expect(kit.harness().inspection.registrations.agentTools).toEqual([]);
    expect((await kit.session("t2")).instructions).toBeNull();
  });

  it("changes, renames and clears a role from the next session on", async () => {
    const kit = setup();
    const reviewer = await kit.role("Reviewer");
    const chief = await kit.role("Chief", "One.");
    await kit.give("t1", reviewer.id);
    expect((await kit.state("t1")).role?.name).toBe("Reviewer");
    await kit.give("t1", chief.id);
    expect((await kit.state("t1")).role?.name).toBe("Chief");
    expect((await kit.session("t1")).instructions).toBe("One.");
    await kit.rpc("saveRole", {
      ...{ id: chief.id, name: "Lead", text: "Two." },
      version: chief.version,
    });
    expect((await kit.state("t1")).role?.name).toBe("Lead");
    expect((await kit.session("t1")).instructions).toBe("Two.");
    await kit.give("t1", null);
    expect((await kit.state("t1")).role).toBeNull();
    expect((await kit.session("t1")).instructions).toBeNull();
  });

  it("keeps the role when the rules or the skills fail", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await kit.rule("proofread", null, null);
    await kit.give("t1", id);
    kit.db.exec("ALTER TABLE rules RENAME TO gone");
    expect(await kit.session("t1")).toMatchObject({
      instructions: "You are the Reviewer.",
      skills: [],
    });
  });

  it("says that the role is missing when it cannot be read", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await kit.give("t1", id);
    await kit.dispatch("t1");
    const signals = () => kit.harness().inspection.realtimeSignals.length;
    for (const table of ["roles", "threads"]) {
      kit.db.exec(`ALTER TABLE ${table} RENAME TO gone`);
      const before = signals();
      expect(await kit.dispatch("t1")).toEqual({ action: "proceed" });
      expect((await kit.session("t1")).instructions).toBe(ROLE_MISSING);
      expect(signals()).toBeGreaterThan(before);
      expect(await kit.state("t1")).toEqual({
        ...{ roles: [], role: null, missing: true },
      });
      // The session that started without the role still runs when the store works again.
      kit.db.exec(`ALTER TABLE gone RENAME TO ${table}`);
      expect((await kit.state("t1")).missing).toBe(true);
      expect((await kit.session("t1")).instructions).toBe(
        "You are the Reviewer.",
      );
      expect(await kit.state("t1")).toMatchObject({
        ...{ role: { name: "Reviewer" }, missing: false },
      });
    }
    kit.db.exec("ALTER TABLE roles RENAME TO gone");
    expect((await kit.session("none")).instructions).toBeNull();
    expect((await kit.session("t1")).instructions).toBe(ROLE_MISSING);
    kit.db.exec("ALTER TABLE gone RENAME TO roles");
    await kit.give("t1", null);
    expect(await kit.state("t1")).toMatchObject({ role: null, missing: false });
  });

  it("keeps a thread working when its role is deleted", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await kit.rule("proofread", id, null);
    await kit.rule("proofread", null, GARDEN);
    await kit.give("t1", id);
    await kit.session("t1");
    expect((await kit.page()).roles[0]!.threads).toBe(1);
    await kit.rpc("deleteRole", { id });
    expect((await kit.state("t1")).role).toBeNull();
    expect(await kit.session("t1")).toMatchObject({
      instructions: null,
      skills: [],
    });
    const { skills } = await kit.page();
    expect(skills.find((s) => s.name === "proofread")!.rules).toEqual([
      { roleId: null, projectId: GARDEN },
    ]);
    await expect(kit.give("t1", id)).rejects.toThrow("deleted");
  });

  it("ignores a role or a ticket that an agent wrote in its thread data", async () => {
    const kit = setup();
    const { id } = await kit.role("Chief");
    await kit.rule("proofread", id, null);
    for (const role of [id, "Chief", { id }])
      expect(
        await kit.session("t1", BOOKS, { role, ticket: role }),
      ).toMatchObject({ instructions: null, skills: [] });
    expect((await kit.state("t1")).role).toBeNull();
  });

  it("forgets a deleted thread", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await kit.give("t1", id);
    await kit.harness().behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "t1" }),
    });
    expect((await kit.page()).roles[0]!.threads).toBe(0);
  });
});

describe("a new thread", () => {
  it("has the role that was sent with its first message", async () => {
    const kit = setup();
    const reviewer = await kit.role("Reviewer");
    const chief = await kit.role("Chief");
    const sent = await Promise.all([
      kit.dispatch("t1", { roleId: reviewer.id }),
      kit.dispatch("t2", { roleId: chief.id }),
      kit.dispatch("t3"),
    ]);
    // BB can ask about the same message again.
    await kit.dispatch("t1", { roleId: reviewer.id });
    expect(sent).toEqual(Array(3).fill({ action: "proceed" }));
    const given = ["t1", "t2", "t3"].map(
      async (id) => (await kit.session(id)).instructions,
    );
    expect(await Promise.all(given)).toEqual([
      "You are the Reviewer.",
      "You are the Chief.",
      null,
    ]);
  });

  it("keeps no choice on the server for a thread that does not exist", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await expect(kit.give(null, id)).rejects.toThrow();
    await kit.dispatch("t1");
    expect((await kit.session("t1")).instructions).toBeNull();
  });

  it("lets a message without its own data pass, also when the store fails", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    kit.db.exec("ALTER TABLE threads RENAME TO gone");
    expect(await kit.dispatch("t1")).toEqual({ action: "proceed" });
    expect(await kit.dispatch("t1", { roleId: id }, "other")).toEqual({
      action: "proceed",
    });
  });

  it("stops the message when it cannot give the role", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    const chief = await kit.role("Chief");
    await kit.rpc("deleteRole", { id });
    expect(await kit.dispatch("t1", { roleId: id })).toMatchObject({
      action: "reject",
      message: expect.stringContaining("deleted"),
    });
    await expect(kit.dispatch("t1", { roleId: 7 })).rejects.toThrow();
    kit.db.exec("ALTER TABLE threads RENAME TO gone");
    await expect(kit.dispatch("t1", { roleId: chief.id })).rejects.toThrow();
  });
});

describe("Apply now", () => {
  /** A thread of BB with one fact changed, and the calls that reach BB. */
  function thread(
    change: Record<string, unknown> = {},
    tasks: unknown[] = [],
    questions: unknown[] = [],
  ) {
    const kit = setup();
    const calls: string[] = [];
    const facts = {
      ...makeThreadResponse({ id: "t1", providerId: "codex", status: "idle" }),
      ...change,
    };
    kit.sdk.stub("threads.get", (async () => facts) as never);
    kit.sdk.stub("threads.experimental_backgroundTasks.list", (async () => ({
      backgroundTasks: tasks,
    })) as never);
    kit.sdk.stub("threads.interactions.list", (async () => questions) as never);
    const step = (name: string, answer: unknown = { ok: true }) =>
      kit.sdk.stub(
        `threads.${name}` as never,
        (async () => {
          calls.push(name);
          if (answer instanceof Error) throw answer;
          return answer;
        }) as never,
      );
    step("stop", { ok: true, status: "idle" });
    step("wait");
    step("compact");
    return {
      ...{ kit, calls, step, facts },
      apply: () => kit.rpc("apply", { threadId: "t1" }),
      state: () => kit.rpc("canApply", { threadId: "t1" }),
    };
  }

  it("restarts the session, waits for the release and compacts", async () => {
    for (const providerId of ["codex", "claude-code"]) {
      const { apply, state, step, calls } = thread({ providerId });
      expect(await state()).toEqual({ supported: true, ready: true });
      await apply();
      expect(calls.splice(0)).toEqual(["stop", "compact"]);
      step("stop", { ok: true, status: "stopping" });
      await apply();
      expect(calls).toEqual(["stop", "wait", "compact"]);
    }
  });

  it.each<[string, Record<string, unknown>, unknown[]?, unknown[]?]>([
    ["runs", { status: "active" }],
    ["starts", { status: "starting" }],
    ["failed", { status: "error" }],
    ["has a queued message", { queuedMessageCount: 1 }],
    ["is archived", { archivedAt: 1 }],
    ["has a background task", {}, [{ itemId: "b1" }]],
    ["has an open question", {}, [], [{ id: "q1", status: "pending" }]],
    ["takes an answer", {}, [], [{ id: "q1", status: "resolving" }]],
  ])("does not stop a thread that %s", async (_, change, tasks, questions) => {
    const { apply, state, calls } = thread(change, tasks, questions);
    expect(await state()).toEqual({ supported: true, ready: false });
    await expect(apply()).rejects.toThrow("idle");
    expect(calls).toEqual([]);
  });

  it("does nothing on an agent that keeps its first instructions", async () => {
    const { apply, state, calls } = thread({ providerId: "acp-antigravity" });
    expect(await state()).toEqual({ supported: false, ready: true });
    await expect(apply()).rejects.toThrow("new thread");
    expect(calls).toEqual([]);
  });

  it("says that the change is not applied when a step fails, and can run again", async () => {
    for (const [name, answer, left] of [
      ["stop", new Error("Host offline."), ["stop"]],
      ["wait", new Error("Timed out."), ["stop", "wait"]],
      ["compact", new Error("Not now."), ["stop", "wait", "compact"]],
    ] as const) {
      const { apply, step, calls } = thread();
      step("stop", { ok: true, status: "stopping" });
      step(name, answer);
      await expect(apply()).rejects.toThrow(`not applied: ${answer.message}`);
      expect(calls).toEqual(left);
      for (const done of ["stop", "wait", "compact"]) step(done);
      await apply();
    }
  });
});

describe("a change of who gets a skill", () => {
  /** Threads with their provider, project and role. `busy` ones are at work. */
  async function open(
    rows: [
      id: string,
      provider: string,
      project: string,
      role?: string,
      busy?: boolean,
    ][],
  ) {
    const kit = setup();
    const stopped: string[] = [];
    const facts = rows.map(([id, providerId, projectId, , busy]) => ({
      ...makeThreadResponse({ id, providerId, projectId, status: "idle" }),
      status: busy ? "active" : "idle",
    }));
    const roles: Record<string, Role> = {};
    for (const name of new Set(rows.flatMap((r) => r[3] ?? [])))
      roles[name] = await kit.role(name);
    for (const [id, , , role] of rows)
      if (role) await kit.give(id, roles[role]!.id);
    kit.sdk.stub("threads.list", (async (args: {
      limit: number;
      offset?: number;
      archived?: boolean;
    }) => {
      expect(args.archived).toBe(false);
      const from = args.offset ?? 0;
      return facts.slice(from, from + args.limit);
    }) as never);
    kit.sdk.stub("threads.get", (async ({ threadId }: { threadId: string }) =>
      facts.find((f) => f.id === threadId)) as never);
    kit.sdk.stub("threads.experimental_backgroundTasks.list", (async () => ({
      backgroundTasks: [],
    })) as never);
    kit.sdk.stub("threads.interactions.list", (async () => []) as never);
    const stop = (fail?: string, wait?: Promise<void>) =>
      kit.sdk.stub("threads.stop", (async ({ threadId }: never) => {
        if (threadId === fail && !wait) throw new Error("Host offline.");
        if (threadId === fail) await wait;
        stopped.push(threadId);
        return { ok: true, status: "idle" };
      }) as never);
    stop();
    /** The threads that lost their session since the last look. The save has answered by then. */
    const released = () => stopped.splice(0);
    return { kit, roles, released, stop };
  }

  it("ends the idle Claude Code sessions with another set of skills, and no other", async () => {
    const { kit, roles, released } = await open([
      ["reviewer", "claude-code", BOOKS, "Reviewer"],
      ["busy", "claude-code", BOOKS, "Reviewer", true],
      ["codex", "codex", BOOKS, "Reviewer"],
      ["antigravity", "acp-antigravity", BOOKS, "Reviewer"],
      ["garden", "claude-code", GARDEN, "Reviewer"],
      ["plain", "claude-code", BOOKS],
    ]);
    const reviewer = roles.Reviewer!.id;
    await kit.rule("proofread", reviewer, BOOKS);
    expect(released()).toEqual(["reviewer"]);
    await kit.rule("proofread", reviewer, null);
    expect(released()).toEqual(["garden"]);
    const everywhere = { roleId: reviewer, projectId: null };
    const held = [{ roleId: reviewer, projectId: BOOKS }, everywhere];
    await kit.set("proofread", held, [EVERYONE]);
    expect(released()).toEqual(["plain"]);
    await kit.set("proofread", [EVERYONE], [everywhere]);
    expect(released()).toEqual(["plain"]);
    await kit.set("proofread", [everywhere], []);
    expect(released()).toEqual(["reviewer", "garden"]);
    await kit.rule("plant-list", reviewer, GARDEN);
    expect(released()).toEqual(["garden"]);
    await kit.rpc("deleteRole", { id: reviewer });
    expect(released()).toEqual(["garden"]);
  });

  it("goes on after an error of one thread, and saves the change", async () => {
    const { kit, released, stop } = await open([
      ["a", "claude-code", BOOKS],
      ["b", "claude-code", BOOKS],
    ]);
    stop("a");
    await kit.rule("proofread", null, BOOKS);
    expect(released()).toEqual(["b"]);
    expect((await kit.session("a")).skills).toEqual(["proofread"]);
    kit.sdk.stub("threads.list", (async () => {
      throw new Error("Not now.");
    }) as never);
    await kit.rule("book-index", null, BOOKS);
    expect(released()).toEqual([]);
    expect((await kit.session("a")).skills).toContain("book-index");
  });

  it("publishes the skill change only after the last stop finishes", async () => {
    const { kit } = await open([["slow", "claude-code", BOOKS]]);
    const { realtimeSignals } = kit.harness().inspection;
    let finish!: () => void;
    const pending = new Promise<void>((done) => (finish = done));
    const started = new Promise<void>((done) => {
      kit.sdk.stub("threads.stop", (async () => {
        done();
        await pending;
        return { ok: true, status: "idle" };
      }) as never);
    });
    const save = kit.rule("proofread", null, BOOKS);
    await started;
    const early = realtimeSignals.length;
    finish();
    await save;
    expect(early).toBe(0);
    expect(realtimeSignals).toHaveLength(1);
  });

  it("keeps skipped and failed stops in the plugin log", async () => {
    const { kit, stop, released } = await open([
      ["busy", "claude-code", BOOKS, undefined, true],
      ["lost", "claude-code", BOOKS],
    ]);
    stop("lost");
    expect(await kit.rule("proofread", null, BOOKS)).toBeNull();
    expect(released()).toEqual([]);
    const { logEntries, realtimeSignals } = kit.harness().inspection;
    expect(logEntries.map((line) => line.message)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Skipped.*busy/),
        expect.stringMatching(/Cannot end.*lost.*Host offline/),
      ]),
    );
    expect(realtimeSignals).toMatchObject([{ payload: null }]);
  });

  it("answers after all sessions ended, and ends them at the same time", async () => {
    const { kit, released, stop } = await open([
      ["slow", "claude-code", BOOKS],
      ["quick", "claude-code", BOOKS],
    ]);
    let go = () => {};
    stop("slow", new Promise((done) => (go = done)));
    let saved = false;
    const save = kit.rule("proofread", null, BOOKS).then(() => (saved = true));
    await new Promise((done) => setTimeout(done, 20));
    expect(released()).toEqual(["quick"]);
    expect(saved).toBe(false);
    go();
    await save;
    expect(released()).toEqual(["slow"]);
  });

  it("ends no session for a skill that BB cannot load", async () => {
    const { kit, released } = await open([["a", "claude-code", BOOKS]]);
    rmSync(join(kit.library, "proofread"), { recursive: true });
    await kit.rule("proofread", null, null);
    await kit.set("proofread", [EVERYONE], []);
    expect(released()).toEqual([]);
  });

  it("finds a thread behind the first page of the list", async () => {
    const { kit, released } = await open([
      ...Array.from(
        { length: 200 },
        (_, i) => [`other${i}`, "codex", BOOKS] as [string, string, string],
      ),
      ["last", "claude-code", BOOKS],
    ]);
    await kit.rule("proofread", null, null);
    expect(released()).toEqual(["last"]);
  });
});

describe("a fork", () => {
  it("starts with the role of its source and then keeps its own", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    const chief = await kit.role("Chief");
    await kit.give("t1", id);
    await kit.harness().behavior.emitThreadEvent("thread.created", {
      thread: makeThreadResponse({ id: "fork", sourceThreadId: "t1" }),
    });
    await kit.give("t1", chief.id);
    const source = { sourceThreadId: "t1" };
    expect((await kit.session("fork", BOOKS, source)).instructions).toBe(
      "You are the Reviewer.",
    );
    await kit.give("fork", null);
    expect((await kit.session("fork", BOOKS, source)).instructions).toBeNull();
    expect((await kit.session("missed", BOOKS, source)).instructions).toBe(
      "You are the Chief.",
    );
  });
});

it("keeps no role in a fork of a thread that had none at that time", async () => {
  const kit = setup();
  const { id } = await kit.role("Chief");
  await kit.harness().behavior.emitThreadEvent("thread.created", {
    thread: makeThreadResponse({ id: "fork", sourceThreadId: "t1" }),
  });
  await kit.give("t1", id);
  const given = await kit.session("fork", BOOKS, { sourceThreadId: "t1" });
  expect(given.instructions).toBeNull();
  expect((await kit.state("fork")).role).toBeNull();
});

it("gives a fork the role that the owner sends with its first message", async () => {
  const kit = setup();
  const reviewer = await kit.role("Reviewer");
  const chief = await kit.role("Chief");
  await kit.give("t1", reviewer.id);
  await kit.harness().behavior.emitThreadEvent("thread.created", {
    thread: makeThreadResponse({ id: "fork", sourceThreadId: "t1" }),
  });
  await kit.dispatch("fork", { roleId: chief.id });
  const given = await kit.session("fork", BOOKS, { sourceThreadId: "t1" });
  expect(given.instructions).toBe("You are the Chief.");
});

describe("a child thread", () => {
  const lead = { threadId: "lead", projectId: BOOKS };

  it("has its role in a first session that starts during the command", async () => {
    const kit = setup();
    await kit.role("Reviewer");
    let first: unknown;
    let copied: unknown;
    let sent: Record<string, unknown> = {};
    kit.sdk.stub("threads.spawn", (async (args: Record<string, never>) => {
      sent = args;
      first = await kit.session("child", BOOKS, args.pluginMetadata);
      copied = await kit.session("sibling", BOOKS, args.pluginMetadata);
      return { id: "child" };
    }) as never);
    const run = await kit
      .harness()
      .behavior.runCli(
        [
          "start",
          "--role",
          "reviewer",
          "--prompt",
          "Check it",
          "--model",
          "m1",
        ],
        lead,
      );
    expect(run).toMatchObject({ exitCode: 0, stderr: "" });
    expect(run.stdout).toContain("child");
    expect(first).toMatchObject({ instructions: "You are the Reviewer." });
    expect(copied).toMatchObject({ instructions: null });
    expect(sent).toMatchObject({
      projectId: BOOKS,
      prompt: "Check it",
      parentThreadId: "lead",
      senderThreadId: "lead",
      model: "m1",
    });
    expect((await kit.state("child")).role?.name).toBe("Reviewer");
    const copy = await kit.session("other", BOOKS, sent.pluginMetadata!);
    expect(copy.instructions).toBeNull();
  });

  it("has its role when BB queues the first message", async () => {
    const kit = setup();
    await kit.role("Reviewer");
    kit.sdk.stub("threads.spawn", (async () => ({ id: "child" })) as never);
    await kit
      .harness()
      .behavior.runCli(["start", "--role", "Reviewer", "--prompt", "x"], lead);
    await kit.reload();
    expect((await kit.session("child")).instructions).toBe(
      "You are the Reviewer.",
    );
  });

  it("reports the role that the child has after the start", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    const chief = await kit.role("Chief");
    const run = async (during: () => Promise<unknown>) => {
      kit.sdk.stub("threads.spawn", (async () => {
        await during();
        return { id: "child" };
      }) as never);
      return kit
        .harness()
        .behavior.runCli(
          ["start", "--role", "Reviewer", "--prompt", "x"],
          lead,
        );
    };
    const changed = await run(() => kit.give("child", chief.id));
    expect(changed).toMatchObject({ exitCode: 0 });
    expect(changed.stdout).toContain("Role: Chief");
    await kit.give("child", null);
    const cleared = await run(async () => {});
    expect(cleared.exitCode).not.toBe(0);
    await kit.harness().behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "child" }),
    });
    const deleted = await run(() => kit.rpc("deleteRole", { id }));
    expect(deleted.exitCode).not.toBe(0);
    expect(deleted.stdout).not.toContain("Role:");
    expect(deleted.stderr).toMatch(/child.*no role/);
  });

  it("starts nothing for an unknown role or outside a thread", async () => {
    const kit = setup();
    await kit.role("Reviewer");
    const { runCli } = kit.harness().behavior;
    const wrong = await runCli(
      ["start", "--role", "Boss", "--prompt", "x"],
      lead,
    );
    expect(wrong.exitCode).not.toBe(0);
    expect(wrong.stderr).toContain("Reviewer");
    const outside = ["start", "--role", "Reviewer", "--prompt", "x"];
    expect((await runCli(outside, {})).exitCode).not.toBe(0);
    expect(kit.sdk.callsTo("threads.spawn")).toEqual([]);
  });

  it("offers agents one command, which cannot change a role or a thread", () => {
    const kit = setup();
    const { cli } = kit.harness().inspection.registrations;
    expect(cli!.commands.map((c) => c.name)).toEqual(["start"]);
  });
});

describe("skills", () => {
  it("applies each kind of rule in two projects", async () => {
    const kit = setup();
    const reviewer = await kit.role("Reviewer");
    const chief = await kit.role("Chief");
    await kit.give("reviewer", reviewer.id);
    await kit.give("chief", chief.id);
    const seen = async () => {
      const out: Record<string, boolean[]> = {};
      for (const thread of ["reviewer", "chief", "none"])
        out[thread] = [
          (await kit.session(thread, BOOKS)).skills.includes("proofread"),
          (await kit.session(thread, GARDEN)).skills.includes("proofread"),
        ];
      return out;
    };
    const cases: [string | null, string | null, Record<string, boolean[]>][] = [
      [
        reviewer.id,
        null,
        { reviewer: [true, true], chief: [false, false], none: [false, false] },
      ],
      [
        null,
        BOOKS,
        { reviewer: [true, false], chief: [true, false], none: [true, false] },
      ],
      [
        chief.id,
        GARDEN,
        {
          reviewer: [false, false],
          chief: [false, true],
          none: [false, false],
        },
      ],
      [
        null,
        null,
        { reviewer: [true, true], chief: [true, true], none: [true, true] },
      ],
    ];
    const none = [false, false];
    expect(await seen()).toEqual({ reviewer: none, chief: none, none });
    for (const [roleId, projectId, expected] of cases) {
      await kit.rule("proofread", roleId, projectId);
      expect(await seen()).toEqual(expected);
      await kit.set("proofread", [{ roleId, projectId }], []);
    }
    await kit.rule("proofread", reviewer.id, null);
    await kit.rule("proofread", chief.id, GARDEN);
    await kit.rule("proofread", chief.id, GARDEN);
    expect(await seen()).toEqual({
      reviewer: [true, true],
      chief: [false, true],
      none,
    });
    expect((await kit.session("chief", GARDEN)).skills).toEqual(["proofread"]);
  });

  it("changes everyone into a list and back in one step each", async () => {
    const kit = setup();
    const { id } = await kit.role("Chief");
    await kit.give("chief", id);
    const chief = { roleId: id, projectId: null };
    await kit.set("proofread", [], [EVERYONE]);
    await kit.set("proofread", [EVERYONE], [chief]);
    expect((await kit.session("chief")).skills).toEqual(["proofread"]);
    expect((await kit.session("none")).skills).toEqual([]);
    await kit.set("proofread", [chief], [EVERYONE]);
    expect((await kit.session("none")).skills).toEqual(["proofread"]);
    await expect(
      kit.set("proofread", [EVERYONE], [EVERYONE, chief]),
    ).rejects.toThrow();
  });

  it("refuses a change from a page that shows an old list", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    const reviewer = { roleId: id, projectId: BOOKS };
    const garden = { roleId: null, projectId: GARDEN };
    const list = async () =>
      (await kit.page()).skills.find((s) => s.name === "proofread")!.rules;
    await kit.set("proofread", [], [EVERYONE]);
    await kit.set("proofread", [EVERYONE], [reviewer]);
    // Another window still shows "everyone" and removes it.
    const old = kit.set("proofread", [EVERYONE], []);
    await expect(old).rejects.toThrow("changed in another window");
    expect(await list()).toEqual([reviewer]);
    await kit.set("proofread", [reviewer], [reviewer, garden]);
    // The question "give it to everyone?" named the list without the garden.
    const short = kit.set("proofread", [reviewer], [EVERYONE]);
    await expect(short).rejects.toThrow("changed in another window");
    expect(await list()).toEqual([reviewer, garden]);
  });

  it("can change an old list that also has everyone", async () => {
    const kit = setup();
    const { id } = await kit.role("Chief");
    // The version before this one could store both kinds for one skill.
    const add = kit.db.prepare("INSERT INTO rules VALUES ('proofread', ?, '')");
    for (const role of ["", id]) add.run(role);
    expect((await kit.session("t1")).skills).toEqual(["proofread"]);
    const row = (await kit.page()).skills.find((s) => s.name === "proofread")!;
    expect(row.rules).toHaveLength(2);
    await kit.set("proofread", row.rules, []);
    expect((await kit.session("t1")).skills).toEqual([]);
  });

  it("follows the role of the thread and survives a reload", async () => {
    const kit = setup();
    const { id } = await kit.role("Reviewer");
    await kit.rule("proofread", id, null);
    await kit.give("t1", id);
    await kit.reload();
    expect((await kit.session("t1")).skills).toEqual(["proofread"]);
    await kit.give("t1", null);
    expect((await kit.session("t1")).skills).toEqual([]);
  });

  it("leaves out a skill that BB cannot load, so the others stay", async () => {
    const kit = setup();
    await kit.rule("proofread", null, null);
    await kit.rule("book-index", null, null);
    writeFileSync(join(kit.library, "proofread", "SKILL.md"), "No frontmatter");
    expect((await kit.session("t1")).skills).toEqual(["book-index"]);
    rmSync(join(kit.library, "proofread"), { recursive: true });
    expect((await kit.session("t1")).skills).toEqual(["book-index"]);
    const row = (await kit.page()).skills.find((s) => s.name === "proofread")!;
    expect(row.problem).toBe("SKILL.md is missing.");
  });

  it("lists shared skills apart from the skills with rules", async () => {
    const kit = setup();
    seed(kit.shared, "proofread");
    const page = await kit.page();
    expect(page.shared).toEqual([
      { name: "map-legend", description: "About map-legend" },
    ]);
    expect(page.skills.map((s) => [s.name, s.shared])).toEqual([
      ["book-index", false],
      ["plant-list", false],
      ["proofread", true],
    ]);
  });

  it("says that a shared copy reaches every thread only when BB can load it", async () => {
    const kit = setup();
    for (const name of ["map-legend", "proofread"]) {
      seed(kit.shared, name);
      writeFileSync(join(kit.shared, name, "SKILL.md"), "No frontmatter");
    }
    const page = await kit.page();
    expect(page.shared).toEqual([]);
    expect(page.skills.map((s) => s.shared)).toEqual([false, false, false]);
  });

  it("reads a linked repository, and rules set before the switch hold", async () => {
    const kit = setup();
    const repository = join(kit.library, "..", "..", "skills-repository");
    seed(repository, "map-legend");
    mkdirSync(join(repository, ".git"));
    rmSync(kit.library, { recursive: true });
    symlinkSync(repository, kit.library);
    const both = await kit.page();
    expect(both.skills).toMatchObject([
      { name: "map-legend", rules: [], shared: true },
    ]);
    await kit.rule("map-legend", null, GARDEN);
    renameSync(kit.shared, `${kit.shared}-off`);
    expect(await kit.page()).toMatchObject({
      shared: [],
      skills: [{ name: "map-legend", shared: false }],
    });
    expect((await kit.session("t1", GARDEN)).skills).toEqual(["map-legend"]);
    expect((await kit.session("t1", BOOKS)).skills).toEqual([]);
  });
});
