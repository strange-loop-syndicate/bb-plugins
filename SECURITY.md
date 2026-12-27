# Security

## Report a problem

Please do not open a public issue for a security problem.

1. Open the repository's **Security** tab on GitHub.
2. Choose **Report a vulnerability**.
3. Say which plugin and version, what you did, and what happened.

The report stays private between you and the maintainers.

## What to know before you install

- **Plugins run on your BB server** with the access BB gives a plugin. Read the code of a plugin you do not trust yet.
- **Todo Queue: answers are not authenticated.** Any caller of the plugin's `answer` RPC counts as you. The plugin gives agents no answer tool and no answer command.
- **Todo Queue: never put a secret in a todo.** Todos and answers are stored and sent to the thread as plain text.
- **Google Drive: one BB server, one trust zone.** Connected accounts are open to every agent session where the plugin's tools are available. Choosing an account routes a call. It does not isolate users.
- **Google Drive: tokens stay on the server.** The OAuth client secret is a BB secret setting. Refresh tokens are in an owner-only file in the plugin's private folder.
- **Project Kit: a role is an instruction.** Every new session of a thread with the role gets the text. Read a text from someone else before you save it.
- **Project Kit: saves are not authenticated.** Any caller of the plugin's RPC counts as you and can change a role, a rule or the role of a thread. The plugin gives agents no tool and no command for that. Its one command starts a child thread with a role that you wrote.
- **Project Kit: thread data gives no role.** An agent can write the plugin data of its thread. The plugin ignores a role in it.
- **Project Kit: skill rules are not access control.** They decide which skills BB offers to a session. An agent that can read the disk can still open the files.

## Supported versions

Fixes go to the latest commit on `main`.
