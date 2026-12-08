// A request to file a todo about one chat message, or about a passage the
// user selected in it. The user starts it from the message's menu or the
// selection menu; it travels to the agent as a pill in their next message.
// Shared by the server and the app, so it must not import the server SDK.
import { z } from "zod";

/** The mention provider whose pills are todo requests. */
export const TODO_REQUEST_PROVIDER = "todo-request";

export const MAX_REQUEST_QUOTE = 20_000;
export const MAX_REQUEST_NOTE = 2_000;

export const todoRequestInput = z
  .object({
    id: z.string().regex(/^[\w-]{1,100}$/u),
    threadId: z.string().min(1).max(200),
    /** The message's link sequence, the one `bb thread log --message` reads. */
    messageSeq: z.number().int().nonnegative(),
    role: z.enum(["assistant", "user"]),
    /** Whether `quote` is the whole message or a passage the user selected. */
    part: z.enum(["message", "selection"]).default("message"),
    quote: z.string().trim().min(1).max(MAX_REQUEST_QUOTE),
    note: z.string().max(MAX_REQUEST_NOTE),
  })
  .strict();

export const todoRequestSchema = todoRequestInput.extend({
  createdAtMs: z.number().int().nonnegative(),
});

export type TodoRequestInput = z.input<typeof todoRequestInput>;
export type TodoRequestPart = z.infer<typeof todoRequestInput>["part"];
export type TodoRequest = z.infer<typeof todoRequestSchema>;

const PILL_TEXT = 30;

/** What the pill in the composer says: the note, or else how the message starts. */
export function requestPillLabel(note: string, quote: string): string {
  const flat = (note.trim() === "" ? quote : note).replace(/\s+/gu, " ").trim();
  const short =
    flat.length > PILL_TEXT ? `${flat.slice(0, PILL_TEXT - 1).trimEnd()}…` : flat;
  return `Todo: ${short}`;
}
