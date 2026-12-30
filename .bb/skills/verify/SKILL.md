---
name: verify
description: "Verify a built BB plugin UI in a headless browser with fictional data and save a checked screenshot."
---

# Verify a BB plugin UI page

## Prerequisites

- **Repo edits:** pass `npm run typecheck`, `npm test`, `npm run build`. Reload only when assigned.
- **Installed plugin:** read `dist/app.js` and `dist/app.css` read-only.

## Fictional loopback preview

1. Use `browser-automation`: `open --backend local --headless --machine <host> --json`, `run`, `screenshot`, `close`. Print `previewDirective` alone once. Refresh refs after changes. Open trusted local pages only; the browser has no sandbox.
2. Copy `preview-template.mjs` (beside this file) to `/tmp/<dir>`. Write `replies.json` there as `{"<method>": <value>}` matching the RPC contract, using `example.test` and zero real names, threads, or accounts. Missing keys throw `Unmocked RPC method: <name>`.
3. Start `node /tmp/<dir>/preview-template.mjs <plugin-dir> <replies.json> [slot-id]` in the background (e.g., BB `task`); read `PREVIEW_URL` from stdout. Find `slot-id` in `app.tsx` or `dist/app.js` slot registration; omit for the first slot.
4. In `run`, attach `console` and `pageerror` listeners before `goto(PREVIEW_URL, { waitUntil: "networkidle0" })` (from `about:blank` on reuse).

## Live BB and visit limits

- Never sign in to live BB, run `bb access pair`, read auth files, or change sign-in settings. On `"Sign in to this bb"`, stop and file that gate image apart.
- Exclude live Todo Queue, feeds, and other threads; use disposable threads for panels. Make no live clicks or inputs. Stop on unexpected navigation.

## Check and clean up

1. Confirm headings, enabled controls, zero `role="alert"`, zero console/page errors, and zero live names.
2. Inspect the temp JPEG before copying to the result folder.
3. Close session (retry once), stop Vite with `SIGTERM` (removes `/tmp/bb-preview-vite-*`), delete `/tmp` files, and check no `preview-template`, `headless_shell`, `chrome`, or `chromium` process remains (ignore BB's host worker).
