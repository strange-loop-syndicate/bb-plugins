import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { directoryChangeSchema, treeEntrySchema } from "./contract";

export const hostSignals = {
  directoriesChanged: { payload: directoryChangeSchema },
};

export const hostContract = defineRpcContract({
  getHomeDirectory: {
    input: z.object({}).strict(),
    output: z.object({ homePath: z.string() }).strict(),
  },
  listDirectory: {
    input: z.object({
      rootPath: z.string().min(1),
      relativePath: z.string(),
      showSkipped: z.boolean(),
      allowMissingRoot: z.boolean().optional(),
    }).strict(),
    output: z.object({ entries: z.array(treeEntrySchema) }).strict(),
  },
  searchDirectory: {
    input: z.object({
      rootPath: z.string().min(1),
      query: z.string().trim().min(1).max(256),
      showSkipped: z.boolean(),
      allowMissingRoot: z.boolean().optional(),
      excludePaths: z.array(z.string().min(1)).max(16).optional(),
      limit: z.number().int().min(1).max(100),
    }).strict(),
    output: z.object({
      hits: z.array(
        z.object({
          name: z.string(),
          relativePath: z.string(),
          kind: z.enum(["file", "directory", "symlink"]),
          score: z.number(),
        }),
      ),
    }).strict(),
  },
  syncDirectoryWatch: {
    input: directoryChangeSchema.extend({ rootPath: z.string().min(1) }),
    output: z.object({
      ok: z.literal(true),
      reset: z.boolean(),
      blocked: z.array(z.string()).max(256),
    }),
  },
});
