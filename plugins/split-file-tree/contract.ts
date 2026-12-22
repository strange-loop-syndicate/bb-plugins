import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { directoryChangeSchema } from "./directory-change";

export { directoryChangeSchema };

export const SKIP_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
]);

export const SKIP_FILE_NAMES = new Set([".DS_Store"]);

export const treeEntrySchema = z.object({
  name: z.string(),
  relativePath: z.string(),
  kind: z.enum(["file", "directory", "symlink"]),
});
export type TreeEntry = z.infer<typeof treeEntrySchema>;

export const workspaceSchema = z.object({
  kind: z.enum(["thread-storage", "workspace", "host"]),
  threadId: z.string().nullable(),
  environmentId: z.string().nullable(),
  projectId: z.string().nullable(),
  hostId: z.string(),
  rootPath: z.string(),
  rootName: z.string(),
  rootId: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const threadRootsSchema = z.object({
  threadRoot: workspaceSchema.nullable(),
  projectRoot: workspaceSchema.nullable(),
  homeRoot: workspaceSchema.nullable(),
  environmentPath: z.string().nullable().optional(),
  threadLabel: z.string().nullable(),
  projectLabel: z.string().nullable(),
  homeLabel: z.string().nullable(),
  threadError: z.string().nullable(),
  projectError: z.string().nullable(),
  homeError: z.string().nullable(),
});
export type ThreadRoots = z.infer<typeof threadRootsSchema>;

export const searchHitSchema = z.object({
  section: z.enum(["thread", "project", "home"]),
  rootId: z.string(),
  name: z.string(),
  relativePath: z.string(),
  kind: z.enum(["file", "directory", "symlink"]).optional(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

export const DEFAULT_EDITOR_CHANGED = "defaultEditorChanged";

export const rpcContract = defineRpcContract({
  threadRoots: {
    input: z.object({
      threadId: z.string().min(1).nullable(),
      projectId: z.string().min(1).nullable(),
    }).strict(),
    output: threadRootsSchema,
  },
  listDir: {
    input: z.object({
      rootId: z.string().min(1),
      relativePath: z.string(),
      showSkipped: z.boolean(),
      allowMissingRoot: z.boolean().optional(),
      fresh: z.boolean().optional(),
    }).strict(),
    output: z.object({ entries: z.array(treeEntrySchema) }),
  },
  searchFiles: {
    input: z.object({
      threadRootId: z.string().min(1).nullable(),
      projectRootId: z.string().min(1).nullable(),
      homeRootId: z.string().min(1).nullable().optional(),
      query: z.string().trim().min(1).max(256),
      showSkipped: z.boolean(),
      limit: z.number().int().min(1).max(100),
    }).strict(),
    output: z.object({ hits: z.array(searchHitSchema) }),
  },
  syncDirectoryWatch: {
    input: directoryChangeSchema,
    output: z.object({
      ok: z.literal(true),
      reset: z.boolean(),
      blocked: z.array(z.string()).max(256),
    }),
  },
  getDefaultEditor: {
    input: z.object({}).strict(),
    output: z.object({ defaultEditor: z.string() }),
  },
  setDefaultEditor: {
    input: z.object({ defaultEditor: z.string().max(256) }).strict(),
    output: z.object({ defaultEditor: z.string() }),
  },
});
