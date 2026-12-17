import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearEditorPluginCacheForTests,
  discoverRunningEditorPlugins,
  matchingEditorPlugins,
  parsePluginFileOpeners,
  resolveDefaultEditor,
} from "../lib/editor-plugins";

describe("parsePluginFileOpeners", () => {
  it("parses inline extension arrays and skips hidden openers with empty extensions", () => {
    const bundle = `
      var app = definePluginApp(e => {
        e.slots.fileOpener({id:"docs",title:"Markdown",extensions:["md","mdx","markdown"],component:A});
        e.slots.fileOpener({id:"hidden-preview",title:"Hidden",extensions:[],component:B});
      });
    `;
    const openers = parsePluginFileOpeners("simple-notes", "Docs", bundle);
    expect(openers).toEqual([
      {
        pluginId: "simple-notes",
        pluginName: "Docs",
        openerId: "docs",
        title: "Markdown",
        extensions: ["md", "mdx", "markdown"],
        filenames: [],
      },
    ]);
  });

  it("resolves Object.keys(map) extension and filename variables as in monaco-editor", () => {
    const bundle = `
      var qe={ts:"typescript",tsx:"typescript",md:"markdown",json:"json"},
          Xe=Object.keys(qe).filter(e=>!Ht.has(e)),
          Ye={dockerfile:"dockerfile",".env":"shell",".env.*":"shell"},
          ke=Object.keys(Ye);
      e.slots.fileOpener({id:"monaco",title:"File Editor",extensions:Xe,experimental_filenames:ke,component:wn});
    `;
    const openers = parsePluginFileOpeners("monaco-editor", "File Editor", bundle);
    expect(openers).toHaveLength(1);
    expect(openers[0]).toEqual({
      pluginId: "monaco-editor",
      pluginName: "File Editor",
      openerId: "monaco",
      title: "File Editor",
      extensions: ["ts", "tsx", "md", "json"],
      filenames: ["dockerfile", ".env", ".env.*"],
    });
  });

  it("parses /next/app slots.register(fileOpener, ...) registrations", () => {
    const bundle = `
      var fo = "@bb/fileOpener";
      ctx.slots.register(fo, {id:"office",title:"Office Viewer",extensions:["docx","xlsx"],component:View});
    `;
    const openers = parsePluginFileOpeners("office-viewer", "Office Viewer", bundle);
    expect(openers).toEqual([
      {
        pluginId: "office-viewer",
        pluginName: "Office Viewer",
        openerId: "office",
        title: "Office Viewer",
        extensions: ["docx", "xlsx"],
        filenames: [],
      },
    ]);
  });

  it("expands spread arrays and decodes unicode escapes in opener titles", () => {
    const bundle = `
      var af=["csv","tsv"],
          Ug=["xlsx","xls",...af],
          zx=["png","jpg"],
          Hx=["mp4"],
          Ux=[...zx,...Hx];
      e.slots.fileOpener({id:"spreadsheet",title:"Office Viewer",extensions:Ug,component:S});
      e.slots.fileOpener({id:"media",title:"Office Viewer \\u2014 media",extensions:Ux,component:M});
    `;
    const openers = parsePluginFileOpeners("office-viewer", "Office Viewer", bundle);
    expect(openers).toEqual([
      {
        pluginId: "office-viewer",
        pluginName: "Office Viewer",
        openerId: "spreadsheet",
        title: "Office Viewer",
        extensions: ["xlsx", "xls", "csv", "tsv"],
        filenames: [],
      },
      {
        pluginId: "office-viewer",
        pluginName: "Office Viewer",
        openerId: "media",
        title: "Office Viewer — media",
        extensions: ["png", "jpg", "mp4"],
        filenames: [],
      },
    ]);
  });
});

describe("matchingEditorPlugins", () => {
  const openers = [
    {
      pluginId: "monaco-editor",
      pluginName: "File Editor",
      openerId: "monaco",
      title: "File Editor",
      extensions: ["ts", "md", "json"],
      filenames: ["dockerfile", ".env", ".env.*"],
    },
    {
      pluginId: "md-editor",
      pluginName: "Markdown PRO",
      openerId: "md-pro",
      title: "Markdown PRO",
      extensions: ["md", "markdown"],
      filenames: [],
    },
    {
      pluginId: "office-viewer",
      pluginName: "Office Viewer",
      openerId: "office",
      title: "Office Viewer",
      extensions: ["docx", "xlsx"],
      filenames: [],
    },
  ];

  it("matches all editors claiming a file extension", () => {
    expect(matchingEditorPlugins(openers, "notes/plan.md").map((o) => o.title)).toEqual([
      "File Editor",
      "Markdown PRO",
    ]);
    expect(matchingEditorPlugins(openers, "report.docx").map((o) => o.title)).toEqual([
      "Office Viewer",
    ]);
    expect(matchingEditorPlugins(openers, "archive.bin")).toEqual([]);
  });

  it("routes claimed filenames and wildcard filename patterns first", () => {
    expect(matchingEditorPlugins(openers, ".env.production").map((o) => o.title)).toEqual([
      "File Editor",
    ]);
    expect(matchingEditorPlugins(openers, "Dockerfile").map((o) => o.title)).toEqual([
      "File Editor",
    ]);
  });

  it("picks configured default editor when supported and falls back to first matching editor", () => {
    expect(resolveDefaultEditor(openers, "notes.md", "")?.title).toBe("File Editor");
    expect(resolveDefaultEditor(openers, "notes.md", "md-editor/md-pro")?.title).toBe(
      "Markdown PRO",
    );
    // Configured Markdown PRO does not handle .ts -> falls back to 1st matching editor.
    expect(resolveDefaultEditor(openers, "app.ts", "md-editor/md-pro")?.title).toBe("File Editor");
    expect(resolveDefaultEditor(openers, "archive.bin", "md-editor/md-pro")).toBeNull();
  });
});

describe("discoverRunningEditorPlugins", () => {
  beforeEach(() => {
    clearEditorPluginCacheForTests();
  });

  it("discovers running compatible plugins, excludes self and disabled plugins, and caches by hash", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes("monaco")) {
        return new Response(
          `e.slots.fileOpener({id:"monaco",title:"File Editor",extensions:["ts","md"],component:C})`,
        );
      }
      return new Response(`export default {}`);
    }) as unknown as typeof fetch;

    const sdk = {
      plugins: {
        list: vi.fn(async () => ({
          plugins: [
            {
              id: "split-file-tree",
              name: "Split File Tree",
              enabled: true,
              status: "running",
              app: { hasApp: true, bundle: { compatible: true, hash: "self1", jsUrl: "/self.js" } },
            },
            {
              id: "monaco-editor",
              name: "File Editor",
              enabled: true,
              status: "running",
              app: { hasApp: true, bundle: { compatible: true, hash: "m1", jsUrl: "/monaco.js" } },
            },
            {
              id: "md-editor",
              name: "Markdown PRO",
              enabled: false,
              status: "disabled",
              app: { hasApp: true, bundle: { compatible: true, hash: "md1", jsUrl: "/md.js" } },
            },
          ],
        })),
      },
    } as unknown as Parameters<typeof discoverRunningEditorPlugins>[0];

    const first = await discoverRunningEditorPlugins(sdk, "split-file-tree", fetchMock);
    const second = await discoverRunningEditorPlugins(sdk, "split-file-tree", fetchMock);

    expect(first).toHaveLength(1);
    expect(first[0].title).toBe("File Editor");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
