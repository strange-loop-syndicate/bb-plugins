// The RPC contract between the frontend and the server. app.tsx imports only
// its type, so nothing here reaches the browser bundle.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { todoRequestInput } from "../shared/request";
import {
  MAX_ANSWER_IMAGES,
  MAX_ANSWER_TEXT,
  MAX_QUESTIONS,
  attachedImageSchema,
  STATUS_SCOPES,
  todoSchema,
} from "../shared/model";

const todoId = z.number().int().positive();

const storedKeymapSchema = z.record(z.string().max(40), z.string().max(40));
const uiPrefsSchema = z.record(z.string().max(40), z.boolean());

const projectNotifySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** BB's implicit project for threads outside any project. */
  personal: z.boolean(),
  /** False when the user muted the project's notifications. */
  on: z.boolean(),
});

export type ProjectNotifyDto = z.infer<typeof projectNotifySchema>;

const count = z.number().int().nonnegative();

const threadCountsSchema = z.object({
  /** Open and waiting now; deferred todos are counted apart. */
  open: count,
  urgent: count,
  high: count,
  deferred: count,
  done: count,
  total: count,
});

export const summarySchema = threadCountsSchema.extend({
  byThread: z.record(z.string(), threadCountsSchema),
});

/** What the user gave for each question of a todo, in order. */
const answersInput = z
  .array(
    z
      .object({
        option: z.number().int().positive().nullable(),
        text: z
          .string()
          .max(MAX_ANSWER_TEXT * 4)
          .nullable(),
        images: z
          .array(attachedImageSchema.strict())
          .max(MAX_ANSWER_IMAGES)
          .optional(),
      })
      .strict(),
  )
  .min(1)
  .max(MAX_QUESTIONS);

export const rpcContract = defineRpcContract({
  /** Todos of one thread, or of every thread when `threadId` is left out. */
  list: {
    input: z
      .object({
        threadId: z.string().min(1).optional(),
        status: z.enum(STATUS_SCOPES),
      })
      .strict(),
    output: z.object({ todos: z.array(todoSchema), truncated: z.boolean() }),
  },
  /** Open counts for the navigation badge and per-thread markers. */
  summary: { input: z.null(), output: summarySchema },
  answer: {
    input: z
      .object({
        id: todoId,
        revision: z.number().int().positive(),
        /** One entry per question of the todo, in order. */
        answers: answersInput,
      })
      .strict(),
    output: todoSchema,
  },
  /** Send what is filled in so far to the thread and keep the todo open. */
  note: {
    input: z
      .object({
        id: todoId,
        revision: z.number().int().positive(),
        /** One entry per question; an empty one leaves that question alone. */
        answers: answersInput,
      })
      .strict(),
    output: todoSchema,
  },
  /** Send the thread a question about a todo; the todo does not change. */
  ask: {
    input: z
      .object({ id: todoId, text: z.string().min(1).max(MAX_ANSWER_TEXT * 2) })
      .strict(),
    output: todoSchema,
  },
  /** Set a todo aside until a time; null brings it back now. */
  defer: {
    input: z
      .object({ id: todoId, untilMs: z.number().int().positive().nullable() })
      .strict(),
    output: todoSchema,
  },
  dismiss: {
    input: z
      .object({ id: todoId, note: z.string().max(2000).nullable() })
      .strict(),
    output: todoSchema,
  },
  redeliver: { input: z.object({ id: todoId }).strict(), output: todoSchema },
  markSeen: {
    input: z.object({ ids: z.array(todoId).max(500) }).strict(),
    output: z.object({ updated: z.number().int().nonnegative() }),
  },
  /** Mark one message of the agent, named by its time, read or unread. */
  markMessage: {
    input: z
      .object({
        id: todoId,
        atMs: z.number().int().nonnegative(),
        unread: z.boolean(),
        /** The agent's newest message: reading it is seeing the todo's news. */
        newest: z.boolean(),
      })
      .strict(),
    output: z.object({ updated: z.number().int().nonnegative() }),
  },
  /**
   * Keep a request to file a todo about a chat message, so that its pill in
   * the composer can be turned into context for the agent when it is sent.
   */
  requestSave: { input: todoRequestInput, output: z.object({ id: z.string() }) },
  /** The user's keys for the list shortcuts, as stored: "" is no key. */
  keymap: {
    input: z.null(),
    output: z.object({ keymap: storedKeymapSchema }),
  },
  /** Replace the stored keys; actions left out go back to their defaults. */
  setKeymap: {
    input: z.object({ keymap: storedKeymapSchema }).strict(),
    output: z.object({ keymap: storedKeymapSchema }),
  },
  /** The screen and menu switches, every one listed. */
  uiPrefs: {
    input: z.null(),
    output: z.object({ prefs: uiPrefsSchema }),
  },
  /** Change some switches; the ones left out keep their value. */
  setUiPrefs: {
    input: z.object({ prefs: uiPrefsSchema }).strict(),
    output: z.object({ prefs: uiPrefsSchema }),
  },
  /** Every project, and whether its todos send notifications. */
  projectNotify: {
    input: z.null(),
    output: z.object({ projects: z.array(projectNotifySchema) }),
  },
  /** Turn one project's notifications on or off. */
  setProjectNotify: {
    input: z.object({ projectId: z.string().min(1).max(200), on: z.boolean() }).strict(),
    output: z.object({ projects: z.array(projectNotifySchema) }),
  },
});

export type QueueSummaryDto = z.infer<typeof summarySchema>;
