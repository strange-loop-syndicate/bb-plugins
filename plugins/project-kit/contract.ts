import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

/** BB cuts the instructions of a plugin at this length. */
export const ROLE_TEXT_LIMIT = 32768;
export const SKILL_REACHES =
  "An idle thread gets the change with its next message. An Antigravity thread keeps its first skills: start a new one.";
export const ROLE_REACHES =
  "A new thread has its role from the first message. In an open thread, use Apply now in the role picker.";
export const ONLY_NEW = "With this agent, only a new thread gets a role.";
export const NOT_READY =
  "Apply now works when the thread is idle, with no queued message, no open question and no background task.";
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
/** The instructions of a session when the store cannot give the role of its thread. */
export const ROLE_MISSING =
  "The role of this thread is missing: Project Kit could not read it. Say this at the start of your next reply.";
export const skillName = z
  .string()
  .regex(/^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u);
const id = z.string().min(1).max(256);
const named = z.object({ id, name: z.string() });
export type Named = z.infer<typeof named>;

const role = named.extend({
  text: z.string(),
  version: z.number(),
  /** How many threads have this role. */
  threads: z.number(),
});
export type Role = z.infer<typeof role>;

/** Null means any role, or any project. */
const rule = z.object({ roleId: id.nullable(), projectId: id.nullable() });
export type Rule = z.infer<typeof rule>;
export const isEveryone = (r: Rule) =>
  r.roleId === null && r.projectId === null;

const skill = z.object({
  name: z.string(),
  description: z.string(),
  rules: z.array(rule),
  /** Why BB cannot load the skill. */
  problem: z.string().optional(),
  /** True when BB loads a copy from its shared folder. That copy wins over the plugin's copy. */
  shared: z.boolean(),
});
export type Skill = z.infer<typeof skill>;

const page = z.object({
  roles: z.array(role),
  projects: z.array(named),
  skills: z.array(skill),
  shared: z.array(z.object({ name: z.string(), description: z.string() })),
});
export type Page = z.infer<typeof page>;

const threadState = z.object({
  roles: z.array(named),
  role: named.nullable(),
  /** True when the role cannot be read, or could not be read for the last message. */
  missing: z.boolean(),
});
export type ThreadState = z.infer<typeof threadState>;

/** The data that the picker sends with the first message of a new thread. */
export const roleChoice = z.object({ roleId: id }).strict();

export const rpcContract = defineRpcContract({
  page: { input: z.object({}).strict(), output: page },
  saveRole: {
    input: z
      .object({
        /** Null creates a role. */
        id: id.nullable(),
        name: z.string().trim().min(1).max(60),
        text: z
          .string()
          .max(ROLE_TEXT_LIMIT)
          .refine((text) => text.trim() !== "", "The instruction is empty."),
        version: z.number(),
      })
      .strict(),
    output: role,
  },
  deleteRole: { input: z.object({ id }).strict(), output: z.null() },
  setRules: {
    input: z
      .object({
        skill: skillName,
        /** The list that the owner's page showed for the skill. */
        shown: z.array(rule),
        rules: z
          .array(rule)
          .refine(
            (rules) => rules.length < 2 || !rules.some(isEveryone),
            "A skill is for everyone, or it has a list.",
          ),
      })
      .strict(),
    output: z.null(),
  },
  thread: {
    /** Null stands for a thread that does not exist yet. */
    input: z.object({ threadId: id.nullable() }).strict(),
    output: threadState,
  },
  setThread: {
    input: z.object({ threadId: id, roleId: id.nullable() }).strict(),
    output: z.null(),
  },
  canApply: {
    input: z.object({ threadId: id }).strict(),
    /** `supported` is about the agent program, `ready` about the thread at this moment. */
    output: z.object({ supported: z.boolean(), ready: z.boolean() }),
  },
  apply: { input: z.object({ threadId: id }).strict(), output: z.null() },
});
export const CHANGED = "project-kit-change";
