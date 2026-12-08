Agents stop writing you long messages when they need something. Each ask
becomes one short todo with a recommended option, and you answer it with a
click.

## What you get

- A **Todos** page in the sidebar with every open todo from every thread. Filter
  by type, priority, project or thread, search, sort and group by project,
  thread, type or priority. Every list and filter shows its count. Fold a group
  to get it out of the way; it keeps its count and still flags urgent and new
  todos. The sidebar badge counts open todos and turns red when one is urgent.
- A **Todos** tab in each thread's side panel, plus a chip above the composer
  and a count on the thread's row.
- Six types: ask, decide, review, approve, do and FYI. Three priorities:
  urgent, high and normal. Urgent todos send a push notification.
- A **Deferred** list for todos you set aside: for an hour, three hours, until
  tomorrow, until next week, or until a time you pick.
- A **Done** view with every answered, dismissed and withdrawn todo and the
  answer you gave.

## How a todo reads

The title is the ask. Under it sits the agent's recommendation in one sentence,
up to three supporting points, and two to five options with the recommended one
marked. Pick an option, add a note, or type your own answer. Optional details
fold under the todo and render diagrams and UI cards the same way chat does.

A todo can hold up to four related questions on one topic. Each has its own
options and recommended one, and you send all the answers together.

## What happens to your answer

The plugin records the answer and sends it to the thread that asked, so the
agent carries on. If the thread cannot be reached, the answer is kept and you
can send it again.

**Send and dismiss** closes the todo. **Send only** sends your note and keeps
the todo open: the agent acts on it and updates the same todo, and you get a
push notification when it does. The todo's history reads like the chat:
the agent's updates, what you sent, and what the agent answered, with their
formatting. The newest message also shows under the title, with **More** to
read a long one in place.

The agent ends its chat reply to you with a line such as
`[Reply to todo #12]`. That line tells the plugin which todo the reply belongs
to, also when several of your answers wait behind one running turn.

## A todo from any message

Every chat message has **Create a todo** in its menu. Select text in an
agent's message to ask for a todo about that passage alone. Add a note, and
the request joins your next message as a chip. The agent files the todo when
you send it.

## Keyboard

Up and Down move through the todos. Shift with Up or Down switches the option
and walks on to the next question, Shift with Left or Right switches the
question, Enter sends and dismisses, Shift+Enter sends only, Right and Left
open and close the details, and Alt+A adds a note.

What you picked or typed and have not sent yet is kept in your browser, so a
reload does not lose it.

## References you can check

A web page, a thread and a file's absolute path in a todo are links. A file
opens in BB's preview, from the machine the thread runs on. Issue and task keys
become links once you add a rule for their prefix in the settings.

## The only place agents ask

Agents are told to ask you through the queue only, and to use chat, forms and
buttons to show things, not to collect answers.

## One todo per topic

When new information comes up, the agent updates the open todo in place with a
one-line note on what changed. You see an Updated marker instead of a second
todo. Each thread has a cap on open todos.

When your answer leaves something open, the agent can reopen the same todo
with its reason, and your earlier answer stays in the history. A setting turns
this off, and a todo you dismissed is never reopened.

## You control the length, and what you see

Settings choose a brevity preset (tight, standard or roomy), the cap on open
todos per thread, and whether agents may attach details. A todo that runs over
a limit is rejected, and the agent is told by how much. Switches turn off any
counter, menu entry, part of a card or the keyboard shortcuts.

## Privacy

Todos live in this plugin's storage on your BB server. Nothing leaves the
machine, and the plugin needs no account or API key.
