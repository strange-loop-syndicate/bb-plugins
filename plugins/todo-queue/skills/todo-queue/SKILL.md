---
name: todo-queue
description: File, update, close and reopen todos for the user in BB's Todo Queue (user_todo_add, user_todo_update, user_todo_close, user_todo_reopen, user_todo_list, or the `bb todo` CLI). The queue is the only way to ask the user. Use when you need an answer, decision, review, approval or action from the user, when you have several related questions, when a pending ask changed, or when the user's answer arrives as a "[Todo #N answered]", "[Todo #N note]" or "[Todo #N question]" message.
---

# Todo Queue

A todo is one topic this thread needs the user for. The user sees it in the
thread's Todos tab and on the Todos page that lists every thread. Their answer
comes back into this thread as a message.

## Ask only through a todo

The queue is the only way to ask the user for anything: a decision, an
approval, a blocker only they can clear, a review, or something they should
know.

- **No questions in chat.** Do not end a message with a question, a list of
  choices or a request for approval. File the todo and say so in one line.
- **No question tools.** Do not call `AskUserQuestion` or a similar tool.
- **UI blocks only show things.** Charts, tables, diagrams and cards are for
  display. Do not put a form, buttons or a pick list in a message to collect an
  answer. A display block the user needs to answer goes in the todo's `details`.
- **The user may still answer in chat.** Act on that and close the todo.
- **No secrets.** Never ask for a password, key or token in a todo: the answer
  is stored and sent to the thread as plain text. Use the `secrets` plugin.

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

## Write it for a reader with no context

The user has many open todos and can read yours days later. They must be able
to answer from the title, the recommendation and the points. `details` is for
checking, not for understanding.

1. **Title: the question in plain words.** `May agents get their own Linear
   account, for about $12 a month? (M-12)`, not `Choose the Linear identity`.
   Put an issue key last.
2. **Recommendation: your answer and what the user gets from it,** in one
   sentence.
3. **Points, in this order:** what happens today and why you ask now; what
   changes after a yes; the main risk or cost. Say so if the gain is small.
4. **Options: what happens next.** They do not overlap, and together they
   cover every sensible choice. Never add "Other": the user can always type
   an answer. Mark `recommended` (1-based).

Check before you file:

- **One decision.** Decide small and reversible points yourself. Name them in
  `details` under "I decided myself".
- **No unexplained name.** Explain a tool, thread, stage or issue in the same
  sentence, or leave it out. An issue key explains nothing.
- **No work history at the top.** Review rounds, test counts and commit IDs go
  into `details`, unless they change the answer.
- **An example.** Start `details` with one real case.
- **A step for the user** names the place, the account and the exact action.
- **Read it as a stranger.** What is it about? Why now? What do I get? What can
  go wrong? If the title, recommendation and points do not say it, write again.

A todo that is open for two days: read it again when you next work in the
thread. Is it still needed, true and clear? Update it or close it.

## Several questions on one topic

When one task needs several answers, put them in one todo instead of filing
several. Replace `options` and `recommended` with `questions`: up to 4, each
with its own `ask`, `options` and `recommended`. The title names the topic and
the recommendation sums up your picks.

- A question with no `options` gets a typed answer. Otherwise give 2-5 options.
- In a `decide` todo every question needs options.
- Unrelated asks stay separate todos. The user answers every question of a
  todo in one go, so one they cannot answer yet holds up the rest.

```json
{
  "type": "decide",
  "title": "Pricing page: which plan do we show first, and when?",
  "recommendation": "Show Pro first, after the audit: most customers choose it, and the audit finds errors before they do.",
  "questions": [
    {
      "ask": "Which plan goes live first?",
      "options": [{ "label": "Pro", "detail": "Most signups" }, { "label": "Basic" }],
      "recommended": 1
    },
    {
      "ask": "When do we ship?",
      "options": [{ "label": "Tuesday" }, { "label": "After the audit" }],
      "recommended": 2
    }
  ]
}
```

```json
{
  "type": "decide",
  "priority": "high",
  "title": "May the job queue run on the database we already have?",
  "recommendation": "Yes, with pg-boss. You get background jobs this week and no new server to run.",
  "points": [
    "Today a long import blocks the page. A job queue runs it in the background.",
    "pg-boss did 2,000 jobs a second in our test. We need 300.",
    "Risk: a very large import can slow the database."
  ],
  "options": [
    { "label": "Yes, pg-boss", "detail": "Ships this week" },
    { "label": "No, use BullMQ", "detail": "Needs a new Redis server, 3 days more" }
  ],
  "recommended": 1
}
```

## Keep it short

Every field has a hard length limit that the user sets. An over-long todo is
rejected with each overage (`title is 91 characters; the limit is 80.`). Cut the
text; do not move it into another field.

`details` is optional markdown shown folded under the todo. Put there the
real example and each diagram, table, UI card (` ```ui `, ` ```mermaid `) or
reference that the user may want to check. It renders the same blocks a chat
message does. The user can turn `details` off.

## Make every reference checkable

The user opens what a todo cites to check it. Write each reference so that it
becomes a link:

| You cite | Write it as |
| --- | --- |
| An issue, PR, doc or dashboard | A Markdown link in `details`: `[M-12](https://…)` |
| A file | Its absolute path, with the line if it matters: `/Users/me/repo/run.py:42` |
| Another thread | Its id: `thr_…` |

- **A file, not a folder.** BB previews files. For a folder of evidence, cite
  the file to read first.
- **Absolute paths only.** A relative path such as `scripts/run.py` stays plain
  text, because the todo cannot tell which folder it is in.
- Issue and task keys the user has set a rule for (`M-12`, `OPS-5`) become
  links in every field without a URL.

## Update, never stack

- **New information on an open ask:** call `user_todo_update` with the changed
  fields and a one-line `note` saying what changed. The user sees the note and
  an Updated marker. Do not add a second todo and do not send a follow-up
  message about the same topic.
- **Another question on the same topic:** update the open todo with the full
  new `questions` list. `questions` replaces every question; `options` turns
  the todo back into one question asked by its title.
- **No longer needed:** `user_todo_close` with a one-line reason.
- **Needed again on a finished todo:** `user_todo_reopen`, see below.
- **Before adding:** call `user_todo_list`. A thread has a cap on open todos;
  at the cap, update or close one first.
- A thread can change only its own todos.

## After filing

Carry on with work that does not depend on the answer. The answer arrives as:

```
[Todo #12 answered] decide: "May the job queue run on the database we already have?"
Choice: option 2, "No, use BullMQ" (not your recommendation; you recommended option 1, "Yes, pg-boss")
Note: We already pay for Redis.
End your reply in chat with the line ::todo-reply{id="12"}, alone on its line after a blank line, so that it is saved to this todo.
```

With several questions, each one is answered in turn:

```
[Todo #13 answered] decide: "Pricing page: which plan do we show first, and when?"
Q1. Which plan goes live first?
  Choice: option 1, "Pro" (your recommendation)
Q2. When do we ship?
  Choice: option 1, "Tuesday" (not your recommendation; you recommended option 2, "After the audit")
  Note: The audit can follow.
```

Act on it. `[Todo #12 dismissed]` means the user closed it without answering:
stop waiting and do not ask again unless something changed.

### Name the todo in your chat reply

End your chat reply to an answer or a note with the marker line the message
asks for, alone on its own line after a blank line:

```
The queue runs on BullMQ now, on the shared Redis.

::todo-reply{id="12"}
```

- **Why:** the plugin saves that reply to the todo's history, and the marker
  says which todo it is for. Several answers can wait behind one running turn;
  without the marker a reply can land on the wrong todo.
- **Several todos in one reply:** `::todo-reply{id="12,14"}`.
- **Only on a reply** to something the user sent from a todo. Not on progress
  reports, and not when you file or update a todo.
- The user sees the line in chat as a link that opens the todo. The todo's
  history leaves it out.
- The older form `[Reply to todo #12]` still counts, but shows as plain text.

### A note that keeps the todo open

The user can send a pick or a note and keep the todo open, to follow the
outcome in the todo:

```
[Todo #12 note] decide: "May the job queue run on the database we already have?"
Choice: option 1, "Yes, pg-boss" (your recommendation)
Note: Go ahead, and tell me when it is live
The todo stays open: the user wants to follow this in the todo. …
```

- **Act on it,** then put the outcome into the same todo with
  `user_todo_update`. The user is notified of that update.
- **Close it** with `user_todo_close` when nothing more is needed from them.
- A note may hold a question back to you and no pick. Answer it by updating
  the todo.
- A line starting with `> ` quotes the part of the todo the user is asking
  about.

### A question about a todo

`[Todo #12 question]` is the user asking about one of your todos, usually
quoting part of it in `> ` lines. Answer in chat and end with the reply
marker. The todo does not change: on an open one, update it only if your
answer changes what you ask; reopen a closed one only if you need the user
again on it.

### What the todo remembers

A todo keeps a history the user can read: each update you made, each note
they sent, and the chat reply you marked for it after they answered or sent a
note. So the first lines of that chat reply should say what you did with the
answer.
Update notes and chat replies show with their Markdown (bold, lists, links);
only the first lines of the newest one show until the user opens it.

### Reopening a finished todo

When a todo is finished and you need the user on the same topic again, open
it again with `user_todo_reopen` instead of filing a new one. The user keeps
one todo with the whole exchange.

- **When:** their answer leaves something you cannot act on, or what they
  reviewed or approved has changed since.
- **How:** pass the id, a one-line `note` on why, and the fields to replace:
  usually the question and options you now need answered. Left out, the todo
  asks what it asked before.
- **What stays:** the earlier answer moves into the todo's history, and the
  tool's result repeats it to you.
- **Not for:** thanks, a confirmation or a progress report. Say those in chat.
  Another topic gets a new todo.
- **Refused:** a todo the user dismissed stays closed, a reopened todo counts
  toward the thread's cap, and the user can turn reopening off. The refusal
  says which applies; file a new todo only when something new came up.

### Deferred todos

The user can set a todo aside until a later time. `user_todo_list` then shows
`deferred by the user until <time>`. It is still open: do not file it again
and do not raise its priority to get it seen. Update it only when the facts
change.

## When the user asks for a todo from a message

The user can pick **Create a todo** on any chat message, or on text they
selected in one of your messages. Their next message then carries a request
that reads "The user asks you to file a todo for them in the Todo Queue about
a message in this thread" (or "about a passage they selected"), with the
quote and their note.

- File one todo for it with `user_todo_add`, in this thread.
- Take the ask from their note. With no note, take it from the message and
  the text they sent with the request.
- **A passage:** the todo is about the selected text only, not the rest of
  the message.
- Pick the type from what they need: `do` for something they must do, `review`
  for something to look at, `decide` when a choice is open.
- Cite the message's files and links in `details`, so they can check them.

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
| `bb todo reopen <id> --spec '<json>'` | Open a finished todo again; `note` plus changed fields |

Add `--json` when the output drives code. Quote `--spec` with single quotes.
Only the user answers or dismisses a todo, in the app.
