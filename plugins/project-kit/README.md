# Project Kit for BB

**Give your threads a role, and choose which threads get each skill.**

- **A role** is a name and one instruction text. BB puts the full text into the instructions of the thread. The agent has it from its first message and reads no extra file.
- **A skill** goes to the threads that you choose: by role, by project, or by both.

![The Overview tab: a summary, and each skill with the roles that get it](docs/screenshots/overview.png)

*The data is made up.*

## Install

You need BB 0.52 or newer. Run this in the plugin's folder, with Node 24:

```sh
npm ci --include=dev
npm run build
bb plugin install .
```

Keep the folder. BB loads the plugin from it.

## Roles

1. Open **Project Kit** in the sidebar. Press **+ New role**, write a name and the instruction, and save. The limit is 32,768 characters.
2. **For a new thread,** write your message first. Press **+** in the message box, pick **Choose a role…** and then, for example, **Send as Reviewer**. BB sends the message, and the new thread has the role from it. The normal send button starts a thread without a role.
3. **For an open thread,** click the role name beside the model picker, or press **+** and pick **Choose a role…**. Choose another role, or **Clear role**. The **Role** row in the Info panel of the thread does the same.

On a phone, BB shows the model picker and the role after a tap into the message box.

**When a change of a role takes effect:** a new thread has the current role from its first message. An open thread keeps the role text that it has until you use **Apply now** in its role picker.

**Apply now** works on Claude Code and Codex. BB restarts the session and compacts the chat, so the agent keeps a summary of it. The thread must be idle, with no queued message, no open question and no background task. With another agent, for example Antigravity, only a new thread gets the role.

**A fork or a side chat** keeps the role that its source thread had at the time of the fork. If the source had no role, the fork has none.

**If the plugin cannot read a role,** your message still goes out. The instructions of the thread then say that its role is missing, and **Role missing** stands beside the model picker.

**A deleted role** leaves its threads without a role, as with any other change. It also goes out of the list of each skill.

## Start a child thread with a role

An agent that leads other threads runs this inside its thread:

```sh
bb project-kit start --role Reviewer --title "Check the index" --prompt "$(cat brief.md)"
```

`bb project-kit start --help` lists the other options. A wrong name prints the list of roles. There is no command that changes a role text or the role of the agent's own thread.

## Skills

**A skill is for everyone, or it has a list.** The list names roles and projects: "Reviewer in all projects", "Every thread in Books" or "Chief in Books". One fitting entry is enough. A skill with an empty list reaches no thread.

| Tab | Shows |
|---|---|
| **Overview** | All skills at one look: how many are for everyone, limited, or reach no thread. One table by role and one by project. It is for reading only |
| **Roles** | The skills of one role: in all projects, and in one project only |
| **Projects** | The skills of one project: for all its threads, and for one role in it |
| **Skills** | Each skill and who gets it. Filter by role and by project to see what such a thread gets, and why |

The page opens with **Overview**. You can add and remove skills in each other tab. In **Roles** and **Projects**, a folded list shows the skills that everyone gets.

![The Skills tab: each skill says who gets it](docs/screenshots/skills.png)

**When a change of a skill takes effect:** an idle thread on Claude Code or Codex gets the change with its next message. You press nothing. One exception: an open Codex thread can miss a skill that you take away and then give back. Stop the idle thread, and its next message brings the skill. A thread that is at work can keep its old skills until BB ends its session. An Antigravity thread keeps its first skills, so start a new one.

**To limit a skill that everyone gets,** press **Limit…** in the **Skills** tab, or add it to a role or a project in **Roles** or **Projects**. The page first asks if it must limit the skill. The change is one step.

### Link your shared skills

BB gives each skill in its shared folder (`skills` in the BB data folder) to every thread, except where a project has its own skill with the same name. A plugin cannot change that. To limit these skills, keep them in one Git repository with one folder for each skill, and link it:

1. In the plugin's folder, run `ln -s /path/to/skills-repository skills`. Threads notice nothing, because the shared copies still win.
2. Open the **Skills** tab. Choose who gets each skill. Use **Everyone** for a skill that all threads need.
3. Move BB's shared `skills` folder to another place. Your choices work from now on.

**To go back,** put the shared folder back. The repository stays as it is: you edit, commit and pull there, and the plugin reads the result. A new skill in it reaches no thread until you choose who gets it.

## Limits

- **This is not access control.** Your choices decide which skills BB offers to a session. An agent that can read the disk can still open the files.
- **Saves are not authenticated.** Any program that can call your BB server can change a role, who gets a skill, or a thread's role. It can also use Apply now. See [SECURITY.md](../../SECURITY.md).
- **The page shows two places:** the plugin's own folder and BB's shared folder. BB can also find skills in a project, in the folders of its setting `sharedSkillRoots` and in other plugins. A copy there with the same name can win.
- **A message at the moment of a session end can lose its turn.** Apply now ends a session, and so does a change of skills on Claude Code. The plugin checks directly before it that the thread is idle. A message that arrives while BB ends the session stops with it. The end normally takes about a second or less. For a thread that controls a desktop browser it can take up to 10 seconds, because BB first takes that control back. Send the message again.
- **A fork during a child start can get a later role.** BB holds the news of a fork while a `bb project-kit start` is open. If the source gets another role in that moment, the fork has the new one.
- **While the plugin is off,** no thread gets a role or a skill from it.
- **Agents that run inside the BB server** get the role text, but BB gives them no skills from a plugin. Claude Code, Codex and Antigravity run on a machine and get both.

---

🤖 **For maintainers and agents: behavior, storage and checks**

| Path | Holds |
|---|---|
| `server.ts` | The instructions and skills of a session, RPC, the start command |
| `apply.ts` | The end of an idle session after a change of skills, and Apply now for a role |
| `store.ts` | The database: roles, who gets each skill, the role of each thread |
| `skill-check.ts` | BB's own rules for a loadable skill |
| `contract.ts` | RPC schemas, and the sentences that more than one place shows |
| `app.tsx`, `overview.tsx`, `skills.tsx` | The page with its four tabs. BB's settings show the same page |
| `composer.tsx` | The role beside the model picker, in the Info panel and in the picker |
| `app.css` | The styles |
| `icon.svg` | The icon of the plugin. Its source is below |
| `skills` | Your skills or a link to them. Git ignores it |

- **Session:** `bb.agents.contributeInstructions` returns the role text without changes. `bb.agents.configure` returns the skills with an entry that fits, and no tools. They are separate, so an error in an entry or a skill leaves the role whole.
- **Thread data is not trusted.** The thread's agent can write it. The plugin keeps each thread's role in its own database and never reads a role from thread data. The start command puts a random one-time ticket there. The first session of the child redeems it.
- **New thread:** the picker sends the message with the role ID as plugin data (`composer.submit`). The `message.dispatch` hook gives that role to the thread of the message before its first session. The hook lets a message without this data pass. If it cannot give the role, BB shows the error and keeps the message in the message box.
- **Child thread:** the start command reads the role of the child after the start. It ends with an error if the child has none.
- **One bad skill:** BB rejects all skills of a plugin when one name is not loadable. `skill-check.ts` leaves such a skill out. Compare it with BB's rules after a BB update.
- **Same name:** BB prefers a project copy, then its shared folder, then the user folders of `sharedSkillRoots`, then a plugin copy.
- **Role that cannot be read:** the instruction callback returns the notice `ROLE_MISSING` instead of the role. BB asks for the instructions with each message, so the message box shows the state of the last message.
- **Everyone or a list:** `setRules` saves the whole list of one skill. The page also sends the list that it showed. The server compares it with the stored list in the same database step, and refuses when they differ.
- **Overview:** `overview.tsx` applies the lists in the browser, with the same rule as `skillsOf` in `store.ts`. A test compares both tables with the skills that the server gives to a thread. Change both places together.
- **A changed skill in an open thread:** Codex reads its skills with each message. Claude Code reads them when its session starts, and BB keeps the session while another thread works in the same folder. So a change calls `threads.stop` for each idle Claude Code thread that gets other skills by it, for all of them at the same time. The save answers after that. A skill that BB cannot load does not count. The next message starts a new session. BB ends an idle session in the same way after some time. For a thread without a session the call does nothing. An error of one thread goes to the log of the plugin.
- **Apply now** is `threads.stop` and then `threads.compact`. Compaction alone does not bring a new role. If BB refuses the compaction, the picker shows the error, and you can press again.
- **Place of the role:** BB puts plugin controls beside the send button. `app.css` moves the role to the model picker with BB's attribute `data-plugin-composer-action-plugin`. If BB renames it, the role stands beside the send button again.

- **Icon:** `users-star` (outline) from [Tabler Icons](https://github.com/tabler/tabler-icons), with thinner lines as in BB. [MIT License](https://github.com/tabler/tabler-icons/blob/main/LICENSE), Copyright (c) 2020-2026 Paweł Kuna.

```sh
npm run typecheck
npm test
npm run build
```

`npm run build` needs BB on the machine. The typecheck and the tests do not.
