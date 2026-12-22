import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { TreeEntry } from "../contract";
import { shouldSkip } from "./ignore";
import { resolveRealUnderRoot } from "./paths";

const MAX_VISITED_DIRS = 4000;
const MAX_VISITED_ENTRIES = 50_000;
const MAX_SEARCH_MS = 1200;

// Heavy cache/runtime trees that exhaust search budgets under Home even when showSkipped is on.
const HEAVY_RECURSION_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".cache",
  ".npm",
  ".bb-machines",
  "__pycache__",
  ".venv",
  "venv",
  ".next",
  ".turbo",
]);

export interface HostSearchHit {
  name: string;
  relativePath: string;
  kind: TreeEntry["kind"];
  score: number;
}

function isMissingError(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

function normalizePathKey(value: string): string {
  const normalized = path.resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function isHiddenPath(relativePath: string): boolean {
  return relativePath.split("/").some((segment) => segment.startsWith("."));
}

function pathDepth(relativePath: string): number {
  let depth = 0;
  for (let i = 0; i < relativePath.length; i += 1) {
    if (relativePath.charCodeAt(i) === 47) depth += 1;
  }
  return depth;
}

function scoreMatch(
  name: string,
  relativePath: string,
  queryLower: string,
  tokens: readonly string[],
): number {
  const nameLower = name.toLowerCase();
  const pathLower = relativePath.toLowerCase();
  let score = 0;

  if (tokens.length <= 1) {
    if (nameLower === queryLower) score = 120;
    else if (nameLower.startsWith(queryLower)) score = 100;
    else if (nameLower.includes(queryLower)) score = 80;
    else if (pathLower.includes(queryLower)) score = 65;
  } else {
    if (pathLower.includes(queryLower)) {
      score = 90;
    } else if (tokens.every((token) => pathLower.includes(token))) {
      score = 60;
      const lastToken = tokens[tokens.length - 1];
      if (nameLower.includes(lastToken)) score += 20;
      let cursor = 0;
      let ordered = true;
      for (const token of tokens) {
        const next = pathLower.indexOf(token, cursor);
        if (next === -1) {
          ordered = false;
          break;
        }
        cursor = next + token.length;
      }
      if (ordered) score += 10;
    }
  }

  if (score === 0) return 0;
  // Rank regular workspace paths ahead of dot/backup folders when scores tie.
  if (!isHiddenPath(relativePath)) score += 8;
  return score;
}

/**
 * Bounded two-tier breadth-first search for files, folders, and symlinks under one root.
 * Normal directories are traversed before dot/skipped directories so Home searches
 * reach work folders before caches or config trees.
 */
export async function searchHostDirectory(args: {
  rootPath: string;
  query: string;
  showSkipped: boolean;
  allowMissingRoot?: boolean;
  excludePaths?: readonly string[];
  limit: number;
}): Promise<{ hits: HostSearchHit[] }> {
  const queryLower = args.query.trim().toLowerCase();
  if (queryLower.length === 0) return { hits: [] };
  const tokens = queryLower.split(/\s+/u).filter(Boolean);
  const queryTargetsHidden = tokens.some((token) => token.startsWith("."));

  let realRoot: string;
  try {
    realRoot = await resolveRealUnderRoot(args.rootPath, "");
  } catch (cause) {
    if (args.allowMissingRoot && isMissingError(cause)) return { hits: [] };
    throw cause;
  }

  const excluded = new Set<string>();
  for (const rawExclude of args.excludePaths ?? []) {
    try {
      const resolved = await resolveRealUnderRoot(rawExclude, "");
      excluded.add(normalizePathKey(resolved));
    } catch {
      excluded.add(normalizePathKey(rawExclude));
    }
  }

  type QueueItem = { abs: string; rel: string };
  const primaryQueue: QueueItem[] = [{ abs: realRoot, rel: "" }];
  const secondaryQueue: QueueItem[] = [];
  const hits: HostSearchHit[] = [];
  let visitedDirs = 0;
  let visitedEntries = 0;
  const deadline = Date.now() + MAX_SEARCH_MS;

  while (
    (primaryQueue.length > 0 || secondaryQueue.length > 0) &&
    visitedDirs < MAX_VISITED_DIRS &&
    visitedEntries < MAX_VISITED_ENTRIES &&
    Date.now() < deadline
  ) {
    const current = primaryQueue.length > 0 ? primaryQueue.shift()! : secondaryQueue.shift()!;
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

      const isDot = dirent.name.startsWith(".");
      if (!args.showSkipped && !queryTargetsHidden && isDot) continue;

      const absPath = path.join(current.abs, dirent.name);
      const relativePath = current.rel === "" ? dirent.name : `${current.rel}/${dirent.name}`;

      let kind: TreeEntry["kind"];
      let recurse = false;
      if (dirent.isDirectory()) {
        kind = "directory";
        recurse = true;
      } else if (dirent.isFile()) {
        kind = "file";
      } else if (dirent.isSymbolicLink()) {
        try {
          const targetStat = await stat(absPath);
          if (targetStat.isDirectory()) {
            kind = "directory";
            // Do not recurse into symlinked directories to avoid cycles and duplicate trees.
            recurse = false;
          } else if (targetStat.isFile()) {
            kind = "symlink";
          } else {
            continue;
          }
        } catch {
          continue;
        }
      } else {
        continue;
      }

      if (shouldSkip({ name: dirent.name, relativePath, kind }, args.showSkipped)) {
        continue;
      }

      if (kind === "directory" && excluded.has(normalizePathKey(absPath))) {
        continue;
      }

      const score = scoreMatch(dirent.name, relativePath, queryLower, tokens);
      if (score > 0) {
        hits.push({ name: dirent.name, relativePath, kind, score });
      }

      if (recurse) {
        const lowerName = dirent.name.toLowerCase();
        const isHeavy =
          HEAVY_RECURSION_SKIP_DIRS.has(dirent.name) && !queryLower.includes(lowerName);
        if (!isHeavy) {
          if (isDot || isHiddenPath(relativePath)) {
            secondaryQueue.push({ abs: absPath, rel: relativePath });
          } else {
            primaryQueue.push({ abs: absPath, rel: relativePath });
          }
        }
      }
    }
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      pathDepth(a.relativePath) - pathDepth(b.relativePath) ||
      a.relativePath.length - b.relativePath.length ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );

  return { hits: hits.slice(0, args.limit) };
}
