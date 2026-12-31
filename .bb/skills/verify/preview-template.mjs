#!/usr/bin/env node
// Loopback Vite harness that mounts a compiled BB plugin UI with fictional RPC replies.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [pluginArg, repliesArg, slotId = ""] = process.argv.slice(2);
if (!pluginArg) {
  console.error("Usage: node preview-template.mjs <plugin-dir> [replies.json] [slot-id]");
  process.exit(1);
}
const pluginDir = resolve(pluginArg);
const appJs = join(pluginDir, "dist/app.js");
const appCss = join(pluginDir, "dist/app.css");
const viteEntry = join(pluginDir, "node_modules/vite/dist/node/index.js");
for (const req of [appJs, appCss, viteEntry]) {
  if (!existsSync(req)) {
    console.error(`Missing required file: ${req}`);
    process.exit(1);
  }
}

const defaultReplies = { example: { site: "https://example.test", account: "alex@example.test" } };
const replies = repliesArg ? JSON.parse(readFileSync(resolve(repliesArg), "utf8")) : defaultReplies;
const hasZod = existsSync(join(pluginDir, "node_modules/zod"));
const cssText = readFileSync(appCss, "utf8");
const jsText = readFileSync(appJs, "utf8");

const entrySource = `
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
${hasZod ? 'import * as zod from "zod";' : "const zod = undefined;"}

const REPLIES = ${JSON.stringify(replies)};
const SLOT_ID = ${JSON.stringify(slotId)};
const noop = () => {};
const rpcClient = {
  call: async (method) => {
    if (Object.hasOwn(REPLIES, method)) return structuredClone(REPLIES[method]);
    throw new Error("Unmocked RPC method: " + method);
  },
};
const settingsStub = { value: {}, set: async () => {} };
const bbContext = {};
const sdkStub = {};
const runtime = {
  react: React, jsxRuntime, ...(zod ? { zod } : {}),
  loadRuntimeSlot: async (name) => runtime[name],
  pluginSdkApp: {
    definePluginApp: (fn) => fn,
    useRpc: () => rpcClient,
    useRealtime: noop, useRealtimeConnectionState: () => "connected",
    useSettings: () => settingsStub,
    useBbContext: () => bbContext, useBbNavigate: () => noop, useSdk: () => sdkStub,
    experimental_usePluginId: () => "example-plugin",
  },
};
globalThis.__bbPluginRuntime = runtime;

const mod = await import("/@plugin-app.js");
const register = typeof mod.default === "function" ? mod.default : mod.default?.register;
const registered = [];
const slots = new Proxy({}, { get: () => (item) => registered.push(item) });
if (typeof register === "function") register({ slots });

const chosen = (SLOT_ID ? registered.find((s) => s?.id === SLOT_ID) : registered[0]) ?? null;
const root = document.getElementById("root");
if (!chosen?.component) {
  root.textContent = "No matching plugin slot found.";
} else {
  createRoot(root).render(React.createElement(
    "div", { style: { maxWidth: 880, margin: "24px auto", padding: 20 } },
    chosen.title ? React.createElement("h1", { style: { fontSize: 20, fontWeight: 600, marginBottom: 4 } }, chosen.title) : null,
    chosen.description ? React.createElement("p", { style: { fontSize: 13, color: "var(--muted-foreground)", marginBottom: 16 } }, chosen.description) : null,
    React.createElement(chosen.component)
  ));
}
`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Plugin Preview (example.test)</title>
<style>:root{--background:#fff;--foreground:#111827;--border:#d1d5db;--popover:#fff;--accent:#f3f4f6;--muted-foreground:#6b7280;--destructive:#b91c1c;--radius:8px;--radius-md:6px;--radius-lg:8px;--shadow-md:0 4px 12px rgba(0,0,0,.1)}body{margin:0;font-family:system-ui,sans-serif;background:var(--background);color:var(--foreground)}</style>
<link rel="stylesheet" href="/@plugin-app.css" /></head>
<body><main id="root" data-bb-plugin-root></main><script type="module" src="/@preview-entry.mjs"></script></body></html>`;

const cacheDir = mkdtempSync(join(tmpdir(), "bb-preview-vite-"));
const { createServer } = await import(pathToFileURL(viteEntry).href);
const server = await createServer({
  configFile: false, root: pluginDir, cacheDir, logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
  plugins: [{
    name: "bb-plugin-preview",
    resolveId(id) { if (id === "/@preview-entry.mjs" || id === "/@plugin-app.js") return id; },
    load(id) {
      if (id === "/@preview-entry.mjs") return entrySource;
      if (id === "/@plugin-app.js") return jsText;
    },
    configureServer(srv) {
      srv.middlewares.use((req, res, next) => {
        if (req.url === "/@plugin-app.css") { res.setHeader("Content-Type", "text/css"); res.end(cssText); return; }
        if (req.url === "/" || req.url === "/index.html") { res.setHeader("Content-Type", "text/html"); res.end(html); return; }
        next();
      });
    },
  }],
});

await server.listen();
console.log(`PREVIEW_URL=http://127.0.0.1:${server.httpServer.address().port}/`);
const cleanCache = () => { try { rmSync(cacheDir, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanCache);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanCache(); server.close().finally(() => process.exit(0)); });
