# BB plugins by Strange Loop Syndicate

Plugins for [BB](https://getbb.app), the agentic IDE. Each one gives your agents new tools and gives you a screen to work with them.

## Plugins

| Plugin | What you get | Needs |
|---|---|---|
| [Todo Queue](plugins/todo-queue/README.md) | Agents file what they need from you as short todos with a recommended answer. You answer with a click, in the thread or on one page for all threads. | BB 0.51 or newer |
| [Split File Tree](plugins/split-file-tree/README.md) | Vertical two-panel file tree that follows the active thread: thread files on top, project files below, built-in preview on click, available editor plugins on right-click. | BB 0.52 or newer |
| [Project Kit](plugins/project-kit/README.md) | Give a thread a role: one instruction text that you write once. Choose which roles and projects get each skill. | BB 0.52 or newer |
| [Google Drive](plugins/google-drive/README.md) | Agents read, create and update Docs, Sheets and Slides in the Google accounts you connect. | BB 0.47 or newer, your own Google OAuth client |

![The Todo Queue page: todos from every thread, with filters, counts and one todo selected](plugins/todo-queue/docs/screenshots/todos-page.png)

*Todo Queue: one page for what every thread needs from you. The data is made up.*

## Install

You need a running BB server, Git and Node 24.

```sh
git clone https://github.com/strange-loop-syndicate/bb-plugins.git
cd bb-plugins/plugins/todo-queue    # or plugins/google-drive
npm ci --include=dev
npm run build
bb plugin install .
```

- **Keep the folder.** BB loads the plugin from it.
- **Start a new session.** Agent tools reach sessions that start after the install.
- **Google Drive needs setup.** Its [README](plugins/google-drive/README.md#setup) walks through the Google OAuth client.
- **`bb plugin install git:…` does not work here yet.** See [Why a folder install](#why-a-folder-install).

## Update and remove

```sh
cd bb-plugins && git pull
cd plugins/todo-queue
npm ci --include=dev
npm run build
bb plugin reload todo-queue
```

- **Remove:** `bb plugin remove todo-queue`. This also deletes what the plugin stored, such as your todos.

## Your data

- **Todo Queue** keeps todos on your BB server. It makes no network calls.
- **Google Drive** talks only to Google's APIs, with the OAuth client you create. Tokens stay on your BB server.
- **Project Kit** keeps roles, rules and the role of each thread on your BB server. It makes no network calls.
- **No telemetry** in any of these plugins.

## Help and feedback

- **Bug or idea:** open an [issue](https://github.com/strange-loop-syndicate/bb-plugins/issues).
- **Security problem:** report it privately. [SECURITY.md](SECURITY.md) says how.
- **Pull requests** are welcome. Run the plugin's checks first; the table below lists them.

## License

[MIT](LICENSE).

---

🤖 **For maintainers and agents — layout, checks and conventions**

## Layout

| Path | Holds |
|---|---|
| `plugins/<name>/` | One plugin: its own `package.json`, lockfile, source, tests and README |
| `.bb/plugins.json` | The collection manifest. It maps each plugin name to its folder |
| `plugins/<name>/PLUGIN_OVERVIEW.md` | The text BB shows on the plugin's page |
| `plugins/<name>/skills/` | Agent skills the plugin ships, where it has any |
| `.bb/skills/verify/` | Agent skill and loopback preview template to check a built plugin UI page with fictional data |

Plugins share no code and no dependencies. Change one without building the other.

## Checks

Run these in the plugin's folder after `npm ci --include=dev`.

| Plugin | Typecheck | Tests | Build |
|---|---|---|---|
| `todo-queue` | `npm run typecheck` | `npm test` | `npm run build` |
| `split-file-tree` | `npm run typecheck` | `npm test` | `npm run build` |
| `project-kit` | `npm run typecheck` | `npm test` | `npm run build` |
| `google-drive` | `npm run typecheck` | `npm test` | `npm run build` |

`npm run build` calls `bb plugin build`, so it needs BB on the machine. The typecheck and the tests do not.

Before review, follow [.bb/skills/verify/SKILL.md](.bb/skills/verify/SKILL.md) to verify the built plugin UI in a headless browser with fictional data.

## Adding a plugin

1. Create `plugins/<name>/` with its own `package.json`. Set `bb.name`, `bb.description`, `bb.server` and `bb.app`.
2. Pin `@get-bb/plugin-sdk` to an exact version and commit the lockfile.
3. Add `{ "name": "<name>", "source": "./plugins/<name>" }` to `.bb/plugins.json`.
4. Write the plugin's `README.md` and `PLUGIN_OVERVIEW.md`, and add a row to both tables in this file.

## Conventions

- **Two layers in every README.** The top is for people: what the plugin does and how to use it. Below a divider comes the part for agents and maintainers: formats, tools, storage, verification.
- **Screenshots use made-up data.** No real project, thread, host or account names.
- **Tests use example data.** Addresses end in `example.test` or `example.com`. No real ids, paths or keys.
- **No secrets in the repository.** A plugin reads credentials from BB settings at run time.

## Why a folder install

This repository stores its history with SHA-256 object ids. BB 0.51 installs from Git only when the ids are SHA-1: `bb plugin install git:github.com/strange-loop-syndicate/bb-plugins@main --plugin <name>` stops with `git ls-remote returned invalid object id`. A clone and a folder install avoid that check.
