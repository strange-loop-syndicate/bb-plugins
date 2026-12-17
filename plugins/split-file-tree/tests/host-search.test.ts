import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { searchHostDirectory } from "../src/host-search";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("searchHostDirectory", () => {
  it("finds nested files, ranks exact and prefix matches higher, and skips ignored directories", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-search-"));
    tempDirs.push(base);
    await mkdir(path.join(base, "docs"), { recursive: true });
    await mkdir(path.join(base, "node_modules/pkg"), { recursive: true });
    await writeFile(path.join(base, "plan.md"), "# plan");
    await writeFile(path.join(base, "docs/plan-v2.md"), "# plan v2");
    await writeFile(path.join(base, "docs/my-plan.md"), "# my plan");
    await writeFile(path.join(base, "node_modules/pkg/plan.md"), "# ignored");

    const { hits } = await searchHostDirectory({
      rootPath: base,
      query: "plan",
      showSkipped: false,
      limit: 10,
    });

    expect(hits.map((hit) => hit.relativePath)).toEqual([
      "plan.md",
      "docs/plan-v2.md",
      "docs/my-plan.md",
    ]);
  });

  it("returns empty hits when allowMissingRoot is true and directory does not exist", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-search-"));
    tempDirs.push(base);
    const { hits } = await searchHostDirectory({
      rootPath: path.join(base, "missing"),
      query: "readme",
      showSkipped: false,
      allowMissingRoot: true,
      limit: 10,
    });
    expect(hits).toEqual([]);
  });
});
