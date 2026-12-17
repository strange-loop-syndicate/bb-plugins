import { readdir } from "node:fs/promises";
import path from "node:path";
import type { TreeEntry } from "../contract";
import { shouldSkip, sortEntries } from "./ignore";
import { canonicalRelative, resolveRealUnderRoot } from "./paths";

function isMissingError(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

export async function listHostDirectory(
  rootPath: string,
  relativePath: string,
  showSkipped: boolean,
  allowMissingRoot = false,
): Promise<{ entries: TreeEntry[] }> {
  const canonical = canonicalRelative(relativePath, path);
  let absolute: string;
  try {
    absolute = await resolveRealUnderRoot(rootPath, canonical);
  } catch (cause) {
    if (allowMissingRoot && canonical === "" && isMissingError(cause)) {
      return { entries: [] };
    }
    throw cause;
  }

  let dirents;
  try {
    dirents = await readdir(absolute, { withFileTypes: true });
  } catch (cause) {
    if (allowMissingRoot && canonical === "" && isMissingError(cause)) {
      return { entries: [] };
    }
    throw cause;
  }

  const entries: TreeEntry[] = [];
  for (const dirent of dirents) {
    if (!showSkipped && dirent.name.startsWith(".")) continue;
    let kind: TreeEntry["kind"];
    if (dirent.isDirectory()) kind = "directory";
    else if (dirent.isFile()) kind = "file";
    else if (dirent.isSymbolicLink()) kind = "symlink";
    else continue;
    const childPath = canonical === "" ? dirent.name : `${canonical}/${dirent.name}`;
    const entry: TreeEntry = { name: dirent.name, relativePath: childPath, kind };
    if (!shouldSkip(entry, showSkipped)) entries.push(entry);
  }
  return { entries: sortEntries(entries) };
}
