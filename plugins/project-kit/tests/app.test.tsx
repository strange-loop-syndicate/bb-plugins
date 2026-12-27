// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import app, { KitPage } from "../app";
import { RoleAction, RolePicker, RoleRow } from "../composer";
import type { Page, ThreadState } from "../contract";
import { describeRule } from "../skills";

const call = vi.fn();
const rpc = { call };
const composer = {
  scope: { kind: "thread", threadId: "t1" } as Record<string, unknown>,
  isSubmittingBlocked: false,
  submittingBlockedReason: null as string | null,
  submit: vi.fn(async (_: unknown) => {}),
  experimental_openPopup: vi.fn(),
  experimental_closePopup: vi.fn(),
};
let emit: () => void = () => {};
vi.mock("@get-bb/plugin-sdk/app", () => ({
  definePluginApp: (setup: unknown) => setup,
  useRpc: () => rpc,
  useComposer: () => composer,
  useRealtime: (_: string, handler: () => void) => {
    emit = handler;
  },
  experimental_Icon: () => null,
  experimental_DetailRow: (row: { label: string; children: ReactNode }) => (
    <div>
      {row.label}
      {row.children}
    </div>
  ),
  experimental_THREAD_INFO_ROW_GROUPS: { environment: "2_environment" },
}));

const roles = [
  { id: "r1", name: "Reviewer", text: "Check.", version: 3, threads: 2 },
  { id: "r2", name: "Chief", text: "Lead.", version: 1, threads: 0 },
];
const projects = [
  { id: "p1", name: "Books" },
  { id: "p2", name: "Garden" },
];
const data = (): Page => ({
  roles,
  projects,
  skills: [
    {
      name: "proofread",
      description: "Check a page.",
      shared: false,
      rules: [
        { roleId: "r1", projectId: null },
        { roleId: "r2", projectId: "p1" },
      ],
    },
    { name: "plant-list", description: "", shared: false, rules: [] },
    {
      name: "letter",
      description: "Write a letter.",
      shared: false,
      rules: [{ roleId: null, projectId: null }],
    },
    {
      name: "beds",
      description: "",
      shared: false,
      rules: [{ roleId: null, projectId: "p2" }],
    },
  ],
  shared: [{ name: "map-legend", description: "Draw a legend." }],
});
const state = (change: Partial<ThreadState> = {}): ThreadState => ({
  roles,
  role: { id: "r1", name: "Reviewer" },
  missing: false,
  ...change,
});
const EVERYONE = { roleId: null, projectId: null };
/** What the page showed for a skill. */
const shown = (name: string) =>
  data().skills.find((s) => s.name === name)!.rules;
/** Expects one save of a skill, with the list that the page showed. */
const saved = (skill: string, rules: unknown[]) =>
  expect(call).toHaveBeenCalledWith("setRules", {
    ...{ skill, shown: shown(skill), rules },
  });
const answer = (values: Record<string, unknown>) =>
  call.mockImplementation(async (method: string) => values[method] ?? null);
const click = async (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const cardOf = (name: string) =>
  screen.getByRole("heading", { name }).closest("li")!;
const group = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  composer.scope = { kind: "thread", threadId: "t1" };
  composer.isSubmittingBlocked = false;
  composer.submittingBlockedReason = null;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("says in plain words who gets a skill", () => {
  const words = (roleId: string | null, projectId: string | null) =>
    describeRule({ roleId, projectId }, roles, projects);
  expect(words("r1", null)).toBe("Reviewer in all projects");
  expect(words("r2", "p1")).toBe("Chief in Books");
  expect(words(null, "p2")).toBe("Every thread in Garden");
  expect(words(null, null)).toBe("Everyone");
  expect(words("r1", "gone")).toBe(
    "Reviewer in a project that BB no longer has",
  );
});

describe("the page", () => {
  it("edits a role, shows its length and refuses a text over the limit", async () => {
    answer({ page: data(), saveRole: roles[0] });
    render(<KitPage />);
    const box = await screen.findByLabelText("Instruction");
    await click("Roles");
    expect(screen.getByText("6 of 32,768 characters")).toBeTruthy();
    fireEvent.change(box, { target: { value: "x".repeat(32769) } });
    const save = screen.getByRole("button", { name: "Save role" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/too long to save/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "Check twice." } });
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Checker" },
    });
    await click("Save role");
    expect(call).toHaveBeenCalledWith("saveRole", {
      ...{ id: "r1", name: "Checker", text: "Check twice.", version: 3 },
    });
    expect(screen.getByRole("status").textContent).toBe("Saved.");
  });

  it("creates a role", async () => {
    answer({ page: { ...data(), roles: [] }, saveRole: roles[0] });
    render(<KitPage />);
    await screen.findByText(/A role is a name and one instruction text/);
    await click("Roles");
    await click("+ New role");
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Scout" },
    });
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Look around." },
    });
    await click("Save role");
    expect(call).toHaveBeenCalledWith("saveRole", {
      ...{ id: null, name: "Scout", text: "Look around.", version: 0 },
    });
  });

  it("keeps an unsaved text when the save fails or the data changes", async () => {
    call.mockImplementation(async (method: string) => {
      if (method === "saveRole") throw new Error("Another window.");
      return data();
    });
    render(<KitPage />);
    const box = await screen.findByLabelText("Instruction");
    await click("Roles");
    fireEvent.change(box, { target: { value: "Mine." } });
    await click("Save role");
    expect(screen.getByRole("alert").textContent).toBe("Another window.");
    await act(async () => emit());
    expect((box as HTMLTextAreaElement).value).toBe("Mine.");
  });

  it("keeps an unsaved text when the owner looks at the other tab", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Roles");
    await click("Chief");
    fireEvent.change(screen.getByLabelText("Instruction"), {
      target: { value: "Mine." },
    });
    await click("Skills");
    expect(screen.queryByRole("button", { name: "Save role" })).toBeNull();
    await click("Roles");
    const box = screen.getByLabelText("Instruction") as HTMLTextAreaElement;
    expect(box.value).toBe("Mine.");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "Chief",
    );
  });

  it("says who gets a skill, and names a second place only when there is one", async () => {
    const page = data();
    const problem = "SKILL.md is missing.";
    page.shared = [];
    answer({ page });
    const view = render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Skills");
    expect(view.container.textContent).not.toMatch(
      /copy|copies|rule|shared|session keeps/i,
    );
    expect(view.container.textContent).toMatch(
      /A new thread has its role from the first message.*Apply now/,
    );
    const [first, second] = page.skills;
    const skills = [
      { ...first!, problem, shared: true },
      { ...second!, problem },
    ];
    answer({ page: { ...page, skills } });
    await act(async () => emit());
    const card = (name: string) => cardOf(name).textContent;
    expect(card("proofread")).toContain("Every thread gets it from there");
    expect(card("proofread")).toContain(problem);
    expect(card("proofread")).not.toContain("No thread");
    expect(card("plant-list")).toContain("No thread gets this skill");
  });

  it("says what a delete does before it deletes", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Roles");
    await click("Delete…");
    expect(
      screen.getByText(
        /Threads with this role: 2\..*Skills that lose this role: 1\./,
      ),
    ).toBeTruthy();
    expect(call).not.toHaveBeenCalledWith("deleteRole", expect.anything());
    await click("Delete role");
    expect(call).toHaveBeenCalledWith("deleteRole", { id: "r1" });
  });

  it("shows who gets each skill, adds an entry and removes one", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Skills");
    expect(within(cardOf("plant-list")).getByText("No thread")).toBeTruthy();
    expect(within(cardOf("letter")).getByText("Everyone")).toBeTruthy();
    const shared = screen.getByRole("region", { name: "Shared BB skills" });
    expect(shared.textContent).toContain("map-legend");
    expect(shared.textContent).toContain("cannot limit");
    expect(shared.textContent).toContain("own skill with the same name");
    await click("Remove Chief in Books from proofread");
    saved("proofread", [{ roleId: "r1", projectId: null }]);
    await click("Change who gets plant-list");
    expect(screen.getByRole("button", { name: "Add: Everyone" })).toBeTruthy();
    choose("Role", "r2");
    choose("Project", "p2");
    await click("Add: Chief in Garden");
    saved("plant-list", [{ roleId: "r2", projectId: "p2" }]);
  });

  it("asks before a skill is no longer for everyone, and before a list goes", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Skills");
    await click("Change who gets letter");
    const same = screen.getByRole("button", { name: "Add: Everyone" });
    expect((same as HTMLButtonElement).disabled).toBe(true);
    choose("Role", "r2");
    await click("Limit to: Chief in all projects");
    expect(cardOf("letter").textContent).toContain(
      "Everyone gets letter now. Limit it to Chief in all projects?",
    );
    expect(call).not.toHaveBeenCalledWith("setRules", expect.anything());
    await click("Limit it");
    expect(call).toHaveBeenLastCalledWith("page", {});
    saved("letter", [{ roleId: "r2", projectId: null }]);
    await click("Change who gets proofread");
    await click("Add: Everyone");
    expect(cardOf("proofread").textContent).toContain(
      "Give proofread to everyone? This removes its list: Reviewer in all projects, Chief in Books.",
    );
    // The list of the question counts, also when the page has a newer one by now.
    const page = data();
    page.skills[0]!.rules.push({ roleId: null, projectId: "p2" });
    answer({ page });
    await act(async () => emit());
    await click("Give it to everyone");
    saved("proofread", [EVERYONE]);
  });

  it("filters the skills by role and project, and says why", async () => {
    const page = data();
    page.skills.push({
      ...page.skills[2]!,
      name: "broken",
      problem: "SKILL.md is missing.",
    });
    answer({ page });
    const view = render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Skills");
    const shown = () =>
      [...view.container.querySelectorAll(".pk-card h3")].map(
        (h) => h.textContent,
      );
    expect(shown()).toHaveLength(5);
    choose("Filter by role", "r2");
    expect(shown()).toEqual(["proofread", "letter", "beds"]);
    choose("Filter by project", "p2");
    expect(shown()).toEqual(["letter", "beds"]);
    expect(cardOf("letter").textContent).toContain("Why: Everyone");
    expect(cardOf("beds").textContent).toContain("Why: Every thread in Garden");
    expect(
      screen.getByText(/Chief threads in Garden get these 3 skills/),
    ).toBeTruthy();
    choose("Filter by project", "p1");
    expect(shown()).toEqual(["proofread", "letter"]);
    const why = cardOf("proofread").querySelector(".pk-why")!.textContent;
    expect(why).toBe("Why: Chief in Books");
  });

  it("shows and changes the skills of a role in the Roles tab", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Roles");
    await click("Chief");
    const all = group("In all projects");
    const one = group("In one project only");
    expect(all.queryAllByRole("listitem")).toEqual([]);
    expect(one.getByRole("listitem").textContent).toContain(
      "proofread in Books",
    );
    choose("In all projects: add a skill", "plant-list");
    await act(async () => fireEvent.click(all.getByText("Add")));
    saved("plant-list", [{ roleId: "r2", projectId: null }]);
    choose("In one project only: add a skill", "beds");
    const add = one.getByText("Add") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    choose("Project for this skill", "p1");
    await act(async () => fireEvent.click(add));
    saved("beds", [...shown("beds"), { roleId: "r2", projectId: "p1" }]);
    await click("Remove proofread from Chief in Books");
    saved("proofread", [{ roleId: "r1", projectId: null }]);
  });

  it("limits a skill that everyone gets from the Roles and the Projects tab", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    const chief = { roleId: "r2", projectId: "p1" };
    for (const [tab, own, list, half, id] of [
      ["Roles", "Chief", "In one project only", "Project", "p1"],
      ["Projects", "Books", "For one role in it", "Role", "r2"],
    ] as const) {
      call.mockClear();
      await click(tab);
      await click(own);
      choose(`${list}: add a skill`, "letter");
      choose(`${half} for this skill`, id);
      await act(async () => fireEvent.click(group(list).getByText("Add")));
      group(list).getByText(
        "Everyone gets letter now. Limit it to Chief in Books?",
      );
      const picked = () =>
        group(list).getByLabelText<HTMLSelectElement>(`${list}: add a skill`)
          .value;
      expect(picked()).toBe("letter");
      expect(call).not.toHaveBeenCalledWith("setRules", expect.anything());
      await click("Limit it");
      saved("letter", [chief]);
      expect(picked()).toBe("");
    }
    expect(screen.queryByText(/^Limit to this/)).toBeNull();
    choose("For all its threads: add a skill", "letter");
    await act(async () =>
      fireEvent.click(group("For all its threads").getByText("Add")),
    );
    screen.getByText(
      "Everyone gets letter now. Limit it to every thread in Books?",
    );
  });

  it.each([
    ["Projects", "For one role in it", "Role", "r1", "r2"],
    ["Roles", "In one project only", "Project", "p1", "p2"],
  ] as const)(
    "dismisses the question when either choice changes in %s",
    async (tab, list, half, first, next) => {
      answer({ page: data() });
      render(<KitPage />);
      await screen.findByLabelText("Instruction");
      await click(tab);
      const region = group(list);
      const skill = `${list}: add a skill`;
      const scope = `${half} for this skill`;
      choose(skill, "letter");
      choose(scope, first);
      fireEvent.click(region.getByText("Add"));
      region.getByText("Limit it");
      choose(scope, next);
      expect(region.queryByText("Limit it")).toBeNull();
      fireEvent.click(region.getByText("Add"));
      region.getByText("Limit it");
      choose(skill, "plant-list");
      expect(region.queryByText("Limit it")).toBeNull();
      expect(call).not.toHaveBeenCalledWith("setRules", expect.anything());
    },
  );

  it("drops the old question when the skill choices reopen", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Skills");
    await click("Change who gets letter");
    choose("Project", "p1");
    await click("Limit to: Every thread in Books");
    screen.getByText("Limit it");
    await click("Change who gets letter");
    choose("Project", "p2");
    expect(screen.queryByText("Limit it")).toBeNull();
    expect(call).not.toHaveBeenCalledWith("setRules", expect.anything());
  });

  it("lists only skills that BB can load as skills that everyone gets", async () => {
    const page = data();
    const problem = "SKILL.md is missing.";
    page.skills.push({ ...page.skills[2]!, name: "broken", problem });
    answer({ page });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Roles");
    const all = group("Skills of Reviewer");
    const list = all.getByText("Skills that everyone gets (2)").parentElement!;
    expect(list.textContent).toContain("letter");
    expect(list.textContent).toContain("map-legendfrom the shared BB folder");
    expect(list.textContent).not.toContain("broken");
    await click("Skills");
    expect(cardOf("broken").textContent).toContain(problem);
  });

  it("shows and changes the skills of a project in the Projects tab", async () => {
    answer({ page: data() });
    render(<KitPage />);
    await screen.findByLabelText("Instruction");
    await click("Projects");
    expect(group("For one role in it").getByRole("listitem").textContent).toBe(
      "proofread for Chief×",
    );
    await click("Garden");
    const all = group("For all its threads");
    expect(all.getByRole("listitem").textContent).toContain("beds");
    choose("For one role in it: add a skill", "plant-list");
    choose("Role for this skill", "r1");
    await act(async () =>
      fireEvent.click(group("For one role in it").getByText("Add")),
    );
    saved("plant-list", [{ roleId: "r1", projectId: "p2" }]);
    call.mockImplementation(async (method: string) => {
      if (method === "setRules") throw new Error("Changed elsewhere.");
      return data();
    });
    await click("Remove beds from Every thread in Garden");
    expect(screen.getByRole("alert").textContent).toBe("Changed elsewhere.");
  });
});

describe("the composer", () => {
  it("offers the picker in a new thread and in an open thread", () => {
    const customize = vi.fn();
    const slots = {
      navPanel: vi.fn(),
      settingsSection: vi.fn(),
      experimental_threadInfoRow: vi.fn(),
    };
    (app as unknown as (host: unknown) => void)({
      slots,
      composer: { customize },
    });
    const { scopes, plusMenu, experimental_popups, actions, banners } =
      customize.mock.calls[0]![0];
    expect(actions[0].component).toBe(RoleAction);
    expect(banners).toBeUndefined();
    expect(slots.settingsSection).toHaveBeenCalledTimes(1);
    expect(slots.experimental_threadInfoRow.mock.calls[0]![0]).toMatchObject({
      ...{ group: "2_environment", component: RoleRow },
    });
    expect(scopes).toEqual(["thread", "new-thread"]);
    plusMenu[0].run({ composer });
    expect(composer.experimental_openPopup).toHaveBeenCalledWith("role");
    expect(experimental_popups[0]).toMatchObject({
      ...{ id: "role", component: RolePicker },
    });
  });

  it("sets and clears the role of an open thread", async () => {
    answer({ thread: state() });
    render(<RolePicker />);
    await screen.findByRole("button", { name: /Reviewer/ });
    await click("Chief");
    expect(call).toHaveBeenCalledWith("setThread", {
      ...{ threadId: "t1", roleId: "r2" },
    });
    // The picker stays open, because "Apply now" is the next step.
    expect(composer.experimental_closePopup).not.toHaveBeenCalled();
    cleanup();
    render(<RolePicker />);
    await screen.findByRole("button", { name: /Reviewer/ });
    expect(screen.queryByText("No role")).toBeNull();
    const clear = screen.getByRole("button", { name: "Clear role" });
    expect(clear.closest(".pk-choices")).toBeNull();
    await click("Clear role");
    expect(call).toHaveBeenCalledWith("setThread", {
      ...{ threadId: "t1", roleId: null },
    });
  });

  it("applies a change to an idle thread after one question", async () => {
    const canApply = { supported: true, ready: true };
    answer({ thread: state(), canApply });
    render(<RolePicker />);
    await screen.findByText("Apply now");
    expect(call).toHaveBeenCalledWith("canApply", { threadId: "t1" });
    await click("Apply now");
    screen.getByText(/BB restarts the session and compacts the chat/);
    screen.getByText(/keeps a summary of it/);
    expect(call).not.toHaveBeenCalledWith("apply", expect.anything());
    call.mockRejectedValueOnce(new Error("Host offline."));
    await click("Restart and compact");
    expect(screen.getByRole("alert").textContent).toContain("Host offline.");
    expect(composer.experimental_closePopup).not.toHaveBeenCalled();
    await click("Apply now");
    await click("Restart and compact");
    expect(call).toHaveBeenCalledWith("apply", { threadId: "t1" });
    expect(composer.experimental_closePopup).toHaveBeenCalled();
  });

  it("offers no Apply now where it cannot work", async () => {
    answer({ thread: state(), canApply: { supported: false, ready: true } });
    const view = render(<RolePicker />);
    await screen.findByText(/only a new thread gets a role/);
    expect(screen.queryByText("Apply now")).toBeNull();
    view.unmount();
    answer({ thread: state(), canApply: { supported: true, ready: false } });
    render(<RolePicker />);
    const button = await screen.findByText("Apply now");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    screen.getByText(/Apply now works when the thread is idle/);
    cleanup();
    call.mockClear();
    composer.scope = { kind: "new-thread", projectId: "p1" };
    render(<RolePicker />);
    await screen.findByText("Send as Reviewer");
    expect(call).not.toHaveBeenCalledWith("canApply", expect.anything());
  });

  it("sends the first message of a new thread with the chosen role", async () => {
    composer.scope = { kind: "new-thread", projectId: "p1" };
    answer({ thread: state({ role: null }) });
    render(<RolePicker />);
    await screen.findByText("Send as Reviewer");
    await click("Send as Reviewer");
    expect(composer.submit).toHaveBeenCalledWith({
      experimental_data: { roleId: "r1" },
    });
    expect(composer.experimental_closePopup).toHaveBeenCalled();
    expect(call).not.toHaveBeenCalledWith("setThread", expect.anything());
  });

  it("says why a new thread cannot start, and keeps the picker open", async () => {
    composer.scope = { kind: "new-thread", projectId: "p1" };
    composer.isSubmittingBlocked = true;
    composer.submittingBlockedReason = "Type a message first.";
    answer({ thread: state({ role: null }) });
    const view = render(<RolePicker />);
    const button = await screen.findByRole("button", { name: /Reviewer/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Type a message first.")).toBeTruthy();
    composer.isSubmittingBlocked = false;
    composer.submit.mockRejectedValueOnce(new Error("Host offline."));
    view.rerender(<RolePicker />);
    await click(/Reviewer/);
    expect(screen.getByRole("alert").textContent).toContain("Host offline.");
    expect(composer.experimental_closePopup).not.toHaveBeenCalled();
  });

  it("shows the role in the model row, and the picker opens from it", async () => {
    answer({ thread: state({ role: null }) });
    const view = render(<RoleAction />);
    await act(async () => {});
    expect(view.container.textContent).toBe("");
    answer({ thread: state() });
    await act(async () => emit());
    expect(view.container.textContent).toBe("Reviewer");
    await click(/Reviewer/);
    expect(composer.experimental_openPopup).toHaveBeenCalledWith("role");
    answer({ thread: state({ roles: [], role: null, missing: true }) });
    await act(async () => emit());
    expect(view.container.textContent).toBe("Role missing");
  });
});

describe("the Info panel", () => {
  const info = { threadId: "t7", projectId: "p1", environment: null };
  const box = () => screen.getByRole("combobox") as HTMLSelectElement;

  it.each(["success", "failure"])(
    "disables the role until save ends in %s",
    async (result) => {
      let finish!: () => void;
      const save = new Promise<void>((resolve, reject) => {
        finish =
          result === "success" ? resolve : () => reject(new Error("Offline"));
      });
      answer({ thread: state(), setThread: save });
      render(<RoleRow {...info} />);
      await screen.findByText("Chief");
      choose("Role of this thread", "r2");
      expect(box().disabled).toBe(true);
      await act(async () => finish());
      expect(box().disabled).toBe(false);
      expect(
        screen.getByRole(result === "success" ? "status" : "alert"),
      ).toBeTruthy();
    },
  );

  it("shows the role of its own thread and changes it", async () => {
    answer({ thread: state() });
    render(<RoleRow {...info} />);
    await screen.findByText("Chief");
    expect(call).toHaveBeenCalledWith("thread", { threadId: "t7" });
    expect(box().selectedOptions[0]!.textContent).toBe("Reviewer");
    await act(async () => choose("Role of this thread", "r2"));
    expect(call).toHaveBeenCalledWith("setThread", {
      ...{ threadId: "t7", roleId: "r2" },
    });
    expect(screen.getByRole("status").textContent).toMatch(/Apply now/);
    await act(async () => choose("Role of this thread", ""));
    expect(call).toHaveBeenCalledWith("setThread", {
      ...{ threadId: "t7", roleId: null },
    });
  });

  it("offers a role to a thread without one, and says when it is missing", async () => {
    answer({ thread: state({ role: null }) });
    render(<RoleRow {...info} />);
    await screen.findByText("Chief");
    expect(box().selectedOptions[0]!.textContent).toBe("None");
    answer({ thread: state({ missing: true }) });
    await act(async () => emit());
    expect(box().selectedOptions[0]!.textContent).toBe("Role missing");
    call.mockRejectedValueOnce(new Error("This role was deleted."));
    await act(async () => choose("Role of this thread", "r1"));
    expect(screen.getByRole("alert").textContent).toContain("deleted");
  });
});
