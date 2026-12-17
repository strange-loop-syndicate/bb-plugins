import { z } from "zod";

export const directoryChangeSchema = z.object({
  watchId: z.string().uuid(),
  rootId: z.string().min(1),
  relativePaths: z.array(z.string().max(4096)).max(256),
  changedPaths: z.array(z.string().max(4096)).max(256).optional(),
}).strict();
