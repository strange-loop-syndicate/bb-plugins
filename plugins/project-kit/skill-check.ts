import matter from "gray-matter";
import {
  accessSync,
  constants,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { basename, join } from "node:path";
import { skillName } from "./contract";

const MAX_BYTES = 25 * 1024 * 1024;

/** Throws when BB would refuse the skill tree. BB checks paths on files only, not on empty folders. */
function checkTree(root: string) {
  let count = 0;
  function walk(dir: string, prefix: string, depth: number) {
    if (depth > 24) throw new Error("The skill folder is too deep.");
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (path === ".bb-registry-skill.json") continue;
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), path + "/", depth + 1);
        continue;
      }
      if (!entry.isFile() && !(path === "SKILL.md" && entry.isSymbolicLink()))
        throw new Error(`"${path}" is a link or a special file.`);
      // BB reads a drive letter at the start as an absolute Windows path.
      if (path.includes("\\") || /^[A-Za-z]:(\/|$)/u.test(path))
        throw new Error(`BB does not support the file path "${path}".`);
      if (++count > 10000)
        throw new Error("The skill folder has too many files.");
      accessSync(join(dir, entry.name), constants.R_OK);
    }
  }
  walk(root, "", 0);
}

/**
 * Returns the description of a skill, and why BB would skip it.
 * BB rejects a plugin's whole selection when it names one skill that BB skipped.
 */
export function readSkill(dir: string): {
  description: string;
  problem?: string;
} {
  let description = "";
  const check = (): string | undefined => {
    const file = join(dir, "SKILL.md");
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) return "SKILL.md is missing.";
    if (stat.size > MAX_BYTES) return "SKILL.md is too large.";
    const text = readFileSync(file, "utf8");
    if (!/^\s*---\r?\n/u.test(text)) return "SKILL.md has no frontmatter.";
    // Options turn off gray-matter's cache, which hides a repeated parse error.
    const data = matter(text, {}).data as Record<string, unknown>;
    const id = typeof data.name === "string" ? data.name.trim() : "";
    if (!skillName.safeParse(id).success || basename(dir) !== id)
      return "The name in SKILL.md must match the folder name.";
    if (typeof data.description === "string")
      description = data.description.trim();
    if (!description || description.length > 1024)
      return "SKILL.md needs a description of 1 to 1024 characters.";
    checkTree(dir);
    return undefined;
  };
  try {
    const problem = check();
    return problem ? { description, problem } : { description };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    return { description, problem };
  }
}
