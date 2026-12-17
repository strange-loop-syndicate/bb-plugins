import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listHostDirectory } from "../src/host-listing";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("listHostDirectory", () => {
  it("returns an empty list when allowMissingRoot is true and the root does not exist", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-test-"));
    tempDirs.push(base);
    const missing = path.join(base, "not-created-yet");

    const result = await listHostDirectory(missing, "", false, true);
    expect(result.entries).toEqual([]);
  });

  it("throws when allowMissingRoot is false and the root does not exist", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-test-"));
    tempDirs.push(base);
    const missing = path.join(base, "not-created-yet");

    await expect(listHostDirectory(missing, "", false, false)).rejects.toThrow();
  });

  it("sorts directories before files and filters hidden/skipped entries unless requested", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-test-"));
    tempDirs.push(base);
    await mkdir(path.join(base, "src"));
    await mkdir(path.join(base, "node_modules"));
    await mkdir(path.join(base, ".hidden"));
    await writeFile(path.join(base, "README.md"), "# hi");
    await writeFile(path.join(base, ".env"), "KEY=val");
    await writeFile(path.join(base, ".DS_Store"), "");

    const filtered = await listHostDirectory(base, "", false);
    expect(filtered.entries.map((e) => `${e.kind}:${e.name}`)).toEqual([
      "directory:src",
      "file:README.md",
    ]);

    const all = await listHostDirectory(base, "", true);
    expect(all.entries.map((e) => e.name)).toEqual([
      ".hidden",
      "node_modules",
      "src",
      ".DS_Store",
      ".env",
      "README.md",
    ]);
  });

  it("rejects path traversal attempts", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-test-"));
    tempDirs.push(base);
    await expect(listHostDirectory(base, "../etc", false)).rejects.toThrow(/escapes/u);
  });
});
