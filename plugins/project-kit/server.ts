import {
  cliCommand,
  defineCli,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHANGED,
  ROLE_MISSING,
  roleChoice,
  rpcContract,
  skillName,
  type Skill,
} from "./contract";
import { applyNow, canApply, claudeThreads, release } from "./apply";
import { readSkill } from "./skill-check";
import { openStore } from "./store";
export { rpcContract } from "./contract";

function skillFolders(root: string) {
  try {
    return readdirSync(root).filter(
      (name) =>
        skillName.safeParse(name).success &&
        existsSync(join(root, name, "SKILL.md")),
    );
  } catch {
    return [];
  }
}

export default function plugin(bb: BbPluginApi) {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = basename(here) === "dist" ? dirname(here) : here;
  register(
    bb,
    join(root, "skills"),
    join(bb.server.experimental_dataDir, "skills"),
  );
}

export function register(bb: BbPluginApi, library: string, shared: string) {
  const store = openStore(bb.storage);
  // One-time tickets of children that are starting now. A ticket names the role.
  const tickets = new Map<string, string>();
  const changed = () => bb.realtime.publish(CHANGED, null);
  // Threads whose last message went to the agent while the role could not be read.
  const missed = new Set<string>();
  /** The role of a thread, or null when the store fails. */
  const readRole = (thread: string) => {
    try {
      return store.threadRole(thread);
    } catch (error) {
      bb.log.error(`Cannot read the role of thread ${thread}: ${error}`);
      return null;
    }
  };

  const loads = (name: string) => !readSkill(join(library, name)).problem;

  /** Changes who gets a skill, and ends the idle sessions that would keep their old skills. */
  async function change(work: () => void) {
    const threads = await claudeThreads(bb.sdk).catch((error) => {
      bb.log.error(`Cannot read the open threads: ${error}`);
      return [];
    });
    const good = new Set(skillFolders(library).filter(loads));
    const look = () =>
      threads.map((t) =>
        store
          .skillsOf(t.id, t.projectId)
          .filter((name) => good.has(name))
          .join(),
      );
    const before = look();
    work();
    const after = look();
    const other = threads.filter((_, i) => before[i] !== after[i]);
    await release(bb, other);
    changed();
    return null;
  }

  // BB runs this before it asks for the role text, so a child or a fork has its role by then.
  bb.agents.configure(({ thread, project, pluginMetadata }) => {
    // The thread's agent can write this data, so a role in it counts for nothing.
    const ticket = String(pluginMetadata.ticket ?? "");
    const started = tickets.get(ticket);
    if (started) {
      tickets.delete(ticket);
      store.adopt(thread.id, started);
    }
    store.adoptFork(thread.id, thread.sourceThreadId);
    return {
      tools: [],
      skills: store.skillsOf(thread.id, project.id).filter(loads),
    };
  });
  // Separate from the skills: BB drops a whole answer when one rule or skill in it fails.
  bb.agents.contributeInstructions(({ threadId }) => {
    const role = readRole(threadId);
    if (role === null) missed.add(threadId);
    if (role === null || missed.delete(threadId)) changed();
    return role === null ? ROLE_MISSING : (role?.text ?? null);
  });

  bb.events.on("thread.created", ({ thread }) =>
    store.adoptFork(thread.id, thread.sourceThreadId),
  );
  bb.events.on("thread.deleted", ({ thread }) => {
    store.forget(thread.id);
    changed();
  });

  // An error here stops the message, so the owner sees it. Other messages never reach the store.
  bb.experimental_hooks.on(
    "message.dispatch",
    ({ thread, experimental_submission: sent }) => {
      if (sent?.pluginId !== bb.pluginId) return { action: "proceed" };
      const { roleId } = roleChoice.parse(sent.data);
      if (!store.role(roleId))
        return {
          action: "reject",
          message: "This role was deleted. Pick another role.",
        };
      store.setThread(thread.id, roleId);
      changed();
      return { action: "proceed" };
    },
  );

  bb.rpc.register(rpcContract, {
    page: async () => {
      const projects = await bb.sdk.projects.list({ includePersonal: true });
      const rules = store.rules();
      const global = skillFolders(shared).filter(
        (name) => !readSkill(join(shared, name)).problem,
      );
      const own = new Set([
        ...skillFolders(library),
        ...rules.map((r) => r.skill),
      ]);
      const skills: Skill[] = [...own].sort().map((name) => ({
        name,
        ...readSkill(join(library, name)),
        rules: rules
          .filter((r) => r.skill === name)
          .map(({ roleId, projectId }) => ({ roleId, projectId })),
        shared: global.includes(name),
      }));
      return {
        roles: store.roles(),
        projects: projects.map(({ id, name }) => ({ id, name })),
        skills,
        shared: global
          .filter((name) => !own.has(name))
          .sort()
          .map((name) => ({
            name,
            description: readSkill(join(shared, name)).description,
          })),
      };
    },
    saveRole: (input) => {
      const role = store.saveRole(input);
      changed();
      return role;
    },
    deleteRole: ({ id }) => change(() => store.deleteRole(id)),
    setRules: ({ skill, shown, rules }) =>
      change(() => {
        if (rules.some((r) => r.roleId !== null && !store.role(r.roleId)))
          throw new Error("This role was deleted.");
        store.setRules(skill, shown, rules);
      }),
    thread: ({ threadId }) => {
      const role = threadId === null ? undefined : readRole(threadId);
      if (role === null) return { roles: [], role, missing: true };
      return {
        roles: store.roles().map(({ id, name }) => ({ id, name })),
        role: role ? { id: role.id, name: role.name } : null,
        missing: threadId !== null && missed.has(threadId),
      };
    },
    setThread: ({ threadId, roleId }) => {
      if (roleId !== null && !store.role(roleId))
        throw new Error("This role was deleted.");
      store.setThread(threadId, roleId);
      missed.delete(threadId);
      changed();
      return null;
    },
    canApply: ({ threadId }) => canApply(bb.sdk, threadId),
    apply: ({ threadId }) => applyNow(bb.sdk, threadId),
  });

  const text = (description: string) =>
    ({ type: "string", description }) as const;
  bb.cli.register(
    defineCli({
      name: bb.pluginId,
      summary: "Start a child thread with a role",
      commands: {
        start: cliCommand({
          summary: "Start a child of this thread with a role",
          options: {
            role: { ...text("Name of the role"), required: true },
            prompt: { ...text("First message"), required: true },
            title: text("Thread title"),
            project: text("Project ID. Default: the project of this thread"),
            environment: text("ID of an existing environment to work in"),
            provider: text("Provider ID"),
            model: text("Model ID"),
            "reasoning-level": text("Reasoning level of the model"),
            "permission-mode": {
              type: "enum",
              values: ["accept-edits", "auto", "full"],
              description: "Permission mode",
            },
            "parent-notifications": {
              type: "enum",
              values: ["auto", "stuck", "off"],
              description: "Which turn outcomes wake this thread",
            },
          },
          run: async ({ options }, context) => {
            const { threadId } = context;
            const projectId = options.project ?? context.projectId;
            if (!threadId || !projectId)
              throw new PluginCliError("Run this command inside a BB thread.");
            const roles = store.roles();
            const role = roles.find(
              (r) => r.name.toLowerCase() === options.role.trim().toLowerCase(),
            );
            if (!role)
              throw new PluginCliError(
                `No role has the name "${options.role}".`,
                {
                  hint: `Roles: ${roles.map((r) => r.name).join(", ") || "none"}`,
                },
              );
            const ticket = randomUUID();
            tickets.set(ticket, role.id);
            try {
              const thread = await bb.sdk.threads.spawn({
                projectId,
                prompt: options.prompt,
                parentThreadId: threadId,
                senderThreadId: threadId,
                environment: options.environment
                  ? { type: "reuse", environmentId: options.environment }
                  : { type: "project-default" },
                pluginMetadata: { ticket },
                title: options.title,
                providerId: options.provider,
                model: options.model,
                reasoningLevel: options["reasoning-level"],
                permissionMode: options["permission-mode"],
                parentNotifications: options["parent-notifications"],
              });
              // A queued child has no session yet, so its ticket is still unused.
              store.adopt(thread.id, role.id);
              changed();
              const given = store.threadRole(thread.id);
              if (!given)
                throw new PluginCliError(
                  `Thread ${thread.id} started, but it has no role. The role was deleted or cleared during the start.`,
                );
              return {
                exitCode: 0,
                stdout: `Thread started: ${thread.id}\nRole: ${given.name}\n`,
              };
            } finally {
              tickets.delete(ticket);
            }
          },
        }),
      },
    }),
  );
}
