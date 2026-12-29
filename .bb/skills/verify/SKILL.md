---
name: verify
description: "Verify a built BB plugin UI page in a headless browser with fictional data and save a checked screenshot before review."
---

# Verify a BB plugin UI page

Check compiled `dist/app.js` and `dist/app.css` in a headless browser before review.

## Prerequisites

- **Repository edits:** pass `npm run typecheck`, `npm test`, and `npm run build`. Reload a plugin only when assigned.
- **Installed plugin:** read `dist/app.js` and `dist/app.css` without editing the install folder.

## Fictional loopback preview

1. Follow `browser-automation`: `open --backend local --headless --machine <host> --json`, `run`, `screenshot`, and `close`. Print `previewDirective` once on its own line. Use fresh refs after each change. Open trusted local pages only (`--no-sandbox`).
2. Copy `preview-template.mjs` (next to this file) into a disposable `/tmp` folder. Create fictional RPC replies in `/tmp` using `example.test` and zero real names, threads, or accounts.
3. Run `node /tmp/<dir>/preview-template.mjs <plugin-dir> <replies.json> [slot-id]`. It binds `127.0.0.1` via `<plugin-dir>/node_modules/vite`, sets `globalThis.__bbPluginRuntime`, loads `dist/app.css` and `dist/app.js`, and prints `PREVIEW_URL`.
4. Open `PREVIEW_URL` in the headless session.

## Live BB and visit limits

- Never sign in to live BB, run `bb access pair`, read auth files, or change sign-in settings. If live BB shows `"Sign in to this bb"`, stop and file that gate image apart.
- Exclude live Todo Queue, feed rows, and other threads. Use disposable threads for panels. Make no live clicks, toggles, selects, or key inputs. Stop on unexpected navigation.

## Check and clean up

1. Confirm expected headings, enabled controls, zero `role="alert"`, zero console or page errors, and zero live names in the snapshot.
2. Inspect the temp JPEG before copying it to the result folder.
3. Close the session (retry once if `close` fails), stop Vite, delete `/tmp` files, and confirm no browser process remains.
