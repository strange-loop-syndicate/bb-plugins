# bb-plugins

BB plugins maintained by Strange Loop Syndicate.

## Plugins

[Google Drive](./plugins/google-drive/README.md) connects multiple Google accounts and lets BB agents read, create, and update Docs, Sheets, and Slides.

[Todo Queue](./plugins/todo-queue/README.md) lets BB agents queue what they need from you as short todos with a recommended option. You answer in the thread or from one page.

## Installation

Run this on a BB server with Git access to this private repository. Name the plugin with `--plugin`.

```sh
bb plugin install git:github.com/strange-loop-syndicate/bb-plugins@main --plugin google-drive
```

---

🤖 **For maintainers**

Each plugin has its own directory under `plugins/`, with its own package, dependencies, and setup instructions. Register each plugin's name and relative directory in the [collection manifest](./.bb/plugins.json).
