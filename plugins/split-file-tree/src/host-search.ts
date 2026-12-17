import { readdir } from "node:fs/promises";
import path from "node:path";
import type { TreeEntry } from "../contract";
import { shouldSkip } from "./ignore";
import { resolveRealUnderRoot } from "./paths";

const MAX_VISITED_DIRS = 2000;
const MAX_VISITED_ENTRIES = 20_000;

export interface HostSearchHit {
  name: string;
  relativePath: string;
  score: number;
}

function isMissingError(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

function scoreMatch(name: string, relativePath: string, queryLower: string): number {
  const nameLower = name.toLowerCase();
  const pathLower = relativePath.toLowerCase();
  if (nameLower === queryLower) return 100;
  if (nameLower.startsWith(queryLower)) return 80;
  if (nameLower.includes(queryLower)) return 60;
  if (pathLower.includes(queryLower)) return 40;
  return 0;
}

/**
 * Bounded breadth-first file search under a single root on the owning host.
 * Skips hidden and ignored folders unless `showSkipped` is enabled.
 */
export async function searchHostDirectory(args: {
  rootPath: string;
  query: string;
  showSkipped: boolean;
  allowMissingRoot?: boolean;
  limit: number;
}): Promise<{ hits: HostSearchHit[] }> {
  const queryLower = args.query.trim().toLowerCase();
  if (queryLower.length === 0) return { hits: [] };

  let realRoot: string;
  try {
    realRoot = await resolveRealUnderRoot(args.rootPath, "");
  } catch (cause) {
    if (args.allowMissingRoot && isMissingError(cause)) return { hits: [] };
    throw cause;
  }

  const queue: Array<{ abs: string; rel: string }> = [{ abs: realRoot, rel: "" }];
  const hits: HostSearchHit[] = [];
  let visitedDirs = 0;
  let visitedEntries = 0;

  while (queue.length > 0 && visitedDirs < MAX_VISITED_DIRS && visitedEntries < MAX_VISITED_ENTRIES) {
    const current = queue.shift()!;
    visitedDirs += 1;

    let dirents;
    try {
      dirents = await readdir(current.abs, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of dirents) {
      visitedEntries += 1;
      if (visitedEntries > MAX_VISITED_ENTRIES) break;
      if (!args.showSkipped && dirent.name.startsWith(".")) continue;

      let kind: TreeEntry["kind"];
      if (dirent.isDirectory()) kind = "directory";
      else if (dirent.isFile()) kind = "file";
      else continue;

      const relativePath = current.rel === "" ? dirent.name : `${current.rel}/${dirent.name}`;
      if (shouldSkip({ name: dirent.name, relativePath, kind }, args.showSkipped)) continue;

      if (kind === "directory") {
        queue.push({ abs: path.join(current.abs, dirent.name), rel: relativePath });
        continue;
      }

      const score = scoreMatch(dirent.name, relativePath, queryLower);
      if (score > 0) {
        hits.push({ name: dirent.name, relativePath, score });
      }
    }
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      a.relativePath.length - b.relativePath.length ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );

  return { hits: hits.slice(0, args.limit) };
}
