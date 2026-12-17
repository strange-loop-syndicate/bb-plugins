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
  threadLabel: z.string().nullable(),
  projectLabel: z.string().nullable(),
  threadError: z.string().nullable(),
  projectError: z.string().nullable(),
});
export type ThreadRoots = z.infer<typeof threadRootsSchema>;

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
  syncDirectoryWatch: {
    input: directoryChangeSchema,
    output: z.object({
      ok: z.literal(true),
      reset: z.boolean(),
      blocked: z.array(z.string()).max(256),
    }),
  },
});
