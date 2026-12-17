// Todo Queue — backend entry.
//
// Agents file todos for the user with five native tools; the user answers
// them in the app. This file only wires BB's surfaces (settings, storage,
// tools, RPC, CLI, events) to the rules in server/service.ts.
import {
  PluginCliError,
  cliCommand,
  defineCli,
  experimental_PluginRpcRefusal,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { rpcContract } from "./server/contract";
import {
  formatTodoBlock,
  formatTodoLine,
  formatTodoList,
} from "./server/format";
import {
  TodoError,
  TodoService,
  type CallerThread,
  type ServicePolicy,
} from "./server/service";
import { RequestStore, formatTodoRequest } from "./server/requests";
import { MIGRATIONS, TodoStore } from "./server/store";
import { TODO_REQUEST_PROVIDER } from "./shared/request";
import { readUiPrefs, type StoredUiPrefs } from "./shared/ui-settings";
import { readKeymap, storeKeymap, type StoredKeymap } from "./shared/keymap";

/** Where the user's keys for the list shortcuts are kept. */
const KEYMAP_KEY = "keymap";
const UI_PREFS_KEY = "uiPrefs";
/** The ids of the projects whose todos send no notifications. */
const MUTED_PROJECTS_KEY = "mutedProjects";
import {
  BREVITY_LEVELS,
  BREVITY_PRESETS,
  MAX_OPTIONS,
  MAX_POINTS,
  MAX_QUESTIONS,
  STATUS_SCOPES,
  TODOS_CHANGED,
  KEYMAP_CHANGED,
  UI_PREFS_CHANGED,
  PROJECT_NOTIFY_CHANGED,
  singleLine,
  todoDraftSchema,
  todoPatchSchema,
  type Delivery,
  type Todo,
} from "./shared/model";

function readMuted(stored: unknown): string[] {
  return Array.isArray(stored)
    ? stored.filter((id): id is string => typeof id === "string")
    : [];
}

const DELIVERY_MODES = ["auto", "steer-if-active", "queue-if-active"] as const;

const agentInstructions = (allowReopen: boolean) => [
  `The user's todo queue (user_todo_add, user_todo_update, user_todo_close, ${allowReopen ? "user_todo_reopen, " : ""}user_todo_list) is the only way to ask the user for anything: an answer, a decision, a review, an approval, an action only they can take, or an FYI. The user sees each todo in this thread's Todos tab and on one Todos page for all threads. Their answer arrives in this thread as a message.`,
  "- Ask only through a todo. Do not put a question, a choice or a request for approval in chat text, in a question tool such as AskUserQuestion, or in UI controls (forms, buttons, pick lists). Use UI blocks and other plugins only to show things. In chat, say in one line that you filed the todo.",
  `- One todo per topic. Related questions on the same task go in one todo as \`questions\` (up to ${MAX_QUESTIONS}), each with its own options and recommended one; the title then names the topic. Unrelated asks get separate todos.`,
  "- When new information arrives, call user_todo_update on the existing todo. Never add a second todo or send a follow-up message for the same topic. Close a todo you no longer need with user_todo_close. If the user answers in chat instead, act on that and close the todo.",
  ...(allowReopen
    ? [
        "- When a finished todo needs the user again on the same topic (their answer leaves something you cannot act on, or what they reviewed has changed), open it again with user_todo_reopen: a one-line reason and the question you now need answered. Never reopen to thank, confirm or report. A todo the user dismissed stays closed.",
      ]
    : []),
  "- Write it as a pyramid: the title is the ask, the recommendation is your answer in one sentence, then up to 3 supporting points. Points and options must not overlap and must leave no gap (MECE).",
  "- Always recommend: mark the option you would pick, for every question.",
  "- Priority: urgent only when work has stopped and cannot wait (it notifies the user), high when it is needed today, normal otherwise.",
  "- Keep it short. Every field has a hard length limit, and an over-long todo is rejected with the exact overages. Use `details` only when the user needs a diagram, table, UI card or references to answer.",
  "- Make every reference checkable, in `details`: an issue, PR, doc or dashboard as a Markdown link; a file as its absolute path (it becomes a link; cite a file, not a folder); another thread by its id.",
  "- `[Todo #N note]` means the user sent a pick or a note and kept the todo open: act on it, then put the outcome into the same todo with user_todo_update. `[Todo #N question]` is the user asking about a todo, often quoting part of it: answer in chat.",
  "- When you reply in chat to a `[Todo #N answered]`, `[Todo #N note]` or `[Todo #N question]` message, end that reply with the line `::todo-reply{id=\"N\"}`, alone on its line after a blank line (for several todos: `::todo-reply{id=\"3,5\"}`). The reply is then saved to that todo's history, and the line shows the user a link to the todo. Use the line only on a reply to something the user sent from a todo.",
  "- Never ask for a password, key or token in a todo: an answer is stored and sent to the thread as plain text. Request secrets with the secrets plugin.",
  "- After filing a todo, carry on with any work that does not depend on the answer.",
].join("\n");

/** A select setting arrives as a plain string; narrow it to its options. */
function oneOf<const T extends string>(
  value: string,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

function toolError(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/** Run a tool body, turning an expected refusal into a tool error result. */
async function runTool(body: () => Promise<string>) {
  try {
    return await body();
  } catch (cause) {
    if (cause instanceof TodoError) return toolError(cause.message);
    throw cause;
  }
}

/** Run an RPC body, turning an expected refusal into a typed RPC refusal. */
async function runRpc<T>(body: () => T | Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (cause) {
    if (cause instanceof TodoError) {
      throw new experimental_PluginRpcRefusal({
        code: cause.code,
        message: cause.message,
      });
    }
    throw cause;
  }
}

function describeLimits(policy: ServicePolicy): string {
  const { limits } = policy;
  return [
    `Limits (characters): title ${limits.title}, recommendation ${limits.recommendation}, each point ${limits.point} (max ${MAX_POINTS} points), option label ${limits.optionLabel}, option detail ${limits.optionDetail} (max ${MAX_OPTIONS} options), each question ${limits.title} (max ${MAX_QUESTIONS} questions)`,
    policy.allowDetails ? `, details ${limits.details}` : ", details off",
    `, update note ${limits.note}.`,
    policy.maxOpenPerThread > 0
      ? ` At most ${policy.maxOpenPerThread} open todos per thread.`
      : "",
  ].join("");
}

export default async function plugin(bb: BbPluginApi) {
  // BB lists plugin settings in this order and without headings, so each
  // label starts with its group: what agents may write, how answers travel,
  // then links. The switches for notifications, screens and menus are kept
  // apart, under headed sections the app draws.
  const settings = bb.settings.define({
    brevity: {
      type: "select",
      label: "Agents · Brevity",
      description:
        "How long a todo's fields may be. Agents get a todo rejected when a field runs over.",
      options: [...BREVITY_LEVELS],
      experimental_optionLabels: {
        tight: "Tight (title 60, recommendation 120)",
        standard: "Standard (title 80, recommendation 160)",
        roomy: "Roomy (title 120, recommendation 240)",
      },
      default: "standard",
    },
    maxOpenPerThread: {
      type: "number",
      label: "Agents · Open todos per thread",
      description:
        "At this many open todos a thread must update or close one before it can add another. 0: no limit.",
      experimental_schema: z.number().int().min(0),
      default: 5,
    },
    allowDetails: {
      type: "boolean",
      label: "Agents · Allow a details section",
      description:
        "Lets a todo carry extra Markdown (diagrams, UI cards) folded under it.",
      default: true,
    },
    allowReopen: {
      type: "boolean",
      label: "Agents · Let agents reopen todos",
      description:
        "An agent can open a todo again after you answered it, or after it withdrew it, when it needs you on the same topic once more. Off: it has to add a new todo. A todo you dismissed is never reopened.",
      default: true,
    },
    deliveryMode: {
      type: "select",
      label: "Answers · Delivery to a busy thread",
      description:
        "How an answer reaches a thread whose agent is mid-turn. An idle thread always starts a turn.",
      options: [...DELIVERY_MODES],
      experimental_optionLabels: {
        auto: "Automatic (the thread's default)",
        "steer-if-active": "Steer the running turn",
        "queue-if-active": "Queue behind the running turn",
      },
      default: "auto",
    },
    referenceLinks: {
      type: "string",
      label: "Links · Reference links",
      description:
        "Turns issue and task keys in a todo into links. One rule per line: a key prefix, =, and a URL with {key} where the key goes. Example: M=https://linear.app/acme/issue/{key}",
      experimental_multiline: true,
      default: "",
    },
  });

  async function readPolicy(): Promise<ServicePolicy> {
    const values = await settings.get();
    const prefs = readUiPrefs(await bb.storage.kv.get<StoredUiPrefs>(UI_PREFS_KEY));
    return {
      limits: BREVITY_PRESETS[oneOf(values.brevity, BREVITY_LEVELS, "standard")],
      allowDetails: values.allowDetails,
      maxOpenPerThread: values.maxOpenPerThread,
      notify: {
        urgent: prefs.notifyUrgent,
        created: prefs.notifyNew,
        updated: prefs.notifyUpdate,
        reopened: prefs.notifyReopen,
        replied: prefs.notifyReply,
        mutedProjects: readMuted(await bb.storage.kv.get<unknown>(MUTED_PROJECTS_KEY)),
      },
      allowReopen: values.allowReopen,
    };
  }

  /** Every project in BB's order, with its notification switch. */
  async function listProjectNotify() {
    const muted = new Set(readMuted(await bb.storage.kv.get<unknown>(MUTED_PROJECTS_KEY)));
    const projects = await bb.sdk.projects.list({ includePersonal: true });
    return projects.map((project) => ({
      id: project.id,
      name: project.name,
      personal: project.kind === "personal",
      on: !muted.has(project.id),
    }));
  }

  const requests = new RequestStore(bb.storage.kv);
  void requests
    .collectGarbage(Date.now())
    .catch((cause: unknown) => bb.log.warn(`todo request cleanup failed: ${String(cause)}`));
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  const store = new TodoStore(db);

  const service = new TodoService({
    store,
    policy: readPolicy,
    async threadTitle(threadId) {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        const title = typeof thread.title === "string" ? thread.title.trim() : "";
        return title === "" ? null : title;
      } catch {
        // The thread id alone is enough to link back to it.
        return null;
      }
    },
    async projectName(projectId) {
      try {
        const project = await bb.sdk.projects.get({ projectId });
        const name = project.name.trim();
        return name === "" ? null : name;
      } catch {
        // The notification still says what happened, without the project.
        return null;
      }
    },
    async threadHost(threadId) {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        if (thread.environmentId === null) return null;
        const environment = await bb.sdk.environments.get({
          environmentId: thread.environmentId,
        });
        return environment.hostId;
      } catch {
        // Without it the files a todo cites are shown as text, not links.
        return null;
      }
    },
    async sendToThread(threadId, text, images) {
      const { deliveryMode } = await settings.get();
      const result = await bb.sdk.threads.send({
        threadId,
        mode: oneOf(deliveryMode, DELIVERY_MODES, "auto"),
        input: [
          { type: "text", text, mentions: [] },
          // Pasted images go as BB's own composer sends its uploads.
          ...images.map((image) => ({
            type: "localImage" as const,
            path: image.path,
            ...(image.sourceProjectId === null
              ? {}
              : { sourceProjectId: image.sourceProjectId }),
          })),
        ],
      });
      return {
        delivery: result.delivery,
        messageSeq: result.delivery === "sent" ? result.messageSequence : null,
      };
    },
    async notify(notification) {
      await bb.sdk.plugins.callRpc({
        pluginId: "push-notifications",
        method: "notifications.send",
        input: notification,
        outputSchema: z.unknown(),
      });
    },
    async threadState(threadId) {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        if (thread.deletedAt !== null) return "deleted";
        return thread.archivedAt !== null ? "archived" : "active";
      } catch {
        return null;
      }
    },
    changed: () => bb.realtime.publish(TODOS_CHANGED, {}),
    now: () => Date.now(),
    warn: (message) => bb.log.warn(message),
  });

  // Thread events are not replayed for the time the plugin was unloaded, so
  // catch up once, the first time a client reads the queue.
  let reconciled = false;
  function reconcileOnce(): void {
    if (reconciled) return;
    reconciled = true;
    service.reconcile().catch((cause: unknown) => {
      bb.log.warn(
        `reconcile failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    });
  }

  bb.events.on("thread.archived", ({ thread }) => {
    service.threadArchived(thread.id, true);
  });
  bb.events.on("thread.unarchived", ({ thread }) => {
    service.threadArchived(thread.id, false);
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    service.threadDeleted(thread.id);
  });
  // After the user sends an answer or a note from a todo, the agent's reply
  // goes into the todo's history: the turn that names the todo with a reply
  // marker, or else the next turn to finish after the message went out.
  bb.events.on("message.dispatched", ({ entry }) => {
    if (entry.originPluginId !== bb.pluginId) return;
    const text = entry.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    service.messageDispatched(entry.threadId, text);
  });
  bb.events.on("thread.idle", ({ thread, lastAssistantText }) => {
    service.agentReplied(thread.id, lastAssistantText);
  });

  // Deferred todos come back on their own: the open list hides them by time,
  // and this check tells open clients and the user when one is due again.
  const DEFERRALS_CHECKED_KEY = "deferrals-checked-ms";
  bb.background.schedule("deferred-todos", "* * * * *", async () => {
    const nowMs = Date.now();
    const checkedMs =
      (await bb.storage.kv.get<number>(DEFERRALS_CHECKED_KEY)) ?? nowMs;
    await bb.storage.kv.set(DEFERRALS_CHECKED_KEY, nowMs);
    await service.wakeDeferred(checkedMs);
  });

  // Agent tools ---------------------------------------------------------------

  const policyAtLoad = await readPolicy();
  const limitsText = describeLimits(policyAtLoad);

  bb.agents.registerTool({
    name: "user_todo_add",
    description: `Add one todo to the user's queue for this thread: something you need them to answer, decide, review, approve, do, or read. Structured and brief: the ask, your recommended answer, up to ${MAX_POINTS} supporting points, and options with the one you recommend. Several related questions on one topic go in one todo as \`questions\`. If an open todo already covers the topic, call user_todo_update instead. ${limitsText}`,
    instructions: agentInstructions(policyAtLoad.allowReopen),
    presentation: {
      label: {
        pending: "Adding a todo for the user",
        completed: "Added a todo for the user",
      },
      icon: { glyph: "ListTodo" },
    },
    parameters: todoDraftSchema,
    execute: (draft, { threadId, projectId }) =>
      runTool(async () => {
        const { todo, open, maxOpen } = await service.add(
          { threadId, projectId },
          draft,
        );
        const others = open.filter((other) => other.id !== todo.id);
        return [
          `Added todo ${formatTodoLine(todo)}.`,
          "The user's answer will arrive in this thread as a message.",
          `When new information changes it, call user_todo_update with id ${todo.id}; do not add another todo for the same topic.`,
          ...(others.length === 0
            ? []
            : [
                maxOpen > 0
                  ? `Other open todos in this thread (${open.length} of ${maxOpen} allowed):`
                  : `Other open todos in this thread (${open.length} open):`,
                ...others.map((other) => `  ${formatTodoLine(other)}`),
              ]),
        ].join("\n");
      }),
  });

  bb.agents.registerTool({
    name: "user_todo_update",
    description: `Change one of this thread's open todos in place when new information arrives: pass its id, a one-line note on what changed, and only the fields to replace. A new options list needs \`recommended\` again; \`questions\` replaces every question. The user sees the todo marked as updated with your note. ${limitsText}`,
    presentation: {
      label: {
        pending: "Updating a todo for the user",
        completed: "Updated a todo for the user",
      },
      icon: { glyph: "ListTodo" },
    },
    parameters: todoPatchSchema
      .extend({
        id: z.number().int().positive().describe("The todo's id."),
      })
      .strict(),
    execute: ({ id, ...patch }, { threadId, projectId }) =>
      runTool(async () => {
        const todo = await service.update({ threadId, projectId }, id, patch);
        return `Updated todo ${formatTodoLine(todo)}.`;
      }),
  });

  bb.agents.registerTool({
    name: "user_todo_close",
    description:
      "Withdraw one of this thread's open todos that you no longer need the user for, with a one-line reason. It moves to the user's finished list. Do not use this to record the user's answer; answered todos close themselves.",
    presentation: {
      label: {
        pending: "Closing a todo for the user",
        completed: "Closed a todo for the user",
      },
      icon: { glyph: "ListTodo" },
    },
    parameters: z
      .object({
        id: z.number().int().positive().describe("The todo's id."),
        reason: z
          .string()
          .max(2000)
          .describe("One line: why the user no longer needs to act."),
      })
      .strict(),
    execute: ({ id, reason }, { threadId, projectId }) =>
      runTool(async () => {
        const todo = await service.withdraw({ threadId, projectId }, id, reason);
        return `Closed todo ${formatTodoLine(todo)}.`;
      }),
  });

  bb.agents.registerTool({
    name: "user_todo_reopen",
    description: `Open one of this thread's finished todos again when you need the user on the same topic once more: their answer leaves something you cannot act on, or what they reviewed has changed. Works on a todo the user answered or you withdrew; a todo the user dismissed stays closed. Pass its id, a one-line note on why, and the fields to replace, usually the question and options you now need answered. The earlier answer stays in the todo's history. Do not reopen to thank, confirm or report progress; for another topic add a new todo. The user can turn reopening off in the settings. ${limitsText}`,
    presentation: {
      label: {
        pending: "Reopening a todo for the user",
        completed: "Reopened a todo for the user",
      },
      icon: { glyph: "ListTodo" },
    },
    parameters: todoPatchSchema
      .extend({
        id: z.number().int().positive().describe("The todo's id."),
      })
      .strict(),
    execute: ({ id, ...patch }, { threadId, projectId }) =>
      runTool(async () => {
        const { todo, earlierAnswer } = await service.reopen(
          { threadId, projectId },
          id,
          patch,
        );
        return [
          `Reopened todo ${formatTodoLine(todo)}.`,
          ...(earlierAnswer === null
            ? []
            : [
                `The user's earlier answer stays in its history: ${singleLine(earlierAnswer)}`,
              ]),
          "Their new answer will arrive in this thread as a message.",
        ].join("\n");
      }),
  });

  bb.agents.registerTool({
    name: "user_todo_list",
    description:
      "List this thread's todos for the user, with ids, options and any answer the user gave. Use it to find the todo to update, or to read an answer again.",
    presentation: {
      label: {
        pending: "Reading the user's todos",
        completed: "Read the user's todos",
      },
      icon: { glyph: "ListTodo" },
      suppress: true,
    },
    parameters: z
      .object({
        status: z
          .enum(STATUS_SCOPES)
          .optional()
          .describe(
            "open (default) = waiting on the user, done = answered, dismissed or withdrawn, all = both.",
          ),
      })
      .strict(),
    execute: ({ status }, { threadId }) =>
      runTool(async () => {
        const scope = status ?? "open";
        const { todos } = service.list({ threadId, status: scope });
        return formatTodoList(
          todos,
          scope === "open"
            ? "This thread has no open todos."
            : "This thread has no such todos.",
          Date.now(),
        );
      }),
  });

  // Frontend RPC ---------------------------------------------------------------

  bb.rpc.register(rpcContract, {
    list: (input) =>
      runRpc(() => {
        reconcileOnce();
        return service.list(input);
      }),
    summary: () =>
      runRpc(() => {
        reconcileOnce();
        return service.summary();
      }),
    answer: (input) => runRpc(() => service.answer(input)),
    note: (input) => runRpc(() => service.note(input)),
    ask: (input) => runRpc(() => service.ask(input)),
    defer: (input) => runRpc(() => service.defer(input)),
    dismiss: (input) => runRpc(() => service.dismiss(input)),
    redeliver: ({ id }) => runRpc(() => service.redeliver(id)),
    markSeen: ({ ids }) =>
      runRpc(() => ({ updated: service.markSeen(ids) })),
    requestSave: async (input) => {
      const saved = await requests.save(input, Date.now());
      return { id: saved.id };
    },
    keymap: async () => ({
      keymap: storeKeymap(readKeymap(await bb.storage.kv.get<StoredKeymap>(KEYMAP_KEY))),
    }),
    setKeymap: async ({ keymap }) => {
      // Stored as read back, so a clash or an unknown key never reaches the app.
      const stored = storeKeymap(readKeymap(keymap));
      await bb.storage.kv.set(KEYMAP_KEY, stored);
      bb.realtime.publish(KEYMAP_CHANGED, {});
      return { keymap: stored };
    },
    uiPrefs: async () => ({
      prefs: readUiPrefs(await bb.storage.kv.get<StoredUiPrefs>(UI_PREFS_KEY)),
    }),
    setUiPrefs: async ({ prefs }) => {
      const current = readUiPrefs(await bb.storage.kv.get<StoredUiPrefs>(UI_PREFS_KEY));
      // Unknown names are dropped, so only the real switches are stored.
      const next = readUiPrefs({ ...current, ...prefs });
      await bb.storage.kv.set(UI_PREFS_KEY, next);
      bb.realtime.publish(UI_PREFS_CHANGED, {});
      return { prefs: next };
    },
    projectNotify: async () => ({ projects: await listProjectNotify() }),
    setProjectNotify: async ({ projectId, on }) => {
      const muted = new Set(readMuted(await bb.storage.kv.get<unknown>(MUTED_PROJECTS_KEY)));
      if (on) muted.delete(projectId);
      else muted.add(projectId);
      await bb.storage.kv.set(MUTED_PROJECTS_KEY, [...muted]);
      bb.realtime.publish(PROJECT_NOTIFY_CHANGED, {});
      return { projects: await listProjectNotify() };
    },
  });

  // "Create a todo" on a chat message ------------------------------------------
  // The app stores the request and puts a pill in the composer. When the
  // message is sent, the pill becomes the ask the agent reads.

  bb.ui.registerMentionProvider({
    id: TODO_REQUEST_PROVIDER,
    label: "Todo requests",
    // Pills come from a message's menu; they are never picked from a list.
    search: () => [],
    async resolve(itemId) {
      const request = await requests.read(itemId);
      if (request === null) {
        throw new Error(
          "This todo request no longer exists. Remove its pill and add it again from the message's menu.",
        );
      }
      return { context: formatTodoRequest(request) };
    },
  });

  // CLI ------------------------------------------------------------------------
  // The agent side of the queue for shells and scripts. Answering stays in
  // the app, so that a todo is closed by the person it was addressed to.

  const jsonOption = {
    type: "boolean",
    description: "Print machine-readable JSON",
  } as const;
  const threadOption = {
    type: "string",
    description:
      "Thread id the todo belongs to. Defaults to the thread the command runs in.",
  } as const;
  const specOption = {
    type: "string",
    required: true,
    description:
      'The todo as JSON, e.g. \'{"type":"decide","title":"Pick the queue","recommendation":"Use pg-boss: it reuses our Postgres.","options":[{"label":"pg-boss"},{"label":"BullMQ"}],"recommended":1}\'. For several related questions use "questions":[{"ask":"…","options":[…],"recommended":1}] instead of options.',
  } as const;

  function cliError(cause: unknown): never {
    if (cause instanceof TodoError) {
      throw new PluginCliError(cause.message, { code: cause.code });
    }
    throw cause;
  }

  function reply(json: boolean, value: unknown, text: string) {
    return { exitCode: 0, stdout: json ? JSON.stringify(value) : text };
  }

  function parseId(raw: string): number {
    const id = Number(raw);
    if (!Number.isInteger(id) || id < 1) {
      throw new PluginCliError(`"${raw}" is not a todo id`, {
        code: "invalid",
        hint: "Run `bb todo list` to see ids.",
      });
    }
    return id;
  }

  function parseSpec<T>(raw: string, schema: z.ZodType<T>): T {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new PluginCliError("--spec is not valid JSON", { code: "invalid" });
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new PluginCliError(
        `--spec does not match the todo format: ${z.prettifyError(parsed.error)}`,
        { code: "invalid" },
      );
    }
    return parsed.data;
  }

  async function resolveCaller(
    threadFlag: string | undefined,
    ctx: { threadId?: string; projectId?: string },
  ): Promise<CallerThread> {
    const threadId = threadFlag ?? ctx.threadId;
    if (threadId === undefined) {
      throw new PluginCliError("no thread: a todo belongs to a thread", {
        code: "invalid",
        hint: "Run this inside a thread, or pass --thread <thread-id>.",
      });
    }
    if (threadId === ctx.threadId && ctx.projectId !== undefined) {
      return { threadId, projectId: ctx.projectId };
    }
    try {
      const thread = await bb.sdk.threads.get({ threadId });
      return { threadId, projectId: thread.projectId };
    } catch {
      throw new PluginCliError(`thread ${threadId} not found`, {
        code: "not_found",
      });
    }
  }

  bb.cli.register(
    defineCli({
      name: "todo",
      summary: "The user's todo queue: file, update and list todos for the user",
      description:
        "Todos are what a thread needs from the user. The user answers them in the app (the thread's Todos tab or the Todos page); the answer arrives in the thread as a message.",
      commands: {
        list: cliCommand({
          summary: "List todos of this thread, or of every thread with --all",
          options: {
            thread: threadOption,
            all: {
              type: "boolean",
              description: "List todos of every thread",
            },
            status: {
              type: "enum",
              values: STATUS_SCOPES,
              default: "open",
              description: "open, done (answered, dismissed, withdrawn) or all",
            },
            json: jsonOption,
          },
          constraints: [{ kind: "at-most-one", options: ["thread", "all"] }],
          run(input, ctx) {
            const threadId = input.options.all
              ? undefined
              : (input.options.thread ?? ctx.threadId);
            const result = service.list({
              ...(threadId === undefined ? {} : { threadId }),
              status: input.options.status,
            });
            return reply(
              input.options.json,
              result,
              formatTodoList(result.todos, "No todos."),
            );
          },
        }),
        show: cliCommand({
          summary: "Show one todo",
          positionals: [
            { name: "id", description: "Todo id", required: true },
          ],
          options: { json: jsonOption },
          run(input) {
            try {
              const todo: Todo = service.get(parseId(input.positionals.id));
              const details =
                todo.details === null ? "" : `\n\n${todo.details}`;
              return reply(
                input.options.json,
                todo,
                `${formatTodoBlock(todo)}${details}`,
              );
            } catch (cause) {
              return cliError(cause);
            }
          },
        }),
        add: cliCommand({
          summary: "Add a todo for the user",
          options: { spec: specOption, thread: threadOption, json: jsonOption },
          async run(input, ctx) {
            const draft = parseSpec(input.options.spec, todoDraftSchema);
            const caller = await resolveCaller(input.options.thread, ctx);
            try {
              const { todo } = await service.add(caller, draft);
              return reply(
                input.options.json,
                todo,
                `Added todo ${formatTodoLine(todo)}`,
              );
            } catch (cause) {
              return cliError(cause);
            }
          },
        }),
        update: cliCommand({
          summary: "Change an open todo in place",
          description:
            "--spec holds the fields to replace plus a required one-line `note` on what changed.",
          positionals: [
            { name: "id", description: "Todo id", required: true },
          ],
          options: { spec: specOption, thread: threadOption, json: jsonOption },
          async run(input, ctx) {
            const id = parseId(input.positionals.id);
            const patch = parseSpec(input.options.spec, todoPatchSchema);
            const caller = await resolveCaller(input.options.thread, ctx);
            try {
              const todo = await service.update(caller, id, patch);
              return reply(
                input.options.json,
                todo,
                `Updated todo ${formatTodoLine(todo)}`,
              );
            } catch (cause) {
              return cliError(cause);
            }
          },
        }),
        reopen: cliCommand({
          summary: "Open a finished todo again when the user is needed on it once more",
          description:
            "--spec holds a required one-line `note` on why, plus any fields to replace. Works on an answered or withdrawn todo; a dismissed one stays closed.",
          positionals: [
            { name: "id", description: "Todo id", required: true },
          ],
          options: { spec: specOption, thread: threadOption, json: jsonOption },
          async run(input, ctx) {
            const id = parseId(input.positionals.id);
            const patch = parseSpec(input.options.spec, todoPatchSchema);
            const caller = await resolveCaller(input.options.thread, ctx);
            try {
              const { todo } = await service.reopen(caller, id, patch);
              return reply(
                input.options.json,
                todo,
                `Reopened todo ${formatTodoLine(todo)}`,
              );
            } catch (cause) {
              return cliError(cause);
            }
          },
        }),
        close: cliCommand({
          summary: "Withdraw an open todo the user no longer needs to act on",
          positionals: [
            { name: "id", description: "Todo id", required: true },
          ],
          options: {
            reason: {
              type: "string",
              required: true,
              description: "One line: why the user no longer needs to act",
            },
            thread: threadOption,
            json: jsonOption,
          },
          async run(input, ctx) {
            const id = parseId(input.positionals.id);
            const caller = await resolveCaller(input.options.thread, ctx);
            try {
              const todo = await service.withdraw(
                caller,
                id,
                input.options.reason,
              );
              return reply(
                input.options.json,
                todo,
                `Closed todo ${formatTodoLine(todo)}`,
              );
            } catch (cause) {
              return cliError(cause);
            }
          },
        }),
      },
    }),
  );
}
