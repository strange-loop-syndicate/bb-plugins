import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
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

  it("returns matching folders, symlinks, and multi-token path matches while respecting excludePaths and dot-folder priority", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "split-tree-search-"));
    tempDirs.push(base);
    await mkdir(path.join(base, ".bb-machines/huge"), { recursive: true });
    await mkdir(path.join(base, ".stage-backup/drafts/the-grid"), { recursive: true });
    await mkdir(path.join(base, "work/projects/the-grid"), { recursive: true });
    await mkdir(path.join(base, "work/excluded-project"), { recursive: true });
    await writeFile(path.join(base, ".bb-machines/huge/AGENTS.md"), "# noise");
    await writeFile(path.join(base, ".stage-backup/drafts/the-grid/AGENTS.md"), "# backup");
    await writeFile(path.join(base, "work/projects/the-grid/AGENTS.md"), "# grid");
    await writeFile(path.join(base, "work/excluded-project/AGENTS.md"), "# excluded");
    await symlink(
      path.join(base, "work/projects/the-grid/AGENTS.md"),
      path.join(base, "AGENTS.md"),
    );

    const folderSearch = await searchHostDirectory({
      rootPath: base,
      query: "the-grid",
      showSkipped: false,
      excludePaths: [path.join(base, "work/excluded-project")],
      limit: 10,
    });
    expect(folderSearch.hits).toContainEqual(
      expect.objectContaining({
        name: "the-grid",
        relativePath: "work/projects/the-grid",
        kind: "directory",
      }),
    );

    const agentsSearch = await searchHostDirectory({
      rootPath: base,
      query: "agents.md",
      showSkipped: true,
      excludePaths: [path.join(base, "work/excluded-project")],
      limit: 10,
    });
    const rels = agentsSearch.hits.map((hit) => hit.relativePath);
    // Symlink at Home root and normal work folder rank ahead of dot-backup; excluded project and .bb-machines skipped.
    expect(rels[0]).toBe("AGENTS.md");
    expect(rels).toContain("work/projects/the-grid/AGENTS.md");
    expect(rels.indexOf("work/projects/the-grid/AGENTS.md")).toBeLessThan(
      rels.indexOf(".stage-backup/drafts/the-grid/AGENTS.md"),
    );
    expect(rels).not.toContain("work/excluded-project/AGENTS.md");
    expect(rels).not.toContain(".bb-machines/huge/AGENTS.md");

    const multiToken = await searchHostDirectory({
      rootPath: base,
      query: "grid agents",
      showSkipped: false,
      limit: 10,
    });
    expect(multiToken.hits[0]?.relativePath).toBe("work/projects/the-grid/AGENTS.md");
  });
});
