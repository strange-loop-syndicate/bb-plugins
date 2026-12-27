// @vitest-environment jsdom
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import { cleanup, render, screen } from "@testing-library/react";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KitPage } from "../app";
import type { Role, Rule } from "../contract";
import { register } from "../server";

const call = vi.fn();
const rpc = { call };
vi.mock("@get-bb/plugin-sdk/app", () => ({
  definePluginApp: (setup: unknown) => setup,
  useRpc: () => rpc,
  useRealtime: () => {},
  experimental_Icon: () => null,
  experimental_THREAD_INFO_ROW_GROUPS: {},
}));

const undo: (() => unknown)[] = [];
afterEach(async () => {
  cleanup();
  call.mockReset();
  for (const step of undo.splice(0)) await step();
});

const PROJECTS = { p1: "Books", p2: "Garden", p3: "Trail Map" };
type Who = [role: string | null, project: string | null];

/** The real server with these lists. A skill in `broken` has a file that BB cannot load. */
async function setup(
  lists: Record<string, Who[]>,
  { roles = ["Chief", "Reviewer"], broken = [""], shared = [""] } = {},
) {
  const home = mkdtempSync(join(tmpdir(), "project-kit-overview-"));
  const seed = (place: string, name: string, text: string) => {
    mkdirSync(join(home, place, name), { recursive: true });
    writeFileSync(join(home, place, name, "SKILL.md"), text);
  };
  const good = (name: string) => `---\nname: ${name}\ndescription: x\n---\n`;
  for (const name of Object.keys(lists))
    seed("own", name, broken.includes(name) ? "No header." : good(name));
  for (const name of shared.filter(Boolean)) seed("shared", name, good(name));
  const { bb, harness } = createFakePluginHost({
    pluginId: "project-kit",
    agentSkillIds: Object.keys(lists),
    sdk: {
      projects: {
        list: (async () =>
          Object.entries(PROJECTS).map(([id, name]) => ({
            id,
            name,
          }))) as never,
      },
      threads: { list: (async () => []) as never },
    },
  });
  undo.push(
    () => harness.lifecycle.dispose(),
    () => rmSync(home, { recursive: true, force: true }),
  );
  register(bb, join(home, "own"), join(home, "shared"));
  const server = <T,>(method: string, input: unknown = {}) =>
    harness.behavior.callRpc(method, input) as Promise<T>;
  const ids: Record<string, string> = {};
  for (const name of roles) {
    const input = { id: null, name, text: "Work.", version: 0 };
    ids[name] = (await server<Role>("saveRole", input)).id;
    await server("setThread", { threadId: name, roleId: ids[name] });
  }
  for (const [skill, list] of Object.entries(lists)) {
    const rules: Rule[] = list.map(([role, projectId]) => ({
      ...{ roleId: role && ids[role]!, projectId },
    }));
    await server("setRules", { skill, shown: [], rules });
  }
  return {
    show: async () => {
      call.mockImplementation(server);
      const view = render(<KitPage />);
      await screen.findByText("By role");
      return view;
    },
    /** The skills that the server gives to a thread, without the shared BB folder. */
    given: async (role: string, projectId: string) =>
      (
        await harness.behavior.resolveAgentConfiguration(
          makePluginAgentConfigurationContext({
            thread: { id: role, sourceThreadId: null },
            project: { id: projectId },
            pluginMetadata: {},
          }),
        )
      ).skills,
  };
}

// Plain selectors: a search by role reads the styles of each element of all tabs, which is slow.
const all = <T extends Element>(selector: string) => [
  ...document.querySelectorAll<T>(selector),
];
const summary = () =>
  all('[aria-label="Summary"] li').map((item) => item.textContent);
/** The rows of a table, with one text for each cell. */
const cells = (name: string) =>
  all<HTMLTableRowElement>(`section[aria-label="${name}"] tr`).map((row) =>
    [...row.cells].map((cell) =>
      [...cell.childNodes].map((node) => node.textContent).join(" | "),
    ),
  );

const LISTS: Record<string, Who[]> = {
  "for-all": [[null, null]],
  "each-role": [
    ["Chief", null],
    ["Reviewer", null],
  ],
  "one-role": [["Chief", null]],
  "one-project": [[null, "p1"]],
  "two-projects": [
    [null, "p3"],
    [null, "p1"],
  ],
  "role-in-project": [["Reviewer", "p2"]],
  "role-and-project": [
    ["Chief", null],
    [null, "p2"],
  ],
  "same-twice": [
    ["Reviewer", "p1"],
    [null, "p1"],
  ],
  "role-twice": [
    ["Reviewer", null],
    ["Reviewer", "p3"],
  ],
  empty: [],
  "old-project": [["Chief", "gone"]],
};

it("opens first, with a summary, a table by role and a table by project", async () => {
  await (await setup(LISTS)).show();
  const tabs = all(".pk-tabs button");
  expect(tabs.map((b) => b.textContent)).toEqual([
    ...["Overview", "Roles", "Projects", "Skills"],
  ]);
  expect(tabs[0]!.getAttribute("aria-pressed")).toBe("true");
  expect(summary()).toEqual([
    "For everyone: 1 (9%)",
    "Limited to a role or a project: 8 (73%)",
    "No thread: 2 (18%)",
  ]);
  expect(cells("By role")).toEqual([
    ["Skill", "Chief", "Reviewer"],
    ["each-role", "✓", "✓"],
    ["empty | No thread: its list is empty", "–", "–"],
    ["for-all | For everyone", "✓", "✓"],
    [
      "old-project | No thread: its list matches no present role or project",
      ...["–", "–"],
    ],
    ["one-project", "Books", "Books"],
    ["one-role", "✓", "–"],
    ["role-and-project", "✓", "Garden"],
    ["role-in-project", "–", "Garden"],
    ["role-twice", "–", "✓"],
    ["same-twice", "Books", "Books"],
    ["two-projects", "Books, Trail Map", "Books, Trail Map"],
  ]);
  screen.getByText(
    "This page reads only the folder of this plugin and BB's own skills folder.",
  );
  expect(cells("By project")).toEqual([
    ["Project", "Extra skills"],
    ["Books", "one-project, same-twice, two-projects"],
    ["Garden", "role-and-project | For Reviewer threads: role-in-project"],
    ["Trail Map", "two-projects"],
  ]);
});

it("agrees in both tables with the skills that the server gives", async () => {
  const roles = ["Chief", "Reviewer", "Worker"];
  const each = roles.map((role): Who => [role, null]);
  const kit = await setup(
    { ...LISTS, "each-role": each },
    { broken: ["one-role"], roles },
  );
  await kit.show();
  const [head, ...rows] = cells("By role");
  const extras = Object.fromEntries(cells("By project") as [string, string][]);
  let checked = 0;
  for (const role of [...roles, "without a role"])
    for (const [id, project] of Object.entries(PROJECTS)) {
      const given = [...(await kit.given(role, id))].sort();
      const column = head!.indexOf(role);
      const inTable = (fits: (cell: string) => boolean) =>
        rows
          .filter((r) => fits(column > 0 ? r[column]! : r[0]!))
          .map((r) => r[0]!.split(" | ")[0]!);
      if (column > 0)
        expect(
          inTable((c) => c === "✓" || c.split(", ").includes(project)),
        ).toEqual(given);
      // The base is what the sentence above the table names: for everyone, and for the role.
      const base = inTable((c) =>
        column > 0 ? c === "✓" : c.endsWith(" | For everyone"),
      );
      const lines = extras[project]!.split(" | ").flatMap((line) => {
        const [names, who] = line.split(": ").reverse();
        return !who || who === `For ${role} threads` ? names!.split(", ") : [];
      });
      expect([...new Set([...base, ...lines])].sort()).toEqual(given);
      checked += given.length;
    }
  expect(checked).toBeGreaterThan(20);
});

it("marks each skill that reaches no thread, and counts the shared BB folder", async () => {
  const kit = await setup(
    { letter: [[null, null]], "bad-file": [[null, null]], "bad-copy": [] },
    {
      broken: ["bad-file", "bad-copy"],
      shared: ["bad-copy", "only-shared"],
    },
  );
  const view = await kit.show();
  expect(cells("By role").slice(1)).toEqual([
    ["bad-copy | For everyone", "✓", "✓"],
    ["bad-file | No thread: BB cannot load it", "–", "–"],
    ["letter | For everyone", "✓", "✓"],
    ["only-shared | For everyone", "✓", "✓"],
  ]);
  expect(view.container.querySelectorAll(".pk-lost")).toHaveLength(1);
  expect(summary()).toEqual([
    "For everyone: 3 (75%)",
    "Limited to a role or a project: 0 (0%)",
    "No thread: 1 (25%)",
  ]);
  expect(cells("By project").slice(1)).toEqual([["Each project", "–"]]);
});

it("works without a role, and without a skill", async () => {
  const kit = await setup({ letter: [[null, "p2"]] }, { roles: [] });
  await kit.show();
  expect(cells("By role")).toEqual([
    ["Skill", "Any role or none"],
    ["letter", "Garden"],
  ]);
  expect(cells("By project").slice(1)).toEqual([
    ["Garden", "letter"],
    ["Each other project", "–"],
  ]);
  cleanup();
  call.mockResolvedValue({ roles: [], projects: [], skills: [], shared: [] });
  render(<KitPage />);
  await screen.findByText("This plugin has no skills yet.");
});

it("has no control, and saves nothing", async () => {
  await (await setup(LISTS)).show();
  const tab = document.querySelector(".pk-overview")!;
  expect(tab.querySelectorAll("table")).toHaveLength(2);
  expect(
    tab.querySelector("button, input, select, textarea, a, details, form"),
  ).toBeNull();
  expect(call.mock.calls).toEqual([["page", {}]]);
});
