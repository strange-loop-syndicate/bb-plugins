---
name: todo-queue
description: File, update and close todos for the user in BB's Todo Queue (user_todo_add, user_todo_update, user_todo_close, user_todo_list, or the `bb todo` CLI). Use when you need an answer, decision, review, approval or action from the user, when a pending ask changed, or when the user's answer arrives as a "[Todo #N answered]" message.
---

# Todo Queue

A todo is one thing this thread needs from the user. The user sees it in the
thread's Todos tab and on the Todos page that lists every thread. Their answer
comes back into this thread as a message.

## When to file

File a todo whenever work depends on the user and they are not answering you
live in this thread: a decision, an approval, a blocker only they can clear, a
review, or something they should know. A question left only in chat can go
unseen. When the user answers you in a live chat, no todo is needed.

## Pick the type

| Type | Use it when | Options |
| --- | --- | --- |
| `ask` | you need a fact only the user has | none (they type), or 2-5 choices |
| `decide` | there is a real fork | 2-5, required |
| `review` | work is ready for their eyes | default: Looks good / Needs changes |
| `approve` | you need a go before an action | default: Approve / Reject |
| `do` | only they can do it (log in, pay, sign) | default: Done / Won't do |
| `fyi` | they should know, nothing blocks | default: Acknowledge |

Priority: `urgent` only when work has stopped, `high` when it soon will,
`normal` otherwise. Urgent todos send the user a push notification.

## Write it as a pyramid

1. **Title is the ask.** `Approve the 02:00 schema migration`, not `Migration`.
2. **Recommendation is your answer** in one sentence, with the main reason.
3. **Up to 3 points** that support it. Each makes one claim. No overlap
   between them, no gap a reader would ask about.
4. **Options are MECE.** They do not overlap, and together they cover every
   sensible choice. Never add "Other": the user can always type an answer.
5. **Mark `recommended`** (1-based) whenever you give 2 or more options.

```json
{
  "type": "decide",
  "priority": "high",
  "title": "Pick the queue backend",
  "recommendation": "Use pg-boss: it runs on the Postgres we already operate.",
  "points": ["No new infrastructure", "Measured 2k jobs/s; we need 300"],
  "options": [
    { "label": "pg-boss", "detail": "Ships this week" },
    { "label": "BullMQ", "detail": "Needs a Redis instance, +3 days" }
  ],
  "recommended": 1
}
```

## Keep it short

Every field has a hard length limit that the user sets. An over-long todo is
rejected with each overage (`title is 91 characters; the limit is 80.`). Cut the
text; do not move it into another field.

`details` is optional markdown shown folded under the todo. Use it only when
the user cannot answer without a diagram, a table or a UI card (` ```ui `,
` ```mermaid `). It renders the same blocks a chat message does. The user can
turn `details` off.

## Update, never stack

- **New information on an open ask:** call `user_todo_update` with the changed
  fields and a one-line `note` saying what changed. The user sees the note and
  an Updated marker. Do not add a second todo and do not send a follow-up
  message about the same topic.
- **No longer needed:** `user_todo_close` with a one-line reason.
- **Before adding:** call `user_todo_list`. A thread has a cap on open todos;
  at the cap, update or close one first.
- A thread can change only its own todos.

## After filing

Carry on with work that does not depend on the answer. The answer arrives as:

```
[Todo #12 answered] decide: "Pick the queue backend"
Choice: option 2, "BullMQ" (not your recommendation; you recommended option 1, "pg-boss")
Note: We already pay for Redis.
```

Act on it. `[Todo #12 dismissed]` means the user closed it without answering:
stop waiting and do not ask again unless something changed.

## Without the tools

A session started before the plugin was installed has no `user_todo_*` tools.
Use the CLI, which does the same:

| Command | Effect |
| --- | --- |
| `bb todo list [--status open\|done\|all] [--all]` | This thread's todos; `--all` for every thread |
| `bb todo show <id>` | One todo in full |
| `bb todo add --spec '<json>'` | Add a todo (the JSON above) |
| `bb todo update <id> --spec '<json>'` | Changed fields plus `note` |
| `bb todo close <id> --reason '<why>'` | Withdraw a todo |

Add `--json` when the output drives code. Quote `--spec` with single quotes.
Only the user answers or dismisses a todo, in the app.
