# Todo Queue for BB

**Agents file what they need from you as short todos.** Each one has the ask, a recommendation, up to three reasons and options with one marked. You answer with a click, a note or your own text.

**One todo per topic.** Related questions share one todo, each with its own options. When new information comes up, the agent updates the open todo in place and says what changed. Nothing stacks.

**The only way agents ask.** Agents are told to ask through the queue and to use chat, forms and buttons only to show things.

## Install

Needs BB 0.51 or newer. The [repository README](../../README.md#install) has the five commands.

## Where you see them

- **Todos page** in the sidebar. Every thread's todos. One row holds the search box, a **…** button and the switch between list, board and feed.
- **… button.** Status, grouping, the order of the groups, the order of the todos, and filters by type, priority, project and thread. The feed also filters by **Unread** (what a red dot marks) or **Read**, message by message; the list and the board always show both, and the feed remembers its choice. A message leaves the unread feed once you read it; one you opened leaves when you fold it. It fades out first. **Updates** picks the rows of the feed by what they tell, such as New todo, Agent updated or You answered, and counts rows. You can pick several projects and threads at once; the threads with the most todos come first. Each value shows how many todos it holds. A number on the button counts the filters that are on.
- **Folding.** A group folds shut and stays folded; a folded group still shows its count and flags urgent and new todos. **Collapse todos** folds every todo to its top lines: kind, title, the newest message in one line with who sent it and when, and when a deferred one comes back. A red dot marks a folded todo that is new or changed since you last opened it; only an open todo counts as seen. The arrow on a todo, or a click on its title, opens or folds that one alone; an answer you started stays while it is folded. The badge counts open todos and turns red when one is urgent.
- **List or board.** Each place remembers its own choice of view. The board has a column per group: status (Open, Deferred, Done) unless you pick project, thread, type or priority. The arrow on a column folds it to a narrow strip. A long column scrolls by itself, under its heading. Drag a column by its heading to move it: the order of the groups turns to **Manual** and is remembered. Click a todo to open it in a window over the board and answer it there; the selected one also opens with Right. Escape, the X or a click beside the window closes it. A todo changes column when you answer, defer or bring it back; you cannot drag it. A column shows 30 todos at first and more on request. In a group, on the board or in the list, a card leaves out what the heading says: its project, thread, type, priority or status.
- **Feed.** The third view: everything that happened to your todos, newest first. A row is a new todo, an agent's update or chat reply, your answer or note, a reopening, a dismissal or a withdrawal. It says who, when, which todo and thread, and shows the message, with **More**, or a click on the message, to open a long one. It covers open and finished todos; search and every filter but the status apply. A chip beside the title says where the todo stands now: Open, Deferred, Answered, Dismissed or Withdrawn. The option you picked is in bold. A click on the title opens the todo in a window, as on the board. **Reply** at the bottom right sends the thread a question that quotes the message; select text in a row to quote only that. Every message of the agent has a dot: red for news and for what you keep unread, grey for read. News is on the agent's latest message of a todo until you open or reply to that todo, or open the whole message. A click on a dot changes that one message, so you can keep any of them unread; opening the todo reads them all. The dot blinks until the change is saved. **Mark all read** above the feed does it for every message the filters show, rows further down included. It shows 50 rows at first and more on request, and keeps the last 30 entries of each todo.
- **Finished todos** come with the one finished last on top, unless you pick another order.
- **Todos tab** in a thread's side panel. That thread's todos. It appears once the thread has one.
- **Chip above the composer** and a **count on the thread's row**.
- **Deferred** list. Todos you set aside until later. They leave the open list and the badge until their time comes.
- **Done** status on the page and the tab. Every answered, dismissed and withdrawn todo, with the answer you gave.

![The Todos page: todos from every thread, with the search box, the … button and the layout switch on top, one todo selected and the hotkeys listed at the bottom](docs/screenshots/todos-page.png)

*The Todos page. The second todo is selected; its keys are listed at the bottom.*

![A thread with its Todos tab open: the todo's options and its history beside the chat](docs/screenshots/thread-tab.png)

*The Todos tab beside a thread's chat, with a todo's history open.*

Both screenshots show made-up projects and todos.

## Answering

- **Pick an option**, add a note, or type a free-text answer. The note field grows as you type.
- **Paste or drop an image** into a note, or use **Attach image** (up to 6 per question, 10 MB each). It uploads to the thread's project at once, the way BB's message box does, and goes to the thread with the message. Images alone are a valid answer. When the clipboard holds text too (a spreadsheet copy), the text is pasted instead.
- **Reply to selected text:** select text anywhere on a todo, its details or history included, and press **Reply** under it. A small box opens, like a comment in chat: type your question and press Enter or **Send**. It goes straight to the thread with the text quoted, on an open or a closed todo, and the todo does not change. The agent's reply lands in the todo's history.
- **Several questions:** answer each one, then send them together.
- **Send and dismiss** sends your answer to the thread and closes the todo.
- **Send only** sends what you picked or typed and keeps the todo open. The agent acts on it and updates the same todo, and you get a push notification when it does (see Notifications below).
- **Defer** sets a todo aside for 1 hour, 3 hours, until tomorrow, until next week, or until a time you pick. The thread is not told. You get a push notification when it is back.
- **History** under a todo shows the newest entry first and scrolls in its own box once it grows long: your notes on the right, the agent's updates and chat replies on the left, with their formatting (bold, lists, code, links). Each of your answers and notes shows the question it answered, as it was asked then, so a later update to the todo does not change the record. Answers saved before this change show only Q1, Q2 and so on.
- **Which reply belongs to which todo:** the agent ends its chat reply with a line such as `::todo-reply{id="12"}`. In the chat it shows as **Reply to todo #12**, and the number opens that todo in the thread's Todos tab. Where the tab cannot open, the Todos page shows the todo alone. The todo's history leaves the line out.
- **The newest message** also shows under the title. A long one is cut to a few lines, and **More** opens the rest in place.
- **Send again** appears when a thread could not be reached. The answer is kept.
- **An answer you have not sent** stays in the form: what you picked and typed is kept in your browser, so a reload or a look at another thread does not lose it. It is dropped once sent, or after 30 days.
- **Open Details and History** stay open: your browser remembers which todos you opened them on, so leaving the queue and coming back does not shut them.
- **Reopened** marks a todo the agent opened again after you answered it, with its reason on top and your earlier answer in the history. You can turn reopening off in the settings. A todo you dismissed is never reopened.
- **Dismiss** closes a todo without an answer and tells the thread to stop waiting.

## A todo from a chat message

- **Create a todo** is in every chat message's menu, next to Add to chat.
- **Only part of a message:** select the text in an agent's message and pick **Create a todo** in the menu that appears. The todo is about that passage alone.
- **A note card opens.** Say what the todo is for, or leave it empty, and press Enter or Add.
- **A chip joins your draft.** Add more text or more chips, then send as usual.
- **The agent files the todo** when the message is sent: it reads the quoted message and your note in place of the chip.
- **Deleting the chip** from the draft drops the request.

## Hotkeys

Click a todo or press Down to select it. The keys then act on that todo. These are the default keys; you can change each one in the settings.

| Key | What it does |
|---|---|
| Up / Down | Select the previous or next todo |
| Shift+Up / Shift+Down | Switch the option. The first press picks the recommended one. In a todo with several questions, a press at the end of a list moves on to the next question |
| Alt+Up / Alt+Down | Switch the question, in a todo with several, leaving its picks as they are |
| Enter | Send and dismiss |
| Alt+Enter | Send only |
| Right / Left | Open or close the details. Left on a todo with its details shut folds it; Right opens it again |
| Shift+Right / Shift+Left | Open or close the history |
| Alt+A | Add a note to the selected question |

- **The keys are listed** under the list while a todo is selected, with your own keys if you changed them.
- **Change a key** under **Keyboard** on the plugin's settings page: click the key, then press the new one. Alt and Shift can be part of it; Control and Command stay BB's. **No key** turns one off, and **Default** puts it back. A key can do only one thing, and a key that also works in a note field (the send keys and the new line) needs Enter or Alt.
- **The selected question** has its number filled in and a tinted background.
- **In a note field** Enter and Alt+Enter send the same way, Shift+Enter starts a new line, and Escape goes back to the todo.
- **Enter that cannot send** says what is missing and points at the question still to answer.
- **After you send a todo** the next one is selected, and Enter is ignored for a moment so a double press does not answer it unread.
- **Where they work:** on the Todos page, also while nothing holds focus. In a thread's tab, only after you click into the list, so they stay out of the chat's way.
- **Keys keep their usual job** in the search box, in pickers, and on a focused button or link.

## References

- **Links you can check.** A web page, a thread id and a file's absolute path in a todo become links. A file opens in BB's preview, from the machine the thread runs on.
- **Issue and task keys.** A key such as `M-12` becomes a link when the Reference links setting has a rule for its prefix.
- **Folders and relative paths stay text.** BB previews files only, and a relative path does not say which folder it is in.

## Settings

BB lists these settings first, without headings, so each name starts with its group. They can also be set with `bb plugin config todo-queue`.

| Group | Setting | Default | Effect |
|---|---|---|---|
| Agents | Brevity | Standard | Character limits for every field: tight, standard or roomy |
| Agents | Open todos per thread | 5 | At the cap, an agent must update or close one first. 0: no cap |
| Agents | Allow a details section | On | Off rejects extra markdown under a todo |
| Agents | Let agents reopen todos | On | An agent may open a todo again after you answered it or after it withdrew it. Off: it has to add a new todo |
| Answers | Delivery to a busy thread | Auto | How an answer reaches a thread that is mid-turn |
| Links | Reference links | Empty | One rule per line, `PREFIX=URL with {key}`, e.g. `M=https://linear.app/acme/issue/{key}` |

**Switches for notifications, screens and menus.** All are on except a push for every high or normal todo. They sit below BB's list, under six headings of their own, and are saved as soon as you flip one. The plugin keeps them itself, so `bb plugin config` does not list them. Notifications go through the Push Notifications plugin. A turn that updates or reopens a todo and then replies to it sends one notification, not two.

| Heading | Switch | Off means |
|---|---|---|
| Notifications | An urgent todo arrives | No push when an agent adds an urgent todo or raises one to urgent |
| Notifications | A high or normal todo arrives | Off by default. On: a push for every other new todo |
| Notifications | An agent updates a todo | No push for an update |
| Notifications | A todo comes back | No push when an agent reopens a todo or a deferred todo is due |
| Notifications | An agent replies | No push for the agent's chat reply to your answer or note |
| Notifications by project | One switch per project, named as in BB | No push of any kind for that project's todos. "Personal" is threads outside a project |
| Where todos show | Count on the sidebar's Todos icon | No number next to Todos. The page stays |
| Where todos show | Todos tab in a thread | No tab in the thread's side panel |
| Where todos show | Count above the composer | No chip above the message box |
| Where todos show | Count on thread rows | No count next to a thread in lists |
| Where todos show | Links on agents' reply lines | The reply line is plain text |
| Chat menus | Create a todo from a message | No row in a message's menu |
| Chat menus | Create a todo from selected text | No entry in the menu for selected text |
| Todo cards | Newest message under the title | Only the history shows it; a folded todo shows no message line |
| Todo cards | History | No history under a todo |
| Todo cards | Keep unsent answers in this browser | Nothing is kept, and kept answers are deleted |
| Keyboard | Shortcuts | Keys keep their usual job. Enter in a note starts a new line |
| Keyboard | List the shortcuts under the list | The keys work, unlisted |

The **Keyboard** section also holds the key for each shortcut, under its two switches.

## Limits

- **Answers are not authenticated.** Any caller of the plugin's `answer` RPC counts as you. Agents get no answer tool or command.
- **One user.** The queue belongs to the BB server's owner.
- **New sessions only.** Agent tools reach sessions that start after the install. A running session can use `bb todo`.

---

🤖 **For agents — format, tools, installation and verification**

## Todo format

| Field | Rule |
|---|---|
| `type` | `ask`, `decide`, `review`, `approve`, `do` or `fyi` |
| `priority` | `urgent`, `high` or `normal` (default) |
| `title` | The ask, one line |
| `recommendation` | The answer in one sentence. Required except for `fyi`. |
| `points` | Up to 3 supporting points |
| `options` | Up to 5. `decide` needs at least 2. `review`, `approve`, `do` and `fyi` get default options when none are given. |
| `recommended` | 1-based option number. Required with 2 or more options. |
| `questions` | Instead of `options` and `recommended`: up to 4 related questions, each `{ask, options, recommended}`. A question takes 2 to 5 options, or none for a typed answer. |
| `details` | Optional markdown, folded under the todo. Renders `ui` and `mermaid` blocks the way chat does. Cite a file by its absolute path and an issue, PR or doc as a Markdown link, so the user can open them. |

The layout is a Minto pyramid: the ask, the answer, then the support. Options must be mutually exclusive and cover every sensible choice. The plugin rejects duplicate labels and catch-all labels such as "Other", because the user can always type an answer.

Character limits per brevity preset:

| Field | Tight | Standard | Roomy |
|---|---|---|---|
| Title, question | 60 | 80 | 120 |
| Recommendation | 120 | 160 | 240 |
| Point | 90 | 120 | 180 |
| Option label | 32 | 40 | 60 |
| Option detail | 80 | 120 | 180 |
| Details | 800 | 1500 | 4000 |
| Update note | 100 | 120 | 160 |

A todo over a limit is rejected with every overage listed.

## Native tools and CLI

| Tool | CLI | Operation |
|---|---|---|
| `user_todo_add` | `bb todo add --spec '<json>'` | File a todo for this thread. Refused at the thread's cap. |
| `user_todo_update` | `bb todo update <id> --spec '<json>'` | Replace fields of an open todo. Needs a one-line `note` on what changed. |
| `user_todo_close` | `bb todo close <id> --reason '<why>'` | Withdraw a todo that is no longer needed. |
| `user_todo_reopen` | `bb todo reopen <id> --spec '<json>'` | Open an answered or withdrawn todo again. Needs a one-line `note` on why; other fields replace the stored ones. Refused for a dismissed todo, at the thread's cap, and when the setting is off. |
| `user_todo_list` | `bb todo list [--status open\|done\|all] [--all]` | List this thread's todos, or every thread's with `--all`. |
| | `bb todo show <id>` | Print one todo in full. |

A thread changes only its own todos. The bundled `todo-queue` skill explains how to write one.

## Answers and thread events

- **Answer message:** `[Todo #12 answered] decide: "<title>"`, then `Choice: option 2, "<label>"` and an optional `Note:`. A free-text answer arrives as `Answer:`. With several questions, each `Q1. <question>` line is followed by its own indented answer. The last line asks for the reply marker.
- **All or nothing:** the user answers every question of a todo in one go.
- **Note message:** `[Todo #12 note]`, with the same `Choice:` and `Note:` lines for what the user filled in, and a line saying the todo stays open. The agent reports the outcome with `user_todo_update`.
- **Question message:** `[Todo #12 question]`, sent when the user replies to text selected on a todo. The quote comes as `> ` lines, then the question. It says whether the todo is open or stays closed, and asks for a chat answer with the reply marker. The todo does not change; the question and the reply go into its history.
- **The user's words:** in each of these messages, and in a dismiss message with a note, a `---` line stands above and below what the user wrote. The plugin's own lines stay outside the rules.
- **Images:** pasted images follow the message's text as image parts. Each answer that has some says where they sit: `Images: images 1-2 attached to this message`.
- **Agent's chat reply:** the agent ends its chat reply to an answer or a note with the line `::todo-reply{id="12"}`, or `::todo-reply{id="12,14"}` for several. The chat shows it as a link to the todo. The older form `[Reply to todo #12]` still counts, as plain text. That reply is saved to the history of the todos it names, without the line (first 3,000 characters of its words; code blocks, `ui` and `mermaid` too, stay and show as in chat, unless one is longer than 8,000 characters and shows as [block]; lines that only drive a chat widget are left out). Replies saved before this change keep [block] in place of their code. The answer and note messages ask for the line, so sessions that started before the plugin's instructions said so use it too.
- **A reply without the line** goes to the todo whose answer or note that turn carried. A message queued behind a running turn counts from the moment it is dispatched, and arms only its own todo.
- **A marker is ignored** for another thread's todo and for a todo the user has sent nothing on.
- **Reopening:** the todo is open again under the same id with the next revision. The answer it was closed with moves into its history, and the agent reads it back in the tool's result. The user gets a push unless they turned that switch off.
- **Deferral:** `user_todo_list` shows `deferred by the user until <time>`. No message is sent to the thread.
- **Dismiss message:** `[Todo #12 dismissed]`, with an instruction to stop waiting.
- **Stale answer:** an answer names the revision the user saw. The plugin refuses it when the agent has updated the todo since.
- **Thread archived:** open todos stay open and show a marker. **Thread deleted:** open todos are withdrawn.

## Local installation

Use Node 24 and BB 0.51 with plugin SDK 0.6.216. In this directory, run `npm ci --include=dev`, `npm run build`, then `bb plugin install .`. Keep the source directory in place for a local-path installation.

## Layout and verification

| Path | Holds |
|---|---|
| `shared/model.ts` | Types, limits and the validation both sides use |
| `server.ts`, `server/` | Settings, tools, RPC, CLI, thread events, storage and rules |
| `app.tsx`, `components/`, `hooks/`, `lib/` | Page, tab, chip, row marker, cards, filters and sorting |
| `skills/todo-queue/` | The agent skill |
| `lib/references.ts` | Finds the references in a todo and writes them as links |
| `lib/keys.ts` | Which control a key press belongs to |
| `shared/keymap.ts`, `hooks/use-keymap.ts`, `components/keyboard-settings.tsx` | The keys of the shortcuts: defaults, matching, the line under the list, and the settings section that changes them |
| `lib/draft-store.ts` | Keeps an unsent answer in the browser |
| `lib/section-store.ts` | Remembers which todos have Details or History open |
| `components/project-notify-settings.tsx` | The Notifications by project section: one switch per project; the server keeps the muted projects. The last list read stays in memory, so the section shows it at once when Settings opens again |
| `hooks/use-todos.ts` | Reads the todo lists and the summary. The last rows of each list stay in memory for the browser session: a view that opens again shows them at once while a fresh read runs. A thread never read on its own gets its rows from the list of every thread |
| `shared/request.ts`, `server/requests.ts` | A request to file a todo about a chat message or a selected passage, and the text the agent reads for it |
| `shared/ui-settings.ts`, `hooks/use-ui-prefs.ts`, `components/switch-settings.tsx` | The switches for screens and menus: their sections on the settings page, their storage on the server, and how the app reads them |
| `components/todo-request-card.tsx` | The note card behind Create a todo |
| `components/image-strip.tsx` | Thumbnails of pasted images, opened full size |
| `components/quote-reply.tsx` | The Reply pill and box for text selected on a todo |
| `tests/` | Model, server, queue, reference and UI tests |
| `docs/screenshots/` | The example screenshots above |

Run `npm run typecheck` and `npm test`. The tests use BB's plugin SDK test host and a rendered app. For a live smoke test, run `bb todo add --spec '<json>'` in a thread, answer the todo on the Todos page, and confirm the answer message arrives in that thread.
