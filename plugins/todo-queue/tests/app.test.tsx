// @vitest-environment jsdom
import type { ReactElement } from "react";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { resetQueueSummaryForTests } from "../hooks/use-todos";
import { resetProjectNotifyCacheForTests } from "../components/project-notify-settings";
import { resetKeymapForTests } from "../hooks/use-keymap";
import { resetUiPrefsForTests } from "../hooks/use-ui-prefs";
import { requestStore } from "../lib/request-store";
import { fileHref } from "../lib/references";
import type { QueueSummaryDto } from "../server/contract";
import { isDeferred, type Todo } from "../shared/model";
import { readUiPrefs } from "../shared/ui-settings";
import { historyEntry, makeTodo, titleQuestion } from "./fixtures";

const app = await loadPluginApp(() => import("../app"));
const page = app.navPanels[0]!;
const threadTab = app.tabs[0]!;

const sidebarThreads = {
  status: "ready" as const,
  threads: [
    { id: "thr_a", projectId: "proj_1", displayTitle: "Queue work (live title)" },
    { id: "thr_b", projectId: "proj_2", displayTitle: "Deploy" },
  ],
  projects: [
    { id: "proj_1", name: "Platform", isPersonal: false, href: "", settingsHref: "" },
    { id: "proj_2", name: "Ops", isPersonal: false, href: "", settingsHref: "" },
  ],
} as never;

const urgentApprove = makeTodo({
  id: 2,
  type: "approve",
  priority: "urgent",
  title: "Approve the production deploy",
  recommendation: "Approve: every check is green.",
  points: [],
  questions: titleQuestion(["Approve", "Reject"]),
  threadId: "thr_b",
  threadTitle: "Deploy",
  projectId: "proj_2",
  createdAtMs: 2_000,
});

interface Backend {
  todos: Todo[];
  answered: unknown[];
  noted: unknown[];
  asked: { id: number; text: string }[];
  /** Set to have sending a reply fail with this message. */
  askError: string | null;
  deferred: { id: number; untilMs: number | null }[];
  listInputs: { threadId?: string; status: string }[];
  seen: number[][];
  marked: unknown[];
  /** Set to have an answered todo leave the open list, as on the server. */
  closeAnswered: boolean;
  /** The stored keys, as the server keeps them. */
  keymap: Record<string, string>;
  /** Set to have todos marked as seen come back as seen. */
  keepSeen: boolean;
  /** Set to have marking todos as seen fail with this message. */
  seenError: string | null;
  savedKeymaps: Record<string, string>[];
  /** The stored screen and menu switches. */
  uiPrefs: Record<string, boolean>;
  /** The ids of the projects whose notifications are off. */
  mutedProjects: string[];
}

function renderWith(
  registration: { component: never },
  props: object,
  todos: Todo[],
  options: {
    tabVisible?: boolean;
    openTab?: () => boolean;
    settings?: Record<string, string | boolean>;
    tabTarget?: { tabId: string; target: unknown };
    keymap?: Record<string, string>;
    sdk?: object;
  } = {},
) {
  const backend: Backend = {
    todos,
    answered: [],
    noted: [],
    asked: [],
    askError: null,
    deferred: [],
    listInputs: [],
    seen: [],
    marked: [],
    closeAnswered: false,
    keepSeen: false,
    seenError: null,
    keymap: options.keymap ?? {},
    savedKeymaps: [],
    mutedProjects: [],
    uiPrefs: Object.fromEntries(
      Object.entries(options.settings ?? {}).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    ),
  };
  const slot = renderSlot(registration, props as never, {
    pluginId: "todo-queue",
    sidebarThreads,
    ...(options.tabVisible === undefined ? {} : { tabVisible: options.tabVisible }),
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.tabTarget === undefined
      ? {}
      : { experimental_fixedTabTarget: options.tabTarget as never }),
    ...(options.openTab === undefined
      ? {}
      : { experimental_panel: { openTab: options.openTab } }),
    ...(options.sdk === undefined ? {} : { sdk: options.sdk as never }),
    rpc: {
      list: (input: { threadId?: string; status: string }) => {
        backend.listInputs.push(input);
        const matching = backend.todos.filter(
          (todo) =>
            (input.threadId === undefined || todo.threadId === input.threadId) &&
            (input.status === "all" ||
              (input.status === "open") === (todo.status === "open")),
        );
        return { todos: matching, truncated: false };
      },
      summary: (): QueueSummaryDto => summarise(backend.todos),
      answer: (input: { id: number }) => {
        backend.answered.push(input);
        if (backend.closeAnswered) {
          backend.todos = backend.todos.map((todo) =>
            todo.id === input.id ? { ...todo, status: "answered" } : todo,
          );
        }
        return { ...makeTodo({ id: input.id }), status: "answered", delivery: "sent" };
      },
      ask: (input: { id: number; text: string }) => {
        if (backend.askError !== null) throw new Error(backend.askError);
        backend.asked.push(input);
        return backend.todos.find((todo) => todo.id === input.id) ?? makeTodo();
      },
      note: (input: { id: number }) => {
        backend.noted.push(input);
        return { ...makeTodo({ id: input.id }), delivery: "sent" };
      },
      defer: (input: { id: number; untilMs: number | null }) => {
        backend.deferred.push(input);
        backend.todos = backend.todos.map((todo) =>
          todo.id === input.id ? { ...todo, deferredUntilMs: input.untilMs } : todo,
        );
        return makeTodo({ id: input.id, deferredUntilMs: input.untilMs });
      },
      markSeen: (input: { ids: number[] }) => {
        backend.seen.push(input.ids);
        if (backend.seenError !== null) throw new Error(backend.seenError);
        if (backend.keepSeen) {
          backend.todos = backend.todos.map((todo) =>
            input.ids.includes(todo.id)
              ? { ...todo, seenRevision: todo.revision, replyUnseen: false, keptUnread: [] }
              : todo,
          );
        }
        return { updated: input.ids.length };
      },
      markMessage: (input: { id: number; atMs: number; unread: boolean; newest: boolean }) => {
        backend.marked.push(input);
        if (backend.seenError !== null) throw new Error(backend.seenError);
        backend.todos = backend.todos.map((todo) => {
          if (todo.id !== input.id) return todo;
          const others = todo.keptUnread.filter((atMs) => atMs !== input.atMs);
          if (input.unread) return { ...todo, keptUnread: [...others, input.atMs] };
          return {
            ...todo,
            keptUnread: others,
            ...(input.newest ? { seenRevision: todo.revision, replyUnseen: false } : {}),
          };
        });
        return { updated: 1 };
      },
      keymap: () => ({ keymap: backend.keymap }),
      setKeymap: (input: { keymap: Record<string, string> }) => {
        backend.savedKeymaps.push(input.keymap);
        backend.keymap = input.keymap;
        return { keymap: input.keymap };
      },
      uiPrefs: () => ({ prefs: readUiPrefs(backend.uiPrefs) }),
      setUiPrefs: (input: { prefs: Record<string, boolean> }) => {
        backend.uiPrefs = { ...backend.uiPrefs, ...input.prefs };
        return { prefs: readUiPrefs(backend.uiPrefs) };
      },
      projectNotify: () => ({ projects: projectNotify(backend) }),
      setProjectNotify: (input: { projectId: string; on: boolean }) => {
        backend.mutedProjects = input.on
          ? backend.mutedProjects.filter((id) => id !== input.projectId)
          : [...backend.mutedProjects, input.projectId];
        return { projects: projectNotify(backend) };
      },
    } as never,
  });
  return { slot, backend };
}

function projectNotify(backend: Backend) {
  return [
    { id: "proj_ops", name: "Ops", personal: false },
    { id: "proj_personal", name: "Personal", personal: true },
  ].map((project) => ({ ...project, on: !backend.mutedProjects.includes(project.id) }));
}

function summarise(todos: Todo[]): QueueSummaryDto {
  const zero = () => ({ open: 0, urgent: 0, high: 0, deferred: 0, done: 0, total: 0 });
  const summary: QueueSummaryDto = { ...zero(), byThread: {} };
  for (const todo of todos) {
    const counts = (summary.byThread[todo.threadId] ??= zero());
    for (const tally of [counts, summary]) {
      tally.total += 1;
      if (todo.status !== "open") tally.done += 1;
      else if (isDeferred(todo, Date.now())) tally.deferred += 1;
      else {
        tally.open += 1;
        if (todo.priority === "urgent") tally.urgent += 1;
        if (todo.priority === "high") tally.high += 1;
      }
    }
  }
  return summary;
}

const renderPage = (todos: Todo[], settings?: Record<string, string | boolean>) =>
  renderWith(
    page as never,
    { subPath: "" },
    todos,
    settings === undefined ? {} : { settings },
  );

/** The count shown next to a filter's name. */
function countOn(control: HTMLElement): string | null {
  return control.querySelector("[data-count]")?.textContent ?? null;
}

type Slot = ReturnType<typeof renderPage>["slot"];

/** Select the whole of a text node's text, as a drag over it would. */
function select(element: HTMLElement, text: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null && !(node.textContent ?? "").includes(text)) node = walker.nextNode();
  if (node === null) throw new Error(`no text node with "${text}"`);
  const start = (node.textContent ?? "").indexOf(text);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + text.length);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
}

/** Open the panel behind the toolbar's "..." button. */
function openOptions(slot: Slot): HTMLElement {
  fireEvent.click(slot.getByRole("button", { name: /^View options/u }));
  return slot.getByRole("dialog", { name: "View options" });
}

function cardTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("article h3")).map(
    (heading) => heading.textContent ?? "",
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetQueueSummaryForTests();
  resetProjectNotifyCacheForTests();
  resetKeymapForTests();
  resetUiPrefsForTests();
  requestStore.close();
});
afterEach(cleanup);

describe("cached rows", () => {
  const second = makeTodo({ id: 2, threadId: "thr_b", title: "Pick a region" });

  it("shows the rows of the last read at once when a view mounts again", async () => {
    const first = renderPage([makeTodo(), second]).slot;
    await first.findByText("Pick the queue backend");
    cleanup();

    // Before the new read returns, the cached rows stand in for a loading notice.
    const again = renderPage([makeTodo(), second]);
    expect(again.slot.queryByText("Loading todos…")).toBeNull();
    again.slot.getByText("Pick a region");
    // The fresh read still runs.
    await waitFor(() => expect(again.backend.listInputs.length).toBeGreaterThan(0));
  });

  it("cuts a thread's rows from the cached list of every thread", async () => {
    const first = renderPage([makeTodo(), second]).slot;
    await first.findByText("Pick the queue backend");
    cleanup();

    const tab = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo(), second],
    ).slot;
    expect(tab.queryByText("Loading todos…")).toBeNull();
    tab.getByText("Pick the queue backend");
    expect(tab.queryByText("Pick a region")).toBeNull();
  });

  it("shows a loading notice when nothing is cached yet", () => {
    const { slot } = renderPage([makeTodo()]);
    slot.getByText("Loading todos…");
  });

  it("shows the cached project list at once when Settings opens again", async () => {
    const byProject = app.settingsSections.find((entry) => entry.id === "notify-projects")!;
    const first = renderWith(byProject as never, {}, []).slot;
    await first.findByRole("switch", { name: "Ops" });
    cleanup();

    const again = renderWith(byProject as never, {}, []).slot;
    expect(again.queryByText("Loading projects…")).toBeNull();
    again.getByRole("switch", { name: "Ops" });
  });
});

describe("registrations", () => {
  it("adds the page, the thread tab, the composer chip and the row marker", () => {
    expect(app.navPanels.map((panel) => [panel.id, panel.title, panel.path])).toEqual([
      ["todos", "Todos", "todos"],
    ]);
    expect(app.tabs).toHaveLength(1);
    expect(threadTab).toMatchObject({
      id: "todos",
      title: "Todos",
      context: { kind: "thread" },
      availability: "fixed",
    });
    expect(app.threadContextSegments.map((segment) => segment.id)).toEqual(["todos"]);
    expect(app.threadRowMetadata.map((item) => item.id)).toEqual(["todos"]);
  });
});

describe("the Todos page", () => {
  it("shows a todo as ask, pyramid and options with the recommendation marked", async () => {
    const { slot } = renderPage([makeTodo()]);

    const card = await slot.findByRole("article", {
      name: "Todo 1: Pick the queue backend",
    });
    const pyramid = within(card).getByTestId("pyramid");
    expect(pyramid.textContent).toContain("Use pg-boss: it reuses our Postgres.");
    expect(
      within(pyramid)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["No new infrastructure", "2k jobs/s is enough"]);

    const options = within(card).getAllByRole("radio");
    expect(options.map((option) => option.textContent)).toEqual([
      "pg-bossRecommendedRuns on the existing database",
      "BullMQNeeds a Redis instance",
    ]);
    // The live thread title wins over the one stored with the todo.
    expect(card.textContent).toContain("Platform › Queue work (live title)");
  });

  it("orders the queue by urgency by default", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    expect(cardTitles(slot.container)).toEqual([
      "Approve the production deploy",
      "Pick the queue backend",
    ]);
  });

  it("sends the picked option with the revision the user saw", async () => {
    const { slot, backend } = renderPage([makeTodo({ revision: 3 })]);
    const card = await slot.findByRole("article");

    const send = within(card).getByRole("button", { name: "Send and dismiss" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.click(within(card).getByRole("radio", { name: /BullMQ/u }));
    fireEvent.click(send);

    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 3, answers: [{ option: 2, text: null }] },
      ]);
    });
  });

  it("sends a note with the option, or free text instead of an option", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    fireEvent.change(within(card).getByRole("textbox", { name: "Note" }), {
      target: { value: "  Use SQS instead  " },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Send and dismiss" }));

    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: null, text: "Use SQS instead" }] },
      ]);
    });
  });

  it("asks for typed text when a todo has no options", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ type: "ask", questions: titleQuestion([]) }),
    ]);
    const card = await slot.findByRole("article");

    expect(within(card).queryByRole("radio")).toBeNull();
    const send = within(card).getByRole("button", { name: "Send and dismiss" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.change(within(card).getByRole("textbox", { name: "Your answer" }), {
      target: { value: "stage.example.com" },
    });
    fireEvent.click(send);

    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: null, text: "stage.example.com" }] },
      ]);
    });
  });

  it("answers a single-option todo with one click", async () => {
    const { slot, backend } = renderPage([
      makeTodo({
        type: "fyi",
        questions: titleQuestion(["Acknowledge"]),
      }),
    ]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Acknowledge" }));

    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: 1, text: null }] },
      ]);
    });
  });

  const launch = makeTodo({
    title: "Pricing page launch",
    questions: [
      {
        ask: "Which plan goes live first?",
        options: [
          { label: "Pro", detail: "Most signups" },
          { label: "Basic", detail: null },
        ],
        recommended: 1,
      },
      { ask: "Who announces it?", options: [], recommended: null },
    ],
  });

  it("asks several questions in one card and sends the answers together", async () => {
    const { slot, backend } = renderPage([launch]);
    const card = await slot.findByRole("article");

    const first = within(card).getByRole("group", {
      name: "Question 1: Which plan goes live first?",
    });
    const second = within(card).getByRole("group", {
      name: "Question 2: Who announces it?",
    });
    expect(
      within(first)
        .getAllByRole("radio")
        .map((option) => option.textContent),
    ).toEqual(["ProRecommendedMost signups", "Basic"]);
    expect(within(second).queryByRole("radio")).toBeNull();

    // Every question needs an answer before the todo can be sent.
    const send = within(card).getByRole("button", { name: "Send and dismiss" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.click(within(first).getByRole("radio", { name: /Basic/u }));
    expect(send).toHaveProperty("disabled", true);
    expect(card.textContent).toContain("1 of 2 answered");
    fireEvent.change(
      within(second).getByRole("textbox", { name: "Your answer for question 2" }),
      { target: { value: " Marketing " } },
    );
    expect(send).toHaveProperty("disabled", false);
    fireEvent.click(send);

    await waitFor(() => {
      expect(backend.answered).toEqual([
        {
          id: 1,
          revision: 1,
          answers: [
            { option: 2, text: null },
            { option: null, text: "Marketing" },
          ],
        },
      ]);
    });
  });

  it("takes a note per question", async () => {
    const { slot, backend } = renderPage([launch]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("radio", { name: /Pro/u }));
    fireEvent.click(
      within(card).getByRole("button", { name: "Add note for question 1" }),
    );
    fireEvent.change(
      within(card).getByRole("textbox", { name: "Note for question 1" }),
      { target: { value: "Annual billing only" } },
    );
    fireEvent.change(
      within(card).getByRole("textbox", { name: "Your answer for question 2" }),
      { target: { value: "Marketing" } },
    );
    fireEvent.click(within(card).getByRole("button", { name: "Send and dismiss" }));

    await waitFor(() => {
      expect(backend.answered).toEqual([
        {
          id: 1,
          revision: 1,
          answers: [
            { option: 1, text: "Annual billing only" },
            { option: null, text: "Marketing" },
          ],
        },
      ]);
    });
  });

  it("drops a pick when an update replaces that question's options", async () => {
    const { slot, backend } = renderPage([launch]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("radio", { name: /Basic/u }));
    fireEvent.change(
      within(card).getByRole("textbox", { name: "Your answer for question 2" }),
      { target: { value: "Marketing" } },
    );

    backend.todos = [
      {
        ...launch,
        revision: 2,
        questions: [
          {
            ask: "Which plan goes live first?",
            options: [
              { label: "Basic", detail: null },
              { label: "Team", detail: null },
            ],
            recommended: 2,
          },
          { ask: "Who announces it?", options: [], recommended: null },
        ],
      },
    ];
    await slot.behavior.emitRealtime("todos-changed", {});

    await within(card).findByRole("radio", { name: /Team/u });
    // "Basic" moved to position 1; the old pick of position 2 must not turn
    // into "Team". The typed answer to the unchanged question stays.
    expect(
      within(card)
        .getAllByRole("radio")
        .map((option) => option.getAttribute("aria-checked")),
    ).toEqual(["false", "false"]);
    expect(
      within(card).getByRole("textbox", { name: "Your answer for question 2" }),
    ).toHaveProperty("value", "Marketing");
    expect(
      within(card).getByRole("button", { name: "Send and dismiss" }),
    ).toHaveProperty("disabled", true);
  });

  it("filters by type and priority, and clears the filters", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    const toolbar = openOptions(slot);

    fireEvent.click(
      within(within(toolbar).getByRole("group", { name: "Type" })).getByRole(
        "button",
        { name: "Decide" },
      ),
    );
    expect(cardTitles(slot.container)).toEqual(["Pick the queue backend"]);

    fireEvent.click(
      within(within(toolbar).getByRole("group", { name: "Priority" })).getByRole(
        "button",
        { name: "Urgent" },
      ),
    );
    expect(cardTitles(slot.container)).toEqual([]);
    expect(slot.getByRole("status").textContent).toBe("No todos match these filters.");

    fireEvent.click(within(toolbar).getByRole("button", { name: "Clear filters" }));
    expect(cardTitles(slot.container)).toHaveLength(2);
  });

  it("filters by several threads and projects, and searches", async () => {
    const { slot } = renderPage([
      makeTodo(),
      makeTodo({ id: 3, title: "Second in the thread" }),
      urgentApprove,
      makeTodo({ id: 4, title: "Elsewhere", threadId: "thr_c", threadTitle: "Alone" }),
    ]);
    await slot.findByText("Approve the production deploy");
    const options = openOptions(slot);
    const threads = within(within(options).getByRole("group", { name: "Threads" }));
    const projects = within(within(options).getByRole("group", { name: "Projects" }));

    // The thread with the most todos comes first, then by name.
    expect(threads.getAllByRole("checkbox").map((box) => box.parentElement?.textContent)).toEqual(
      ["Queue work (live title)2", "Alone1", "Deploy1"],
    );
    fireEvent.click(threads.getByRole("checkbox", { name: "Deploy" }));
    expect(cardTitles(slot.container)).toEqual(["Approve the production deploy"]);
    fireEvent.click(threads.getByRole("checkbox", { name: "Alone" }));
    expect(cardTitles(slot.container)).toEqual(["Approve the production deploy", "Elsewhere"]);
    fireEvent.click(projects.getByRole("checkbox", { name: "Platform" }));
    expect(cardTitles(slot.container)).toEqual(["Elsewhere"]);
    fireEvent.click(projects.getByRole("checkbox", { name: "Ops" }));
    expect(cardTitles(slot.container)).toHaveLength(2);
    // The button says that filters are on while the panel is shut.
    expect(slot.getByRole("button", { name: "View options, 2 filters on" })).toBeTruthy();

    fireEvent.change(slot.getByRole("searchbox", { name: "Search todos" }), {
      target: { value: "deploy" },
    });
    expect(cardTitles(slot.container)).toEqual(["Approve the production deploy"]);
  });

  it("keeps one row of controls, the rest in a panel", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    const toolbar = within(slot.getByRole("toolbar"));
    expect(
      toolbar.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["View options", "List view", "Board view", "Feed view"]);
    expect(toolbar.queryAllByRole("combobox")).toHaveLength(0);
    expect(slot.queryByRole("button", { name: "Collapse todos" })).toBeNull();

    openOptions(slot);
    expect(toolbar.getAllByRole("combobox").length).toBeGreaterThan(1);
    fireEvent.keyDown(slot.getByRole("dialog"), { key: "Escape" });
    expect(slot.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(slot.getByRole("button", { name: "View options" }));

    openOptions(slot);
    fireEvent.pointerDown(slot.getByText("Approve the production deploy"));
    expect(slot.queryByRole("dialog")).toBeNull();
  });

  it("leaves the todo list's keys alone while the panel has focus", async () => {
    const { slot } = renderPage([makeTodo()]);
    await slot.findByRole("article");
    const options = openOptions(slot);
    fireEvent.keyDown(within(options).getByRole("button", { name: "Urgent" }), {
      key: "ArrowDown",
      code: "ArrowDown",
    });
    expect(slot.container.querySelector("[aria-current=true]")).toBeNull();
  });

  it("re-sorts and groups, and remembers the view", async () => {
    const first = renderPage([makeTodo(), urgentApprove]);
    await first.slot.findByText("Approve the production deploy");

    openOptions(first.slot);
    fireEvent.change(first.slot.getByRole("combobox", { name: "Sort todos" }), {
      target: { value: "oldest" },
    });
    expect(cardTitles(first.slot.container)).toEqual([
      "Pick the queue backend",
      "Approve the production deploy",
    ]);
    fireEvent.change(first.slot.getByRole("combobox", { name: "Group by" }), {
      target: { value: "thread" },
    });
    expect(
      first.slot.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Queue work (live title)1", "Deploy1"]);
    cleanup();

    const second = renderPage([makeTodo(), urgentApprove]);
    await second.slot.findByText("Approve the production deploy");
    openOptions(second.slot);
    expect(second.slot.getByRole("combobox", { name: "Sort todos" })).toHaveProperty(
      "value",
      "oldest",
    );
    expect(second.slot.getAllByRole("heading", { level: 2 })).toHaveLength(2);
  });

  const byThread = () =>
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ group: "thread" }),
    );

  it("folds a group, keeps its count, and remembers the fold", async () => {
    byThread();
    const first = renderPage([makeTodo(), urgentApprove]);
    await first.slot.findByText("Approve the production deploy");
    expect(cardTitles(first.slot.container)).toHaveLength(2);

    const toggle = first.slot.getByRole("button", { name: "Collapse Deploy" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);

    expect(cardTitles(first.slot.container)).toEqual(["Pick the queue backend"]);
    expect(
      first.slot
        .getByRole("button", { name: "Expand Deploy" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    // The folded group still says how many todos it holds and that one is urgent.
    expect(
      first.slot.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Deploy11 urgent", "Queue work (live title)1"]);
    cleanup();

    const second = renderPage([makeTodo(), urgentApprove]);
    await second.slot.findByText("Pick the queue backend");
    expect(cardTitles(second.slot.container)).toEqual(["Pick the queue backend"]);
    fireEvent.click(second.slot.getByRole("button", { name: "Expand Deploy" }));
    expect(cardTitles(second.slot.container)).toHaveLength(2);
  });

  it("folds and opens every group at once", async () => {
    byThread();
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");

    openOptions(slot);
    fireEvent.click(slot.getByRole("button", { name: "Collapse groups" }));
    expect(cardTitles(slot.container)).toEqual([]);
    expect(slot.getAllByRole("heading", { level: 2 })).toHaveLength(2);

    fireEvent.click(slot.getByRole("button", { name: "Expand groups" }));
    expect(cardTitles(slot.container)).toHaveLength(2);
    // Folding belongs to grouped lists only.
    fireEvent.change(slot.getByRole("combobox", { name: "Group by" }), {
      target: { value: "none" },
    });
    expect(slot.queryByRole("button", { name: "Collapse groups" })).toBeNull();
  });

  it("folds every todo to its top lines, and opens one at a time", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    const sendButtons = () => slot.queryAllByRole("button", { name: "Send and dismiss" });
    expect(sendButtons()).toHaveLength(2);

    openOptions(slot);
    fireEvent.click(slot.getByRole("button", { name: "Collapse todos" }));
    // The titles stay; what is under them goes.
    expect(cardTitles(slot.container)).toHaveLength(2);
    expect(sendButtons()).toHaveLength(0);
    expect(slot.getByRole("button", { name: "Expand todos" })).not.toBeNull();

    fireEvent.click(slot.getByRole("button", { name: "Expand todo 2" }));
    expect(sendButtons()).toHaveLength(1);
    expect(
      slot.getByRole("button", { name: "Collapse todo 2" }).getAttribute("aria-expanded"),
    ).toBe("true");
    // One open card means not all are folded.
    expect(slot.getByRole("button", { name: "Collapse todos" })).not.toBeNull();

    // A folded card also opens from its title.
    fireEvent.click(slot.getByText("Pick the queue backend"));
    expect(sendButtons()).toHaveLength(2);
    expect(slot.getByRole("button", { name: "Collapse todos" })).not.toBeNull();

    fireEvent.click(slot.getByRole("button", { name: "Collapse todos" }));
    fireEvent.click(slot.getByRole("button", { name: "Expand todos" }));
    expect(sendButtons()).toHaveLength(2);
  });

  it("shows a folded todo's newest message and its time under the title", async () => {
    const { slot } = renderPage([
      makeTodo({
        history: [
          historyEntry({ atMs: Date.now() - 50 * 60_000 }),
          historyEntry({
            atMs: Date.now() - 5 * 60_000,
            kind: "reply",
            text: "**2,100 jobs** a second on [pg-boss](https://example.com)\n\n- 7 times what we need",
            revision: null,
          }),
        ],
      }),
      makeTodo({ id: 2, title: "No messages yet", history: [] }),
    ]);
    const cards = await slot.findAllByRole("article");
    // An open card shows the newest message in full, not the one-line preview.
    expect(within(cards[0]!).queryByTestId("folded-latest")).toBeNull();

    openOptions(slot);
    fireEvent.click(slot.getByRole("button", { name: "Collapse todos" }));
    const line = within(cards[0]!).getByTestId("folded-latest");
    expect(line.textContent).toBe("Agent replied 5m ago · 2,100 jobs a second on pg-boss 7 times what we need");
    expect(within(cards[1]!).queryByTestId("folded-latest")).toBeNull();

    fireEvent.click(within(cards[0]!).getByRole("button", { name: "Expand todo 1" }));
    expect(within(cards[0]!).queryByTestId("folded-latest")).toBeNull();
  });

  it("leaves the folded preview out when the newest message is switched off", async () => {
    const todo = makeTodo({ history: [historyEntry({ atMs: Date.now() - 60_000 })] });
    const { slot } = renderPage([todo], { showLatest: false });
    await slot.findByRole("article");
    openOptions(slot);
    fireEvent.click(slot.getByRole("button", { name: "Collapse todos" }));
    expect(slot.queryByTestId("folded-latest")).toBeNull();
  });

  it("keeps a half-made answer while its todo is folded", async () => {
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("radio", { name: /BullMQ/u }));

    fireEvent.click(within(card).getByRole("button", { name: "Collapse todo 1" }));
    expect(within(card).queryByRole("radio", { name: /BullMQ/u })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Expand todo 1" }));
    expect(
      within(card).getByRole("radio", { name: /BullMQ/u }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("remembers folded todos across visits", async () => {
    const first = renderPage([makeTodo(), urgentApprove]);
    await first.slot.findByText("Approve the production deploy");
    openOptions(first.slot);
    fireEvent.click(first.slot.getByRole("button", { name: "Collapse todos" }));
    fireEvent.click(first.slot.getByRole("button", { name: "Expand todo 1" }));
    cleanup();
    resetUiPrefsForTests();

    const second = renderPage([makeTodo(), urgentApprove]);
    await second.slot.findByText("Approve the production deploy");
    expect(second.slot.getByRole("button", { name: "Collapse todo 1" })).not.toBeNull();
    expect(second.slot.getByRole("button", { name: "Expand todo 2" })).not.toBeNull();
  });

  it("opens the thread from a thread group's name, not from its fold", async () => {
    byThread();
    const { slot } = renderPage([makeTodo()]);
    await slot.findByText("Pick the queue backend");

    fireEvent.click(slot.getByRole("button", { name: "Queue work (live title)" }));
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: "thr_a" },
    ]);
    expect(cardTitles(slot.container)).toHaveLength(1);
    // One group needs no "Collapse groups".
    openOptions(slot);
    expect(slot.queryByRole("button", { name: "Collapse groups" })).toBeNull();
  });

  it("keeps a folded group's todo unseen and flags it as new", async () => {
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ group: "thread", collapsed: ["thread:thr_b"] }),
    );
    const { slot, backend } = renderPage([
      makeTodo({ seenRevision: 0 }),
      { ...urgentApprove, seenRevision: 0 },
    ]);
    await slot.findByText("Pick the queue backend");

    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 3000 });
    expect(
      slot.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Deploy11 urgent1 new", "Queue work (live title)1"]);

    // Opening the group puts the todo on screen, so it is reported then.
    fireEvent.click(slot.getByRole("button", { name: "Expand Deploy" }));
    await waitFor(() => expect(backend.seen).toEqual([[1], [2]]), {
      timeout: 3000,
    });
  });

  it("keeps a folded todo unseen and marks it with a dot until it is opened", async () => {
    const { slot, backend } = renderPage([
      makeTodo({
        revision: 2,
        seenRevision: 1,
        history: [historyEntry({ atMs: Date.now() - 60_000 })],
      }),
    ]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Collapse todo 1" }));

    const dot = within(card).getByTestId("unseen-dot");
    expect(dot.getAttribute("aria-label")).toBe("Updated");
    // The folded card shows the dot in place of the label.
    expect(within(card).queryByText("Updated")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(backend.seen).toEqual([]);

    fireEvent.click(within(card).getByRole("button", { name: "Expand todo 1" }));
    expect(within(card).queryByTestId("unseen-dot")).toBeNull();
    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 3000 });
  });

  it("shows no dot on a folded todo that was already seen", async () => {
    const { slot } = renderPage([makeTodo({ revision: 2, seenRevision: 2 })]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Collapse todo 1" }));
    expect(within(card).queryByTestId("unseen-dot")).toBeNull();
  });

  it("shows finished todos with the answer that was given", async () => {
    const answered = makeTodo({
      status: "answered",
      closedAtMs: Date.now() - 60_000,
      answers: [
        { option: 2, optionLabel: "BullMQ", text: "Use the shared Redis" },
      ],
      delivery: "sent",
    });
    const { slot, backend } = renderPage([answered]);

    await slot.findByText("Nothing is waiting on you.");
    openOptions(slot);
    fireEvent.click(
      within(slot.getByRole("group", { name: "Status" })).getByRole("button", {
        name: "Done",
      }),
    );

    const outcome = await slot.findByTestId("outcome");
    expect(backend.listInputs.at(-1)).toEqual({ status: "done" });
    expect(outcome.textContent).toContain('You chose "BullMQ" 1m ago');
    expect(outcome.textContent).toContain("Use the shared Redis");
    expect(outcome.textContent).toContain("Sent to the thread");
    expect(slot.queryByRole("button", { name: "Send and dismiss" })).toBeNull();
  });

  it("shows the answer to each question of a finished todo", async () => {
    const answered = makeTodo({
      title: "Pricing page launch",
      status: "answered",
      closedAtMs: Date.now() - 60_000,
      questions: [
        {
          ask: "Which plan goes live first?",
          options: [
            { label: "Pro", detail: null },
            { label: "Basic", detail: null },
          ],
          recommended: 1,
        },
        { ask: "Who announces it?", options: [], recommended: null },
      ],
      answers: [
        { option: 2, optionLabel: "Basic", text: "Annual billing only" },
        { option: null, optionLabel: null, text: "Marketing" },
      ],
      delivery: "sent",
    });
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ status: "done" }),
    );
    const { slot } = renderPage([answered]);

    const card = await slot.findByRole("article");
    expect(card.textContent).toContain("1. Which plan goes live first?");
    expect(
      within(within(card).getByRole("list", { name: "Options for question 1" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["ProRecommended", "BasicYour answer"]);
    expect(card.textContent).toContain("Your note: Annual billing only");
    expect(card.textContent).toContain("2. Who announces it?");
    expect(card.textContent).toContain("Your answer: Marketing");
    expect(within(card).getByTestId("outcome").textContent).toContain(
      "You answered 1m ago",
    );
  });

  it("offers to send a failed delivery again", async () => {
    const failed = makeTodo({
      status: "answered",
      closedAtMs: Date.now(),
      answers: [{ option: 1, optionLabel: "pg-boss", text: null }],
      delivery: "failed",
      deliveryError: "thread is archived",
    });
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ status: "done" }),
    );
    const { slot } = renderPage([failed]);

    const outcome = await slot.findByTestId("outcome");
    expect(outcome.textContent).toContain(
      "Not delivered to the thread: thread is archived",
    );
    expect(within(outcome).getByRole("button", { name: "Send again" })).toBeTruthy();
  });

  it("refetches when the server says the queue changed", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    await slot.findByText("Pick the queue backend");

    backend.todos = [makeTodo(), urgentApprove];
    await slot.behavior.emitRealtime("todos-changed", {});

    await slot.findByText("Approve the production deploy");
  });

  it("marks an unseen todo New, then reports it seen", async () => {
    const { slot, backend } = renderPage([makeTodo({ seenRevision: 0 })]);

    const card = await slot.findByRole("article");
    expect(within(card).getByText("New")).toBeTruthy();
    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 3000 });
    // The marker stays for this visit.
    expect(within(card).getByText("New")).toBeTruthy();
  });

  it("shows what changed on an updated todo and folds its history", async () => {
    const { slot } = renderPage([
      makeTodo({
        revision: 2,
        seenRevision: 1,
        changeNote: "Benchmarks are in",
        updatedAtMs: Date.now() - 5 * 60_000,
        history: [historyEntry({ atMs: Date.now() - 5 * 60_000 })],
      }),
    ]);

    const card = await slot.findByRole("article");
    expect(within(card).getByText("Updated")).toBeTruthy();
    expect(within(card).getByTestId("latest-activity").textContent).toBe(
      "Updated 5m agoBenchmarks are in",
    );
    expect(within(card).queryByRole("list", { name: "" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "History (1)" }));
    const history = within(card).getByRole("list", { name: "History" });
    expect(history.textContent).toContain("Agent updated · 5m ago");
    expect(history.textContent).toContain("Benchmarks are in");
  });

  it("keeps details folded until asked for", async () => {
    const { slot } = renderPage([makeTodo({ details: "Benchmark table goes here" })]);

    const card = await slot.findByRole("article");
    expect(card.textContent).not.toContain("Benchmark table goes here");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(card.textContent).toContain("Benchmark table goes here");
  });

  it("keeps details and history open after leaving the queue", async () => {
    const todo = () =>
      makeTodo({
        details: "Benchmark table goes here",
        history: [historyEntry({ atMs: Date.now() - 5 * 60_000 })],
      });
    const expanded = (card: HTMLElement) =>
      ["Details", "History (1)"].map((name) =>
        within(card).getByRole("button", { name }).getAttribute("aria-expanded"),
      );
    const first = renderPage([todo()]);
    const card = await first.slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));
    fireEvent.click(within(card).getByRole("button", { name: "History (1)" }));

    // The user looks at another tab: the card is built anew on return.
    first.slot.unmount();
    const second = renderPage([todo()]);
    const again = await second.slot.findByRole("article");
    expect(expanded(again)).toEqual(["true", "true"]);
    expect(again.textContent).toContain("Benchmark table goes here");

    // Shut again, they stay shut.
    fireEvent.click(within(again).getByRole("button", { name: "Details" }));
    second.slot.unmount();
    const third = await renderPage([todo()]).slot.findByRole("article");
    expect(expanded(third)).toEqual(["false", "true"]);
  });

  it("opens the thread a todo belongs to", async () => {
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("button", { name: /Queue work/u }));

    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: "thr_a" },
    ]);
  });
});

describe("the feed", () => {
  const showFeed = (slot: Slot) =>
    fireEvent.click(slot.getByRole("button", { name: "Feed view" }));
  const rows = (slot: Slot) =>
    within(slot.getByRole("list", { name: "Feed" }))
      .getAllByRole("listitem")
      .map((row) => `${row.getAttribute("data-kind")} ${row.getAttribute("data-todo")}`);
  const queue = () => [
    makeTodo({
      id: 1,
      title: "Waiting now",
      createdAtMs: 100,
      history: [
        historyEntry({ atMs: 400, text: "Numbers are **in**" }),
        historyEntry({ atMs: 600, by: "user", kind: "note", text: "Which ones?" }),
      ],
    }),
    makeTodo({
      id: 2,
      title: "Finished",
      type: "review",
      status: "dismissed",
      createdAtMs: 200,
      closedAtMs: 500,
      closeReason: "Too late",
    }),
  ];

  it("lists messages and updates of open and finished todos, and is remembered", async () => {
    const first = renderPage(queue());
    await first.slot.findByText("Waiting now");
    showFeed(first.slot);
    await first.slot.findByText("Too late");
    const all = ["note 1", "dismiss 2", "update 1", "filed 2", "filed 1"];
    expect(rows(first.slot)).toEqual(all);
    expect(first.slot.getByText("Which ones?")).toBeTruthy();
    expect(first.slot.queryAllByRole("article")).toHaveLength(0);

    // The order is the time and every status shows: nothing to group or sort.
    const panel = openOptions(first.slot);
    expect(within(panel).queryByRole("group", { name: "Status" })).toBeNull();
    expect(within(panel).queryAllByRole("combobox")).toHaveLength(0);
    fireEvent.click(within(panel).getByRole("button", { name: /^Review/u }));
    expect(rows(first.slot)).toEqual(["dismiss 2", "filed 2"]);
    fireEvent.click(within(panel).getByRole("button", { name: "Clear filters" }));
    cleanup();

    const second = renderPage(queue());
    await second.slot.findByText("Too late");
    expect(rows(second.slot)).toEqual(all);
  });

  it("sets the option the user picked apart from their note", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot } = renderPage([
      makeTodo({
        status: "answered",
        closedAtMs: 5_000,
        answers: [{ option: 2, optionLabel: "BullMQ", text: "we have Redis" }],
      }),
    ]);
    const choice = await slot.findByText("BullMQ");
    expect(choice.closest("strong")?.textContent).toBe("BullMQ");
    expect(choice.closest("p")?.textContent).toBe("BullMQ — we have Redis");
  });

  it("replies to a row's message, or to the text selected in it", async () => {
    const { slot, backend } = renderPage(queue());
    await slot.findByText("Waiting now");
    showFeed(slot);
    const closed = (await slot.findByText("Too late")).closest("li")!;
    fireEvent.click(within(closed).getByRole("button", { name: "Reply" }));
    let box = within(closed).getByRole("dialog", { name: "Reply about todo 2" });
    const type = (text: string) => {
      const field = within(box).getByRole("textbox", { name: "Your reply" });
      fireEvent.change(field, { target: { value: text } });
      fireEvent.click(within(box).getByRole("button", { name: "Send" }));
    };
    type("Tomorrow then?");
    await waitFor(() => expect(backend.asked).toHaveLength(1));
    expect(backend.asked[0]).toEqual({ id: 2, text: "> Too late\n\nTomorrow then?" });
    await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());

    const note = slot.getByText("Which ones?").closest("li")!;
    select(note, "Which");
    fireEvent.click(
      await within(note).findByRole("button", { name: "Reply to the selected text" }),
    );
    box = within(note).getByRole("dialog", { name: "Reply about todo 1" });
    type("All of them");
    await waitFor(() => expect(backend.asked).toHaveLength(2));
    expect(backend.asked[1]).toEqual({ id: 1, text: "> Which\n\nAll of them" });
    document.getSelection()?.removeAllRanges();
  });

  it("opens and folds a long message with a click on it", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const long = `Start ${"and on it goes ".repeat(30)}`.trim();
    const { slot } = renderPage([
      makeTodo({
        createdAtMs: 1,
        history: [historyEntry({ by: "user", kind: "note", text: `${long}\nhttps://example.com/a` })],
      }),
    ]);
    const body = await slot.findByText(/^Start and on/u);
    fireEvent.click(body);
    expect(slot.getByRole("button", { name: "Less" })).toBeTruthy();
    fireEvent.click(body);
    expect(slot.getByRole("button", { name: "More" })).toBeTruthy();
    // A link still is a link, and selecting text is not a click on it.
    fireEvent.click(slot.getByRole("link", { name: /example\.com/u }));
    expect(slot.getByRole("button", { name: "More" })).toBeTruthy();
    select(body, "and on");
    fireEvent.click(body);
    expect(slot.getByRole("button", { name: "More" })).toBeTruthy();
    document.getSelection()?.removeAllRanges();
  });

  it("shows only unread rows, or only read ones", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot } = renderPage([
      makeTodo({
        id: 1,
        createdAtMs: 100,
        seenRevision: 1,
        revision: 2,
        history: [historyEntry({ atMs: 400 })],
      }),
      makeTodo({ id: 2, createdAtMs: 200 }),
    ]);
    await slot.findByRole("list", { name: "Feed" });
    const choose = (name: RegExp) =>
      fireEvent.click(within(slot.getByRole("group", { name: "Show" })).getByRole("button", { name }));
    openOptions(slot);
    choose(/^Unread/u);
    expect(rows(slot)).toEqual(["update 1"]);
    choose(/^Read/u);
    expect(rows(slot)).toEqual(["filed 2", "filed 1"]);
    choose(/^Read/u);
    expect(rows(slot)).toHaveLength(3);
  });

  it("filters rows by what they tell, together with the other filters", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot, backend } = renderPage([
      makeTodo({
        id: 1,
        type: "review",
        createdAtMs: 100,
        revision: 2,
        keptUnread: [100],
        history: [
          historyEntry({ atMs: 400 }),
          historyEntry({ atMs: 500, by: "user", kind: "note" }),
        ],
      }),
      makeTodo({ id: 2, createdAtMs: 200, seenRevision: 0 }),
      makeTodo({ id: 3, createdAtMs: 300 }),
    ]);
    await slot.findByRole("list", { name: "Feed" });
    openOptions(slot);
    const names = () =>
      within(slot.getByRole("group", { name: "Updates" }))
        .getAllByRole("button")
        .map((button) => `${button.textContent}`);
    const choose = (group: string, name: RegExp) =>
      fireEvent.click(within(slot.getByRole("group", { name: group })).getByRole("button", { name }));
    const count = (group: string, name: RegExp) =>
      countOn(within(slot.getByRole("group", { name: group })).getByRole("button", { name }));
    // Only what there is; the counts are rows.
    expect(names()).toEqual(["New todo3", "Agent updated1", "You sent1"]);
    choose("Updates", /^Agent updated/u);
    expect(rows(slot)).toEqual(["update 1"]);
    slot.getByRole("button", { name: "View options, 1 filter on" });
    // The other filters count what these rows leave.
    expect(count("Type", /^Review/u)).toBe("1");
    expect(count("Type", /^Decide/u)).toBe("0");
    choose("Updates", /^You sent/u);
    expect(rows(slot)).toEqual(["note 1", "update 1"]);
    choose("Updates", /^Agent updated/u);
    choose("Updates", /^You sent/u);

    choose("Show", /^Unread/u);
    expect(rows(slot)).toEqual(["update 1", "filed 2", "filed 1"]);
    expect(names()).toEqual(["New todo2", "Agent updated1"]);
    choose("Updates", /^New todo/u);
    expect(rows(slot)).toEqual(["filed 2", "filed 1"]);

    // The hidden update of the first todo stays unread.
    fireEvent.click(slot.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(slot.queryByRole("list", { name: "Feed" })).toBeNull(), {
      timeout: 4_000,
    });
    expect(backend.seen).toEqual([]);
    choose("Updates", /^New todo/u);
    expect(rows(slot)).toEqual(["update 1"]);

    // The list and the board have no rows to filter.
    choose("Updates", /^Agent updated/u);
    fireEvent.click(slot.getByRole("button", { name: "List view" }));
    expect(await slot.findAllByRole("article")).toHaveLength(3);
    expect(slot.queryByRole("group", { name: "Updates" })).toBeNull();
    slot.getByRole("button", { name: "View options" });
    showFeed(slot);
    fireEvent.click(slot.getByRole("button", { name: "Clear filters" }));
    expect(rows(slot)).toHaveLength(5);
  }, 20_000);

  it("keeps the unread filter to itself: the list and the board show all", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed","seen":"unread"}');
    const { slot } = renderPage([makeTodo({ id: 1, seenRevision: 0 }), makeTodo({ id: 2 })]);
    await slot.findByRole("list", { name: "Feed" });
    expect(rows(slot)).toEqual(["filed 1"]);
    openOptions(slot);
    for (const name of ["List view", "Board view"]) {
      fireEvent.click(slot.getByRole("button", { name }));
      expect(await slot.findAllByRole("article")).toHaveLength(2);
      expect(slot.queryByRole("group", { name: "Show" })).toBeNull();
      // No filter is on, so none is counted.
      slot.getByRole("button", { name: "View options" });
    }

    // Clearing the filters of the list leaves the feed's own one alone.
    fireEvent.click(slot.getByRole("button", { name: "List view" }));
    fireEvent.change(slot.getByRole("searchbox"), { target: { value: "#2" } });
    fireEvent.click(slot.getByRole("button", { name: "Clear filters" }));
    showFeed(slot);
    expect(rows(slot)).toEqual(["filed 1"]);
    slot.getByRole("button", { name: "View options, 1 filter on" });
  });

  it("marks one row read from its dot, or every row shown", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed","seen":"unread"}');
    const { slot, backend } = renderPage([
      makeTodo({ id: 1, createdAtMs: 100, seenRevision: 0 }),
      makeTodo({ id: 2, createdAtMs: 200, seenRevision: 0, type: "review" }),
      makeTodo({ id: 3, createdAtMs: 300, seenRevision: 0, status: "dismissed", closedAtMs: 1 }),
      makeTodo({ id: 4, createdAtMs: 400 }),
    ]);
    backend.keepSeen = true;
    await slot.findByRole("list", { name: "Feed" });
    fireEvent.click(slot.getByRole("button", { name: "Mark todo 2 as read" }));
    await waitFor(() => expect(rows(slot)).toEqual(["filed 3", "filed 1"]));
    expect(slot.queryByRole("dialog")).toBeNull();

    // Only what the filters show is marked.
    fireEvent.change(slot.getByRole("searchbox"), { target: { value: "#3" } });
    fireEvent.click(slot.getByRole("button", { name: "Mark all read" }));
    await slot.findByText("No todos match these filters.");
    expect(backend.marked).toHaveLength(1);
    expect(backend.seen).toEqual([[3]]);
    fireEvent.change(slot.getByRole("searchbox"), { target: { value: "" } });
    await waitFor(() => expect(rows(slot)).toEqual(["filed 1"]));
    fireEvent.click(slot.getByRole("button", { name: "Mark all read" }));
    await slot.findByText("No todos match these filters.");
    expect(slot.queryByRole("button", { name: "Mark all read" })).toBeNull();
  });

  it("drops a todo from the unread rows once it is read", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed","seen":"unread"}');
    const { slot, backend } = renderPage([
      makeTodo({ id: 1, title: "Fresh one", seenRevision: 0 }),
      makeTodo({ id: 2, title: "Other one", seenRevision: 0 }),
    ]);
    backend.keepSeen = true;
    fireEvent.click(await slot.findByRole("button", { name: "Open todo 1: Fresh one" }));
    const modal = slot.getByRole("dialog", { name: "Todo #1" });
    // It goes from the view behind; the open window stays.
    await waitFor(() => expect(slot.getAllByText("Fresh one")).toHaveLength(1), {
      timeout: 4_000,
    });
    expect(modal.textContent).toContain("Fresh one");
    fireEvent.click(within(modal).getByRole("button", { name: "Close" }));
    expect(slot.queryByText("Fresh one")).toBeNull();
    expect(slot.getByText("Other one")).toBeTruthy();
  });

  it("counts a message as read once it is opened, and drops it when folded", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed","seen":"unread"}');
    const text = `Start ${"and on it goes ".repeat(30)}`.trim();
    const { slot, backend } = renderPage([
      makeTodo({
        id: 1,
        createdAtMs: 1,
        status: "dismissed",
        closedAtMs: 2,
        replyUnseen: true,
        history: [historyEntry({ atMs: 3, kind: "reply", text })],
      }),
      makeTodo({ id: 2, seenRevision: 0 }),
    ]);
    backend.keepSeen = true;
    fireEvent.click(await slot.findByRole("button", { name: "More" }));
    await waitFor(() =>
      expect(slot.queryByRole("button", { name: "Mark todo 1 as read" })).toBeNull(),
    );
    expect(backend.marked).toEqual([{ id: 1, atMs: 3, unread: false, newest: true }]);
    // Still there to read; only its dot is gone.
    expect(rows(slot)).toEqual(["filed 2", "reply 1"]);
    const leaving = () =>
      slot.getAllByRole("listitem").map((row) => row.getAttribute("data-leaving"));
    await waitFor(() => expect(slot.container.querySelector("[aria-busy]")).toBeNull());
    expect(leaving()).toEqual([null, null]);
    // Folded, it fades like a row whose dot was clicked. Opened again, it stays.
    fireEvent.click(slot.getByRole("button", { name: "Less" }));
    expect(leaving()).toEqual([null, "true"]);
    fireEvent.click(slot.getByRole("button", { name: "More" }));
    expect(leaving()).toEqual([null, null]);
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(rows(slot)).toEqual(["filed 2", "reply 1"]);

    fireEvent.click(slot.getByRole("button", { name: "Less" }));
    expect(leaving()).toEqual([null, "true"]);
    await waitFor(() => expect(rows(slot)).toEqual(["filed 2"]), { timeout: 4_000 });
  });

  it("greys the dot of a read todo, and a click turns it unread again", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot, backend } = renderPage([
      makeTodo({
        id: 1,
        title: "Keep me",
        createdAtMs: 1,
        seenRevision: 0,
        history: [historyEntry({ atMs: 3, revision: null })],
      }),
    ]);
    backend.keepSeen = true;
    const read = { name: "Mark todo 1 as read" };
    const unread = { name: "Mark todo 1 as unread" };
    const [newest] = await slot.findAllByRole("button", { name: "Open todo 1: Keep me" });
    // Each message of the agent has a dot, and only the newest is news.
    expect(slot.getAllByRole("button", read)).toHaveLength(1);
    expect(slot.getAllByRole("button", unread)).toHaveLength(1);

    fireEvent.click(newest!);
    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 4_000 });
    fireEvent.click(slot.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(slot.getAllByRole("button", unread)).toHaveLength(2));
    fireEvent.click(slot.getAllByRole("button", unread)[0]!);
    await slot.findByRole("button", read);

    // Opened once more it counts as read again, though nothing in it changed.
    fireEvent.click(newest!);
    await waitFor(() => expect(backend.seen).toEqual([[1], [1]]), { timeout: 4_000 });
    fireEvent.click(slot.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(slot.getAllByRole("button", unread)).toHaveLength(2));
  }, 20_000);

  it("marks the very message whose dot was clicked, an older one too", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot, backend } = renderPage([
      makeTodo({
        id: 1,
        createdAtMs: 1,
        seenRevision: 0,
        history: [
          historyEntry({ atMs: 3, revision: null }),
          historyEntry({ atMs: 4, by: "user", kind: "note" }),
        ],
      }),
    ]);
    await slot.findByRole("list", { name: "Feed" });
    const dots = () =>
      slot.getAllByRole("listitem").map((row) => {
        const dot = within(row).queryByRole("button", { name: /^Mark todo/ });
        return dot === null ? null : dot.getAttribute("aria-label")!.split(" ").pop();
      });
    const click = (row: number) =>
      fireEvent.click(
        within(slot.getAllByRole("listitem")[row]!).getByRole("button", { name: /^Mark todo/ }),
      );
    const settled = () =>
      waitFor(() => expect(slot.container.querySelector("[aria-busy]")).toBeNull(), {
        timeout: 4_000,
      });
    // The user's own message has none.
    expect(dots()).toEqual([null, "read", "unread"]);
    click(2);
    // At once, and the news above it stays news.
    expect(dots()).toEqual([null, "read", "read"]);
    await settled();
    click(1);
    await settled();
    expect(dots()).toEqual([null, "unread", "read"]);
    click(2);
    await settled();
    expect(dots()).toEqual([null, "unread", "unread"]);
    expect(backend.marked).toEqual([
      { id: 1, atMs: 1, unread: true, newest: false },
      { id: 1, atMs: 3, unread: false, newest: true },
      { id: 1, atMs: 1, unread: false, newest: false },
    ]);
  }, 20_000);

  it("answers a click on a dot at once, and takes it back when it fails", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed","seen":"unread"}');
    const { slot, backend } = renderPage([makeTodo({ id: 1, seenRevision: 0 })]);
    const read = { name: "Mark todo 1 as read" };
    const unread = { name: "Mark todo 1 as unread" };
    backend.seenError = "server is away";
    fireEvent.click(await slot.findByRole("button", read));
    // Grey and blinking before the server has said anything; the row fades.
    const dot = slot.getByRole("button", unread);
    expect(dot.getAttribute("aria-busy")).toBe("true");
    expect(dot.closest("li")?.getAttribute("data-leaving")).toBe("true");
    // A second click while it waits does nothing.
    fireEvent.click(dot);
    const back = await slot.findByRole("button", read, { timeout: 4_000 });
    expect(back.getAttribute("aria-busy")).toBeNull();
    expect(back.closest("li")?.getAttribute("data-leaving")).toBeNull();
    expect(backend.marked).toHaveLength(1);

    backend.seenError = null;
    fireEvent.click(back);
    await slot.findByText("No todos match these filters.", {}, { timeout: 4_000 });
  }, 20_000);

  it("says beside each title where the todo stands now", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot } = renderPage([
      makeTodo({ id: 1, createdAtMs: 5 }),
      makeTodo({ id: 2, createdAtMs: 4, deferredUntilMs: Date.now() + 3_600_000 }),
      makeTodo({ id: 3, createdAtMs: 3, status: "answered" }),
      makeTodo({ id: 4, createdAtMs: 2, status: "dismissed" }),
      makeTodo({ id: 5, createdAtMs: 1, status: "withdrawn" }),
    ]);
    await slot.findByRole("list", { name: "Feed" });
    expect(slot.getAllByTestId("todo-state").map((chip) => chip.textContent)).toEqual([
      "Open",
      "Deferred",
      "Answered",
      "Dismissed",
      "Withdrawn",
    ]);
  });

  it("opens the todo of a row in a modal, and goes back to the row", async () => {
    const { slot } = renderPage(queue());
    await slot.findByText("Waiting now");
    showFeed(slot);
    await slot.findByText("Too late");
    const [newest] = slot.getAllByRole("button", { name: "Open todo 1: Waiting now" });
    newest!.focus();
    fireEvent.click(newest!);
    const modal = slot.getByRole("dialog", { name: "Todo #1" });
    expect(within(modal).getAllByRole("radio").length).toBeGreaterThan(0);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(slot.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(newest);
  });

  it("marks what is unseen until its todo is opened", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ id: 1, title: "Unseen one", seenRevision: 0 }),
      makeTodo({ id: 2, title: "Seen one" }),
    ]);
    await slot.findByText("Unseen one");
    showFeed(slot);
    await waitFor(() => expect(rows(slot)).toHaveLength(2));
    backend.seen.length = 0;
    expect(slot.getAllByRole("button", { name: /as read$/u })).toHaveLength(1);
    fireEvent.click(slot.getByRole("button", { name: "Open todo 1: Unseen one" }));
    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 3_000 });
  });

  it("shows the newest 50 rows, and more on request", async () => {
    window.localStorage.setItem("todo-queue:view:page", '{"layout":"feed"}');
    const { slot } = renderPage(
      Array.from({ length: 53 }, (_, index) =>
        makeTodo({ id: index + 1, createdAtMs: index + 1, recommendation: null }),
      ),
    );
    await slot.findByRole("list", { name: "Feed" });
    expect(rows(slot)).toHaveLength(50);
    expect(rows(slot)[0]).toBe("filed 53");
    fireEvent.click(slot.getByRole("button", { name: "Show 3 more" }));
    expect(rows(slot)).toHaveLength(53);
    expect(slot.queryByRole("button", { name: /^Show \d/u })).toBeNull();
    // Many rows to draw, slow on a busy machine.
  }, 20_000);
});

describe("the board", () => {
  const showBoard = (slot: ReturnType<typeof renderPage>["slot"]) =>
    fireEvent.click(slot.getByRole("button", { name: "Board view" }));
  const columns = (slot: ReturnType<typeof renderPage>["slot"]) =>
    slot
      .getAllByRole("region")
      .map((column) => [column.getAttribute("aria-label"), cardTitles(column)]);
  const queue = () => [
    makeTodo({ id: 1, title: "Waiting now" }),
    makeTodo({ id: 2, title: "Set aside", deferredUntilMs: Date.now() + 3_600_000 }),
    makeTodo({ id: 3, title: "Finished", status: "dismissed", closedAtMs: 5 }),
  ];

  it("switches between the list and a column per status, and remembers it", async () => {
    const first = renderPage(queue());
    await first.slot.findByText("Waiting now");
    const list = first.slot.getByRole("button", { name: "List view" });
    expect(list.getAttribute("aria-pressed")).toBe("true");
    expect(cardTitles(first.slot.container)).toEqual(["Waiting now"]);

    showBoard(first.slot);
    await first.slot.findByText("Finished");
    expect(columns(first.slot)).toEqual([
      ["Open", ["Waiting now"]],
      ["Deferred", ["Set aside"]],
      ["Done", ["Finished"]],
    ]);
    // The columns are the statuses, so there is no status to pick.
    openOptions(first.slot);
    expect(first.slot.queryByRole("group", { name: "Status" })).toBeNull();
    cleanup();

    const second = renderPage(queue());
    await second.slot.findByText("Finished");
    fireEvent.click(second.slot.getByRole("button", { name: "List view" }));
    await waitFor(() =>
      expect(cardTitles(second.slot.container)).toEqual(["Waiting now"]),
    );
  });

  const openCard = (slot: Slot, id: number) => {
    fireEvent.click(slot.getByRole("button", { name: `Expand todo ${id}` }));
    return slot.getByRole("dialog", { name: `Todo #${id}` });
  };

  it("opens a card in a modal to answer it, and leaves the column as it is", async () => {
    const { slot, backend } = renderPage(queue());
    await slot.findByText("Waiting now");
    showBoard(slot);
    await slot.findByText("Finished");
    const board = slot.getByRole("region", { name: "Open" });
    expect(within(board).queryAllByRole("radio")).toHaveLength(0);

    // Its arrow takes no space: it is there for the keyboard alone.
    const arrow = within(board).getByRole("button", { name: "Expand todo 1" });
    expect(arrow.className.split(" ")).toContain("sr-only");
    // Anywhere on the card opens it, not only its title.
    fireEvent.click(within(board).getByRole("article"));
    const modal = slot.getByRole("dialog", { name: "Todo #1" });
    expect(modal.contains(document.activeElement)).toBe(true);
    expect(within(board).queryAllByRole("radio")).toHaveLength(0);
    fireEvent.click(within(modal).getByRole("radio", { name: /BullMQ/u }));
    fireEvent.click(within(modal).getByRole("button", { name: "Send only" }));
    await waitFor(() => expect(backend.noted).toHaveLength(1));
    // Sending without closing leaves the todo open to look at.
    expect(slot.getByRole("dialog", { name: "Todo #1" })).toBeTruthy();

    fireEvent.click(within(modal).getByRole("radio", { name: /pg-boss/u }));
    fireEvent.click(within(modal).getByRole("button", { name: "Send and dismiss" }));
    await waitFor(() => expect(backend.answered).toHaveLength(1));
    await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  });

  it("closes the modal on Escape, its button and a click beside it, keeping the answer", async () => {
    const { slot } = renderPage(queue());
    await slot.findByText("Waiting now");
    showBoard(slot);
    await slot.findByText("Finished");

    let modal = openCard(slot, 1);
    fireEvent.click(within(modal).getByRole("radio", { name: /BullMQ/u }));
    fireEvent.click(within(modal).getByRole("button", { name: "Add note" }));
    // Escape in the note goes back to the todo first.
    fireEvent.keyDown(within(modal).getByRole("textbox", { name: "Note" }), { key: "Escape" });
    expect(slot.queryByRole("dialog")).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(slot.queryByRole("dialog")).toBeNull();
    expect(document.activeElement?.getAttribute("data-todo-id")).toBe("1");

    modal = openCard(slot, 1);
    expect(
      within(modal).getByRole("radio", { name: /BullMQ/u }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(within(modal).getByRole("button", { name: "Close" }));
    expect(slot.queryByRole("dialog")).toBeNull();

    modal = openCard(slot, 1);
    fireEvent.pointerDown(within(modal).getByRole("article"));
    expect(slot.queryByRole("dialog")).not.toBeNull();
    fireEvent.pointerDown(modal.parentElement!);
    expect(slot.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["status", /Deferred$/u],
    ["project", /Platform ›/u],
    ["thread", /Queue work/u],
    ["type", /Decide/u],
    ["priority", /High/u],
  ])("leaves the %s out of the cards when the columns say it", async (group, said) => {
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ layout: "board", boardGroup: group, status: "deferred" }),
    );
    const { slot } = renderPage([
      makeTodo({
        priority: "high",
        deferredUntilMs: Date.now() + 3_600_000,
      }),
    ]);
    const card = await slot.findByRole("article");
    const parts = () =>
      Array.from(slot.getAllByRole("article").at(-1)!.querySelectorAll("header > *")).map(
        (part) => part.textContent ?? "",
      );
    const shows = () => parts().some((part) => said.test(part));
    expect(shows()).toBe(false);
    // The window over the board has no column to say it.
    fireEvent.click(card);
    expect(shows()).toBe(true);
  });

  it("counts a todo as seen once its modal is open", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ id: 1, title: "Unseen one", seenRevision: 0 }),
      makeTodo({ id: 2, title: "Unseen two", seenRevision: 0 }),
    ]);
    await slot.findByText("Unseen one");
    showBoard(slot);
    await waitFor(() => expect(slot.getAllByRole("region")).toHaveLength(3));
    openCard(slot, 2);
    await waitFor(() => expect(backend.seen).toEqual([[2]]), { timeout: 3_000 });
  });

  it("keeps the board's keys out of the modal", async () => {
    const { slot } = renderPage([
      makeTodo({ id: 1, title: "First" }),
      makeTodo({ id: 2, title: "Second" }),
    ]);
    await slot.findByText("First");
    showBoard(slot);
    await waitFor(() => expect(slot.getAllByRole("region")).toHaveLength(3));
    const modal = openCard(slot, 1);
    const card = within(modal).getByRole("article");
    fireEvent.keyDown(card, { key: "ArrowDown", code: "ArrowDown" });
    expect(card.getAttribute("aria-current")).toBe("true");
    expect(slot.queryByRole("dialog", { name: "Todo #1" })).not.toBeNull();
    // Tab goes round inside it.
    const buttons = within(modal).getAllByRole("button");
    buttons[0]!.focus();
    fireEvent.keyDown(buttons[0]!, { key: "Tab", shiftKey: true });
    expect(modal.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(buttons[0]);
  });

  it("applies the filters to every column and says when one is empty", async () => {
    const { slot } = renderPage(queue());
    await slot.findByText("Waiting now");
    showBoard(slot);
    await slot.findByText("Finished");

    fireEvent.change(slot.getByRole("searchbox"), { target: { value: "finished" } });
    expect(columns(slot)).toEqual([
      ["Open", []],
      ["Deferred", []],
      ["Done", ["Finished"]],
    ]);
    expect(slot.getAllByText("None")).toHaveLength(2);
  });

  it("shows the first 30 todos of a column, and more on request", async () => {
    const { slot } = renderPage([
      makeTodo({ id: 1, title: "Waiting now" }),
      ...Array.from({ length: 33 }, (_, index) =>
        makeTodo({
          id: 10 + index,
          title: `Finished ${index}`,
          status: "answered",
          closedAtMs: index,
        }),
      ),
    ]);
    await slot.findByText("Waiting now");
    showBoard(slot);
    await slot.findByText("Finished 32");

    const done = slot.getByRole("region", { name: "Done" });
    expect(cardTitles(done)).toHaveLength(30);
    expect(cardTitles(done).at(-1)).toBe("Finished 3");
    expect(within(done).getByRole("heading", { level: 2 }).textContent).toBe("Done33");
    fireEvent.click(within(done).getByRole("button", { name: "Show 3 more" }));
    expect(cardTitles(done)).toHaveLength(33);
    expect(within(done).queryByRole("button", { name: /^Show/u })).toBeNull();
  });

  it("selects the next open todo, not the one that went to Done", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ id: 1, title: "First", type: "fyi", questions: titleQuestion(["Got it"]) }),
      makeTodo({ id: 2, title: "Second", type: "fyi", questions: titleQuestion(["Got it"]) }),
    ]);
    backend.closeAnswered = true;
    await slot.findByText("Second");
    showBoard(slot);
    await waitFor(() => expect(slot.getAllByRole("region")).toHaveLength(3));
    fireEvent.click(
      within(openCard(slot, 1)).getByRole("button", { name: "Got it" }),
    );

    await waitFor(() =>
      expect(cardTitles(slot.getByRole("region", { name: "Done" }))).toEqual(["First"]),
    );
    await waitFor(() =>
      expect(
        slot.container.querySelector("[aria-current=true]")?.getAttribute("data-todo-id"),
      ).toBe("2"),
    );
    expect(document.activeElement?.getAttribute("data-todo-id")).toBe("2");
  });

  it("groups its columns by project, with the status to pick again", async () => {
    const { slot } = renderPage([...queue(), urgentApprove]);
    await slot.findByText("Waiting now");
    showBoard(slot);
    await slot.findByText("Finished");
    openOptions(slot);
    const grouping = slot.getByRole("combobox", { name: "Group by" });
    // A board without columns is a list.
    expect(within(grouping).queryByRole("option", { name: "None" })).toBeNull();
    fireEvent.change(grouping, { target: { value: "project" } });
    await waitFor(() =>
      expect(columns(slot)).toEqual([
        ["Ops", ["Approve the production deploy"]],
        ["Platform", ["Waiting now"]],
      ]),
    );
    fireEvent.change(slot.getByRole("combobox", { name: "Sort groups" }), {
      target: { value: "most" },
    });
    fireEvent.click(
      within(slot.getByRole("group", { name: "Status" })).getByRole("button", { name: "All" }),
    );
    await waitFor(() =>
      expect(columns(slot).map(([name]) => name)).toEqual(["Platform", "Ops"]),
    );
    // The list keeps its own grouping.
    fireEvent.click(slot.getByRole("button", { name: "List view" }));
    expect(slot.getByRole("combobox", { name: "Group by" })).toHaveProperty("value", "none");
  });

  it("puts the columns in the order they are dragged into, and remembers it", async () => {
    const first = renderPage(queue());
    await first.slot.findByText("Waiting now");
    showBoard(first.slot);
    await first.slot.findByText("Finished");
    const column = (name: string) => first.slot.getByRole("region", { name });
    const data = { setData() {}, setDragImage() {}, effectAllowed: "", dropEffect: "" };

    // A card dragged over, or a file, is not a column.
    fireEvent.drop(column("Open"), { dataTransfer: data });
    fireEvent.dragStart(within(column("Done")).getByRole("heading", { level: 2 }), {
      dataTransfer: data,
    });
    fireEvent.dragOver(column("Open"), { dataTransfer: data, clientX: -1 });
    fireEvent.drop(column("Open"), { dataTransfer: data, clientX: -1 });
    expect(columns(first.slot).map(([name]) => name)).toEqual(["Done", "Open", "Deferred"]);
    openOptions(first.slot);
    const sort = first.slot.getByRole("combobox", { name: "Sort groups" });
    expect(sort).toHaveProperty("value", "manual");
    cleanup();

    const second = renderPage(queue());
    await second.slot.findByText("Finished");
    expect(columns(second.slot).map(([name]) => name)).toEqual(["Done", "Open", "Deferred"]);
    openOptions(second.slot);
    fireEvent.change(second.slot.getByRole("combobox", { name: "Sort groups" }), {
      target: { value: "default" },
    });
    expect(columns(second.slot).map(([name]) => name)).toEqual(["Open", "Deferred", "Done"]);
  });

  it("collapses a column to a strip with its count, and remembers it", async () => {
    const urgent = makeTodo({ id: 9, title: "Hurry", priority: "urgent", seenRevision: 0 });
    const first = renderPage([...queue(), urgent]);
    await first.slot.findByText("Waiting now");
    showBoard(first.slot);
    await first.slot.findByText("Finished");
    fireEvent.click(first.slot.getByRole("button", { name: "Collapse Open" }));
    expect(columns(first.slot)[0]).toEqual(["Open", []]);
    cleanup();

    const second = renderPage([...queue(), urgent]);
    await second.slot.findByText("Finished");
    const open = second.slot.getByRole("region", { name: "Open" });
    // Shut, it still tells that something in it is urgent and new.
    expect(open.textContent).toBe("Open21 urgent1 new");
    fireEvent.click(within(open).getByRole("button", { name: "Expand Open" }));
    expect(cardTitles(open)).toEqual(["Hurry", "Waiting now"]);
  });

  it("shows a linked todo alone, not on the board", async () => {
    window.localStorage.setItem(
      "todo-queue:view:page",
      JSON.stringify({ layout: "board" }),
    );
    const { slot } = renderWith(page as never, { subPath: "3" }, queue());
    await slot.findByText("Finished");
    expect(cardTitles(slot.container)).toEqual(["Finished"]);
    expect(slot.queryByRole("region", { name: "Open" })).toBeNull();
  });
});

describe("following up on a todo", () => {
  it("names the thread in the first row, beside the type and priority", async () => {
    const { slot } = renderPage([urgentApprove]);
    const card = await slot.findByRole("article");

    const header = card.querySelector("header");
    expect(header?.textContent).toContain("Approve");
    expect(header?.textContent).toContain("Urgent");
    expect(header?.textContent).toContain("Ops › Deploy");
    fireEvent.click(within(header as HTMLElement).getByRole("button", { name: /Deploy/u }));
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: "thr_b" },
    ]);
  });

  it("sends a pick and a note without closing the todo", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    const sendOnly = within(card).getByRole("button", { name: "Send only" });
    expect(sendOnly).toHaveProperty("disabled", true);
    fireEvent.click(within(card).getByRole("radio", { name: /pg-boss/u }));
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    fireEvent.change(within(card).getByRole("textbox", { name: "Note" }), {
      target: { value: "Go ahead and tell me when it is live" },
    });
    fireEvent.click(sendOnly);

    await waitFor(() => {
      expect(backend.noted).toEqual([
        {
          id: 1,
          revision: 1,
          answers: [{ option: 1, text: "Go ahead and tell me when it is live" }],
        },
      ]);
    });
    expect(backend.answered).toEqual([]);
    // What was sent is in the history now, so the form starts over.
    await waitFor(() => {
      expect(
        within(card).getByRole("radio", { name: /pg-boss/u }).getAttribute("aria-checked"),
      ).toBe("false");
    });
  });

  it("sends only the note of a single-option todo, not its option", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ type: "fyi", questions: titleQuestion(["Acknowledge"]) }),
    ]);
    const card = await slot.findByRole("article");

    expect(within(card).getByRole("button", { name: "Send only" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    fireEvent.change(within(card).getByRole("textbox", { name: "Note" }), {
      target: { value: "Which report?" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Send only" }));

    await waitFor(() => {
      expect(backend.noted).toEqual([
        { id: 1, revision: 1, answers: [{ option: null, text: "Which report?" }] },
      ]);
    });
  });

  it("shows who said what in the history, and opens a note in its thread", async () => {
    const now = Date.now();
    const { slot } = renderPage([
      makeTodo({
        revision: 2,
        seenRevision: 2,
        history: [
          historyEntry({ atMs: now - 30 * 60_000, text: "Benchmarks are in" }),
          historyEntry({
            atMs: now - 10 * 60_000,
            by: "user",
            kind: "note",
            text: "pg-boss — go ahead",
            revision: null,
            messageSeq: 41,
          }),
          historyEntry({
            atMs: now - 5 * 60_000,
            kind: "reply",
            text: "Migrating now; I will update this todo.",
            revision: null,
          }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");

    // The newest entry is shown under the title.
    expect(within(card).getByTestId("latest-activity").textContent).toBe(
      "Agent replied 5m agoMigrating now; I will update this todo.",
    );
    expect(within(card).queryByText("Waiting for the agent")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "History (3)" }));
    const entries = within(within(card).getByRole("list", { name: "History" })).getAllByRole(
      "listitem",
    );
    // Newest first.
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "Agent replied in chat · 5m agoMigrating now; I will update this todo.",
      "You sent · 10m ago · Open in threadpg-boss — go ahead",
      "Agent updated · 30m agoBenchmarks are in",
    ]);
    expect(entries.map((entry) => entry.getAttribute("data-kind"))).toEqual([
      "reply",
      "note",
      "update",
    ]);
    fireEvent.click(within(card).getByRole("button", { name: "Open in thread" }));
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: "thr_a", options: { messageSeq: 41 } },
    ]);
  });

  it("shows the agent's messages as Markdown and the user's notes as typed", async () => {
    const now = Date.now();
    const reply = [
      "The link is live: [the dashboard](https://example.com/board).",
      "",
      "- **Sign-in name:** `admin@example.com`",
      "",
      '::shell-task{id="35"}',
    ].join("\n");
    const { slot } = renderPage([
      makeTodo({
        history: [
          historyEntry({ atMs: now - 9 * 60_000, text: "Link is **live**" }),
          historyEntry({
            atMs: now - 6 * 60_000,
            by: "user",
            kind: "note",
            text: "Owner-only *link* now",
            revision: null,
          }),
          historyEntry({ atMs: now - 2 * 60_000, kind: "reply", text: reply, revision: null }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");
    const shown = (scope: HTMLElement) =>
      Array.from(scope.querySelectorAll("[data-testid='bb-markdown']")).map(
        (node) => node.textContent,
      );
    // What BB's Markdown is given: the reply without the line that only
    // drives a chat widget.
    const cleaned = reply.replace('\n\n::shell-task{id="35"}', "");

    expect(shown(within(card).getByTestId("latest-activity"))).toEqual([cleaned]);
    fireEvent.click(within(card).getByRole("button", { name: "History (3)" }));
    const history = within(card).getByRole("list", { name: "History" });
    // Two agent entries go through Markdown; the user's note does not.
    expect(shown(history)).toEqual([cleaned, "Link is **live**"]);
    expect(history.textContent).toContain("Owner-only *link* now");
  });

  it("shows a reopened todo as reopened, with the earlier answer in its history", async () => {
    const now = Date.now();
    const { slot } = renderPage([
      makeTodo({
        revision: 2,
        seenRevision: 1,
        changeNote: "Which Redis: the shared one or a new one?",
        history: [
          historyEntry({
            atMs: now - 30 * 60_000,
            by: "user",
            kind: "answer",
            text: "BullMQ — Redis is already there",
            revision: null,
          }),
          historyEntry({
            atMs: now - 5 * 60_000,
            kind: "reopen",
            text: "Which Redis: the shared one or a new one?",
            revision: 2,
          }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");

    expect(within(card).getByText("Reopened")).toBeTruthy();
    expect(within(card).queryByText("Updated")).toBeNull();
    expect(within(card).getByTestId("latest-activity").textContent).toBe(
      "Reopened 5m agoWhich Redis: the shared one or a new one?",
    );
    // It is open again: the form to answer is back.
    expect(within(card).getAllByRole("radio")).toHaveLength(2);

    fireEvent.click(within(card).getByRole("button", { name: "History (2)" }));
    const entries = within(within(card).getByRole("list", { name: "History" }))
      .getAllByRole("listitem")
      .map((item) => [item.getAttribute("data-kind"), item.textContent]);
    expect(entries).toEqual([
      ["reopen", "Agent reopened · 5m agoWhich Redis: the shared one or a new one?"],
      ["answer", "You answered · 30m agoBullMQ — Redis is already there"],
    ]);
  });

  it("calls a reopened todo updated once the agent has changed it again", async () => {
    const { slot } = renderPage([
      makeTodo({
        revision: 3,
        seenRevision: 1,
        history: [
          historyEntry({ kind: "reopen", text: "One more thing", revision: 2 }),
          historyEntry({ atMs: 3_000, text: "Numbers are in", revision: 3 }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");
    expect(within(card).getByText("Updated")).toBeTruthy();
    expect(within(card).queryByText("Reopened")).toBeNull();
  });

  it("cuts a long latest message and opens it in place with More", async () => {
    const long = Array.from({ length: 6 }, (_, at) => `Step ${at + 1} is done.`).join("\n\n");
    const { slot } = renderPage([
      makeTodo({ id: 1, history: [historyEntry({ kind: "reply", text: long, revision: null })] }),
      makeTodo({
        id: 2,
        title: "Short one",
        history: [historyEntry({ kind: "reply", text: "All done.", revision: null })],
      }),
    ]);
    await slot.findByText("Short one");
    const [first, second] = slot
      .getAllByRole("article")
      .map((card) => within(card).getByTestId("latest-activity"));
    if (first === undefined || second === undefined) throw new Error("two cards expected");

    // A short message needs no button.
    expect(within(second).queryByRole("button")).toBeNull();
    const more = within(first).getByRole("button", { name: "More" });
    const body = first.querySelector("div");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(body?.className).toContain("max-h-");

    fireEvent.click(more);
    expect(within(first).getByRole("button", { name: "Less" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(body?.className).not.toContain("max-h-");
    expect(first.textContent).toContain("Step 6 is done.");
  });

  it("says a todo waits for the agent while the user's note is the last word", async () => {
    const { slot } = renderPage([
      makeTodo({
        history: [
          historyEntry({ by: "user", kind: "note", text: "Cost?", revision: null }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");

    expect(within(card).getByText("Waiting for the agent")).toBeTruthy();
    expect(card.textContent).toContain("You sent");
  });

  it("marks an open todo Updated when the agent replied in chat", async () => {
    const { slot, backend } = renderPage([makeTodo({ replyUnseen: true })]);
    const card = await slot.findByRole("article");

    expect(within(card).getByText("Updated")).toBeTruthy();
    await waitFor(() => expect(backend.seen).toEqual([[1]]), { timeout: 3000 });
  });

  it("offers to send a note again when it did not reach the thread", async () => {
    const { slot } = renderPage([
      makeTodo({
        delivery: "failed",
        deliveryError: "thread is busy",
        history: [historyEntry({ by: "user", kind: "note", text: "Cost?", revision: null })],
      }),
    ]);
    const card = await slot.findByRole("article");

    expect(card.textContent).toContain("Your note did not reach the thread: thread is busy");
    expect(within(card).getByRole("button", { name: "Send again" })).toBeTruthy();
  });
});

describe("pasted images", () => {
  /** BB's upload and read calls, as the browser sees them. */
  function fakeAttachments(options: { failUpload?: boolean } = {}) {
    const uploads: { projectId: string; filename: string; mimeType?: string }[] = [];
    const reads: { projectId: string; path: string }[] = [];
    const sdk = {
      projects: {
        attachments: {
          upload: async (args: { projectId: string; filename: string; mimeType?: string }) => {
            if (options.failUpload === true) throw new Error("disk full");
            uploads.push({
              projectId: args.projectId,
              filename: args.filename,
              mimeType: args.mimeType,
            });
            return {
              type: "localImage",
              path: `/att/${args.projectId}/${args.filename}`,
              name: args.filename,
              sizeBytes: 4,
              mimeType: args.mimeType,
              sourceProjectId: args.projectId,
            };
          },
          read: async (args: { projectId: string; path: string }) => {
            reads.push(args);
            return { bytes: new Uint8Array([1, 2, 3, 4]), mimeType: "image/png", sizeBytes: 4 };
          },
        },
      },
    };
    return { sdk, uploads, reads };
  }

  const png = (name = "image.png") => new File([new Uint8Array([1, 2, 3, 4])], name, { type: "image/png" });

  function paste(field: HTMLElement, files: File[], text = "") {
    fireEvent.paste(field, {
      clipboardData: { files, getData: (kind: string) => (kind === "text/plain" ? text : "") },
    });
  }

  it("uploads a pasted image into the thread's project and sends it with the note", async () => {
    const { sdk, uploads } = fakeAttachments();
    const { slot, backend } = renderWith(page as never, { subPath: "" }, [makeTodo()], { sdk });
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    const field = within(card).getByRole("textbox", { name: "Note" });
    expect(field.getAttribute("rows")).toBe("4");

    paste(field, [png()]);
    const strip = await within(card).findByRole("list", { name: "Images" });
    await waitFor(() => expect(within(strip).getAllByRole("listitem")).toHaveLength(1));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ projectId: "proj_1", mimeType: "image/png" });
    // A screenshot named just "image.png" gets a name of its own.
    expect(uploads[0]?.filename).toMatch(/^pasted-.+-1\.png$/u);

    fireEvent.click(within(card).getByRole("button", { name: "Send only" }));
    await waitFor(() => expect(backend.noted).toHaveLength(1));
    expect(backend.noted[0]).toEqual({
      id: 1,
      revision: 1,
      answers: [
        {
          option: null,
          text: null,
          images: [
            {
              path: `/att/proj_1/${uploads[0]?.filename}`,
              name: uploads[0]?.filename,
              mimeType: "image/png",
              sourceProjectId: "proj_1",
            },
          ],
        },
      ],
    });
  });

  it("pastes the text when the clipboard holds text and a picture of it", async () => {
    const { sdk, uploads } = fakeAttachments();
    const { slot } = renderWith(page as never, { subPath: "" }, [makeTodo()], { sdk });
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    paste(within(card).getByRole("textbox", { name: "Note" }), [png()], "A1\tB1");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(uploads).toEqual([]);
    expect(within(card).queryByRole("list", { name: "Images" })).toBeNull();
  });

  it("takes an image out again before sending", async () => {
    const { sdk } = fakeAttachments();
    const { slot, backend } = renderWith(page as never, { subPath: "" }, [makeTodo()], { sdk });
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    const field = within(card).getByRole("textbox", { name: "Note" });
    paste(field, [png("first.png"), png("second.png")]);
    const strip = await within(card).findByRole("list", { name: "Images" });
    await waitFor(() =>
      expect(within(strip).getAllByRole("button", { name: /^Remove/u })).toHaveLength(2),
    );
    fireEvent.click(within(strip).getByRole("button", { name: "Remove first.png" }));
    fireEvent.change(field, { target: { value: "Only the second" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send only" }));
    await waitFor(() => expect(backend.noted).toHaveLength(1));
    const [sent] = (backend.noted[0] as { answers: { images?: { name: string }[] }[] }).answers;
    expect(sent?.images?.map((image) => image.name)).toEqual(["second.png"]);
  });

  it("says when an image did not upload, and sends nothing for it", async () => {
    const { sdk } = fakeAttachments({ failUpload: true });
    const { slot } = renderWith(page as never, { subPath: "" }, [makeTodo()], { sdk });
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    paste(within(card).getByRole("textbox", { name: "Note" }), [png()]);
    expect((await within(card).findByRole("status")).textContent).toBe(
      "The image did not upload: disk full",
    );
    expect(within(card).getByRole("button", { name: "Send only" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("shows the images of a sent note in the history, read back from BB", async () => {
    const { sdk, reads } = fakeAttachments();
    const image = {
      path: "/att/proj_1/shot.png",
      name: "shot.png",
      mimeType: "image/png",
      sourceProjectId: "proj_1",
    };
    const { slot } = renderWith(
      page as never,
      { subPath: "" },
      [makeTodo({ history: [historyEntry({ by: "user", kind: "note", text: "See this", images: [image] })] })],
      { sdk },
    );
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: /History/u }));
    const strips = await within(card).findAllByRole("list", { name: "Images" });
    expect(strips.length).toBeGreaterThan(0);
    expect(within(strips[0] as HTMLElement).getByRole("button", { name: "Open shot.png" })).toBeTruthy();
    await waitFor(() => expect(reads).toContainEqual({ projectId: "proj_1", path: image.path }));
  });
});

describe("deferring a todo", () => {
  it("defers for a ready-made time and moves the todo to the Deferred list", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("button", { name: "Defer" }));
    const menu = within(card).getByRole("group", { name: "Defer until" });
    expect(
      within(menu)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["1 hour", "3 hours", "Tomorrow", "Next week", "Custom", "Cancel"]);
    const before = Date.now();
    fireEvent.click(within(menu).getByRole("button", { name: /^3 hours/u }));

    await waitFor(() => expect(backend.deferred).toHaveLength(1));
    const { untilMs } = backend.deferred[0]!;
    expect(untilMs).toBeGreaterThanOrEqual(before + 3 * 3_600_000);
    expect(untilMs).toBeLessThan(before + 3 * 3_600_000 + 5_000);
    // It is no longer waiting on the user now.
    await slot.findByText("Nothing is waiting on you.");
    // The server tells every client when the queue changes.
    await slot.behavior.emitRealtime("todos-changed", {});

    openOptions(slot);
    const status = within(slot.getByRole("group", { name: "Status" }));
    await waitFor(() => {
      expect(countOn(status.getByRole("button", { name: "Deferred" }))).toBe("1");
    });
    fireEvent.click(status.getByRole("button", { name: "Deferred" }));
    const deferred = await slot.findByRole("article");
    expect(deferred.textContent).toContain("Deferred until");

    fireEvent.click(within(deferred).getByRole("button", { name: "Bring back now" }));
    await waitFor(() => {
      expect(backend.deferred.at(-1)).toEqual({ id: 1, untilMs: null });
    });
    await slot.findByText("Nothing is deferred.");
  });

  it("defers until a date and time the user picks", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("button", { name: "Defer" }));
    fireEvent.click(within(card).getByRole("button", { name: "Custom" }));
    const menu = within(within(card).getByRole("group", { name: "Defer until" }));
    const input = menu.getByLabelText("Defer until date and time");
    fireEvent.change(input, { target: { value: "2020-01-01T09:00" } });
    // A time that has passed cannot be picked.
    expect(menu.getByRole("button", { name: "Defer" })).toHaveProperty("disabled", true);
    fireEvent.change(input, { target: { value: "2099-03-04T15:30" } });
    fireEvent.click(menu.getByRole("button", { name: "Defer" }));

    await waitFor(() => {
      expect(backend.deferred).toEqual([
        { id: 1, untilMs: new Date("2099-03-04T15:30").getTime() },
      ]);
    });
  });

  it("shows a deferred todo again once its time has passed", async () => {
    const { slot } = renderPage([makeTodo({ deferredUntilMs: Date.now() - 60_000 })]);

    const card = await slot.findByRole("article");
    expect(within(card).queryByText("Deferred")).toBeNull();
  });
});

describe("counts and grouping", () => {
  const mixed = [
    makeTodo({ id: 1, type: "decide", priority: "normal" }),
    makeTodo({ id: 3, type: "ask", priority: "high", questions: titleQuestion([]) }),
    urgentApprove,
    makeTodo({ id: 4, status: "answered", answers: [{ option: 1, optionLabel: "pg-boss", text: null }] }),
  ];

  it("shows how many todos each list and each filter holds", async () => {
    const { slot } = renderPage(mixed);
    await slot.findByText("Approve the production deploy");

    openOptions(slot);
    const status = within(slot.getByRole("group", { name: "Status" }));
    expect(
      ["Open", "Deferred", "Done", "All"].map((name) =>
        countOn(status.getByRole("button", { name })),
      ),
    ).toEqual(["3", "0", "1", "4"]);
    const types = within(slot.getByRole("group", { name: "Type" }));
    expect(
      ["Ask", "Decide", "Review", "Approve", "Do", "FYI"].map((name) =>
        countOn(types.getByRole("button", { name })),
      ),
    ).toEqual(["1", "1", "0", "1", "0", "0"]);
    const priorities = within(slot.getByRole("group", { name: "Priority" }));
    expect(
      ["Urgent", "High", "Normal"].map((name) =>
        countOn(priorities.getByRole("button", { name })),
      ),
    ).toEqual(["1", "1", "1"]);
  });

  it("counts a filter by what the other filters leave", async () => {
    const { slot } = renderPage(mixed);
    await slot.findByText("Approve the production deploy");

    openOptions(slot);
    fireEvent.click(
      within(slot.getByRole("group", { name: "Priority" })).getByRole("button", {
        name: "Urgent",
      }),
    );

    const types = within(slot.getByRole("group", { name: "Type" }));
    await waitFor(() => {
      expect(countOn(types.getByRole("button", { name: "Approve" }))).toBe("1");
      expect(countOn(types.getByRole("button", { name: "Ask" }))).toBe("0");
    });
    // A filter's own values keep showing what picking them would give.
    const priorities = within(slot.getByRole("group", { name: "Priority" }));
    expect(countOn(priorities.getByRole("button", { name: "High" }))).toBe("1");
    const projects = within(slot.getByRole("group", { name: "Projects" }));
    expect(countOn(projects.getByText("Ops").parentElement!)).toBe("1");
  });

  it("groups by project, keeping each card's thread", async () => {
    const { slot } = renderPage(mixed);
    await slot.findByText("Approve the production deploy");

    openOptions(slot);
    fireEvent.change(slot.getByRole("combobox", { name: "Group by" }), {
      target: { value: "project" },
    });

    const sections = await slot.findAllByRole("region");
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual([
      "Ops",
      "Platform",
    ]);
    expect(within(sections[1]!).getAllByRole("article")).toHaveLength(2);
    expect(sections[0]!.querySelector("article header")?.textContent).toContain("Deploy");
    // The heading says the project.
    expect(sections[0]!.querySelector("article header")?.textContent).not.toContain("Ops ›");
  });
});

describe("references in a todo", () => {
  const settings = {
    referenceLinks: "M=https://linear.app/acme/issue/{key}\nOPS=/plugins/tasks/tasks/task/{key}",
  };

  it("links issue keys, threads and files in the card's lines", async () => {
    const { slot } = renderPage(
      [
        makeTodo({
          title: "Settle the report for OPS-5",
          recommendation: "Pay it: M-12 has the numbers.",
          points: ["Evidence is in /Users/me/work/report.md:12"],
        }),
      ],
      settings,
    );
    const card = await slot.findByRole("article");

    expect(
      within(card)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual(
      expect.arrayContaining([
        ["OPS-5", "/plugins/tasks/tasks/task/OPS-5"],
        ["M-12", "https://linear.app/acme/issue/M-12"],
      ]),
    );
    expect(within(card).getByText("/Users/me/work/report.md:12").closest("a")).not.toBeNull();
  });

  it("leaves keys as text when no rule covers them", async () => {
    const { slot } = renderPage([makeTodo({ recommendation: "Pay it: M-12 has the numbers." })]);
    const card = await slot.findByRole("article");

    expect(within(card).queryByRole("link", { name: "M-12" })).toBeNull();
  });

  it("opens a file cited in the details in BB's preview", async () => {
    const { slot } = renderPage(
      [makeTodo({ details: "The evidence is in `/Users/me/work/report.md:12`, see M-12." })],
      settings,
    );
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));

    // BB's Markdown gets the body with its references written as links.
    const body = within(card).getByTestId("bb-markdown");
    const href = fileHref("/Users/me/work/report.md", 12);
    expect(body.textContent).toBe(
      `The evidence is in [\`/Users/me/work/report.md:12\`](${href}), see [M-12](https://linear.app/acme/issue/M-12).`,
    );

    // The test host shows Markdown as text, so stand in for the link BB
    // renders from it; a click on it must open the file, not follow the link.
    const link = document.createElement("a");
    link.setAttribute("href", href);
    link.textContent = "/Users/me/work/report.md:12";
    body.append(link);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "experimental_openFilePreview",
        options: {
          target: { kind: "host", hostId: "host_1", path: "/Users/me/work/report.md" },
          location: { kind: "line", line: 12, column: null },
        },
      },
    ]);

    // Any other link in the body is left to BB.
    const other = document.createElement("a");
    other.setAttribute("href", "https://linear.app/acme/issue/M-12");
    body.append(other);
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    other.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(slot.inspection.navigateCalls).toHaveLength(1);
  });
});

describe("an answer not sent yet", () => {
  const DRAFT_KEY = "todo-queue:draft:1";
  const picks = (card: HTMLElement) =>
    within(card)
      .getAllByRole("radio")
      .map((option) => option.getAttribute("aria-checked") === "true");

  it("is still there when the list is opened again", async () => {
    const first = renderPage([makeTodo()]);
    const card = await first.slot.findByRole("article");
    fireEvent.click(within(card).getAllByRole("radio")[1] as HTMLElement);
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    fireEvent.change(within(card).getByRole("textbox", { name: "Note" }), {
      target: { value: "Redis is already there" },
    });

    // The page or the plugin reloads: every card is built anew.
    first.slot.unmount();
    const second = renderPage([makeTodo()]);
    const again = await second.slot.findByRole("article");

    expect(picks(again)).toEqual([false, true]);
    const note = within(again).getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement;
    expect(note.value).toBe("Redis is already there");

    // Sent, it is not kept any longer.
    fireEvent.click(within(again).getByRole("button", { name: "Send and dismiss" }));
    await waitFor(() => expect(second.backend.answered).toHaveLength(1));
    expect(second.backend.answered[0]).toMatchObject({
      answers: [{ option: 2, text: "Redis is already there" }],
    });
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull());
  });

  it("is forgotten when it is emptied or sent without closing", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    const option = within(card).getAllByRole("radio")[0] as HTMLElement;

    fireEvent.click(option);
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull());
    fireEvent.click(option);
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull());

    fireEvent.click(option);
    fireEvent.click(within(card).getByRole("button", { name: "Send only" }));
    await waitFor(() => expect(backend.noted).toHaveLength(1));
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull());
  });

  it("keeps the text and drops the pick when the options have changed", async () => {
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        key: JSON.stringify([[null, ["pg-boss", "SQS"]]]),
        answers: [{ ask: null, option: 2, text: "Whichever is cheaper", noteOpen: true }],
        atMs: Date.now(),
      }),
    );
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    // Position 2 is another option now: the pick must not move to it.
    expect(picks(card)).toEqual([false, false]);
    const note = within(card).getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement;
    expect(note.value).toBe("Whichever is cheaper");
  });

  it("is dropped when it is too old or cannot be read", async () => {
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        key: JSON.stringify([[null, ["pg-boss", "BullMQ"]]]),
        answers: [{ ask: null, option: 1, text: "", noteOpen: false }],
        atMs: Date.now() - 31 * 24 * 60 * 60 * 1000,
      }),
    );
    window.localStorage.setItem("todo-queue:draft:7", "not json");
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    expect(picks(card)).toEqual([false, false]);
    await waitFor(() => {
      expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
      expect(window.localStorage.getItem("todo-queue:draft:7")).toBeNull();
    });
  });
});

describe("hotkeys", () => {
  interface Modifiers {
    shiftKey?: boolean;
    altKey?: boolean;
    code?: string;
  }
  const press = (target: Element, key: string, modifiers: Modifiers = {}) =>
    fireEvent.keyDown(target, { key, ...modifiers });
  const focus = (element: HTMLElement) => act(() => element.focus());
  const focused = () => document.activeElement as HTMLElement;
  const selectedTitle = (container: HTMLElement) =>
    container.querySelector("article[aria-current='true'] h3")?.textContent ?? null;
  const picks = (card: HTMLElement) =>
    within(card)
      .getAllByRole("radio")
      .map((option) => option.getAttribute("aria-checked") === "true");
  const notice = (id: number, title: string) =>
    makeTodo({
      id,
      title,
      type: "fyi",
      questions: titleQuestion(["Acknowledge"]),
      createdAtMs: id * 1_000,
    });

  it("keeps the selected todo selected when it is folded", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    press(document.body, "ArrowDown");
    press(focused(), "ArrowDown");
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");

    fireEvent.click(slot.getByRole("button", { name: "Collapse todo 1" }));
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");
  });

  it("moves through the todos with Up and Down, and shows the keys", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    expect(selectedTitle(slot.container)).toBeNull();
    expect(slot.queryByLabelText("Keyboard shortcuts")).toBeNull();

    // Nothing holds focus yet: on the page the keys work all the same.
    press(document.body, "ArrowDown");
    expect(selectedTitle(slot.container)).toBe("Approve the production deploy");
    expect(focused().getAttribute("data-todo-id")).toBe("2");
    press(focused(), "ArrowDown");
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");
    expect(focused().getAttribute("data-todo-id")).toBe("1");
    // The last todo is the end of the list.
    press(focused(), "ArrowDown");
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");
    press(focused(), "ArrowUp");
    expect(selectedTitle(slot.container)).toBe("Approve the production deploy");
    const legend = slot.getByLabelText("Keyboard shortcuts");
    expect(legend.textContent).toContain("Alt+Enter send only");
    // The legend comes in under the todos. Above them it would move the cards
    // in the middle of the click that selected one, and lose that click.
    for (const card of Array.from(slot.container.querySelectorAll("article[data-todo-id]"))) {
      expect(card.compareDocumentPosition(legend)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
  });

  it("switches the option with Shift and the arrows, from the recommended one", async () => {
    const { slot } = renderPage([
      makeTodo({ questions: titleQuestion(["Postgres", "Redis", "SQS"], 2) }),
    ]);
    const card = await slot.findByRole("article");
    focus(card);

    press(card, "ArrowDown", { shiftKey: true });
    expect(picks(card)).toEqual([false, true, false]);
    press(card, "ArrowDown", { shiftKey: true });
    expect(picks(card)).toEqual([false, false, true]);
    press(card, "ArrowDown", { shiftKey: true });
    expect(picks(card)).toEqual([true, false, false]);
    press(card, "ArrowUp", { shiftKey: true });
    expect(picks(card)).toEqual([false, false, true]);
  });

  it("sends and dismisses with Enter, and says what is missing", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    focus(card);

    press(card, "Enter");
    expect(within(card).getByRole("status").textContent).toBe(
      "Pick an option or type an answer first.",
    );
    expect(backend.answered).toEqual([]);
    press(card, "ArrowDown", { shiftKey: true });
    expect(within(card).queryByRole("status")).toBeNull();
    press(card, "Enter");

    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: 1, text: null }] },
      ]);
    });
    expect(backend.noted).toEqual([]);
  });

  it("sends without closing with Alt+Enter", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    focus(card);

    press(card, "Enter", { altKey: true });
    expect(within(card).getByRole("status").textContent).toBe(
      "Pick an option or type a note to send.",
    );
    press(card, "ArrowUp", { shiftKey: true });
    press(card, "Enter", { altKey: true });

    await waitFor(() => {
      expect(backend.noted).toEqual([
        { id: 1, revision: 1, answers: [{ option: 1, text: null }] },
      ]);
    });
    expect(backend.answered).toEqual([]);
  });

  it("opens the history with Shift+Right and closes it with Shift+Left", async () => {
    const { slot } = renderPage([
      makeTodo({ history: [historyEntry({ kind: "update", text: "Benchmarks are in" })] }),
    ]);
    const card = await slot.findByRole("article");
    focus(card);
    const fold = within(card).getByRole("button", { name: "History (1)" });

    press(card, "ArrowRight", { shiftKey: true });
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(within(card).getByRole("list", { name: "History" })).not.toBeNull();
    press(card, "ArrowLeft", { shiftKey: true });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the details with Right and closes them with Left", async () => {
    const { slot } = renderPage([makeTodo({ details: "Benchmark table goes here" })]);
    const card = await slot.findByRole("article");
    focus(card);

    press(card, "ArrowRight");
    expect(card.textContent).toContain("Benchmark table goes here");
    expect(
      within(card).getByRole("button", { name: "Details" }).getAttribute("aria-expanded"),
    ).toBe("true");
    press(card, "ArrowLeft");
    expect(card.textContent).not.toContain("Benchmark table goes here");
  });

  it("folds a card with Left once its details are shut, and opens it with Right", async () => {
    const { slot } = renderPage([makeTodo({ details: "Benchmark table goes here" })]);
    const card = await slot.findByRole("article");
    focus(card);
    const sends = () => within(card).queryAllByRole("button", { name: "Send and dismiss" });

    press(card, "ArrowRight");
    press(card, "ArrowLeft");
    // The first Left shut the details; the card is still open.
    expect(sends()).toHaveLength(1);
    press(card, "ArrowLeft");
    expect(sends()).toHaveLength(0);
    // A folded card takes no answer keys.
    press(card, "Enter");
    press(card, "ArrowRight");
    expect(sends()).toHaveLength(1);
    expect(card.textContent).not.toContain("Benchmark table goes here");
  });

  it("adds a note with Alt+A and sends from the note field", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    focus(card);

    // On a Mac the Option key turns the letter into another character.
    press(card, "å", { altKey: true, code: "KeyA" });
    const note = within(card).getByRole<HTMLTextAreaElement>("textbox", { name: "Note" });
    await waitFor(() => expect(focused()).toBe(note));
    fireEvent.change(note, { target: { value: "Use SQS" } });

    // Shift+Enter breaks the line and sends nothing.
    note.setSelectionRange(3, 3);
    press(note, "Enter", { shiftKey: true });
    expect(note.value).toBe("Use\n SQS");
    expect(note.selectionStart).toBe(4);
    expect(backend.answered).toEqual([]);

    // Escape goes back to the card, where the other keys work.
    press(note, "Escape");
    expect(focused()).toBe(card);

    focus(note);
    press(note, "Enter");
    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: null, text: "Use\n SQS" }] },
      ]);
    });
  });

  it("moves between questions with Alt+Up and Down", async () => {
    const { slot, backend } = renderPage([
      makeTodo({
        title: "Pricing page launch",
        questions: [
          {
            ask: "Which plan goes live first?",
            options: [
              { label: "Pro", detail: null },
              { label: "Basic", detail: null },
            ],
            recommended: 1,
          },
          { ask: "Who announces it?", options: [], recommended: null },
        ],
      }),
    ]);
    const card = await slot.findByRole("article");
    const first = within(card).getByRole("group", { name: /^Question 1/u });
    const second = within(card).getByRole("group", { name: /^Question 2/u });
    focus(card);
    expect(first.getAttribute("aria-current")).toBe("true");

    press(card, "ArrowDown", { altKey: true });
    expect(second.getAttribute("aria-current")).toBe("true");
    expect(first.getAttribute("aria-current")).toBeNull();
    // The note key goes to the selected question.
    press(card, "a", { altKey: true, code: "KeyA" });
    const answer = within(second).getByRole("textbox", {
      name: "Your answer for question 2",
    });
    await waitFor(() => expect(focused()).toBe(answer));
    fireEvent.change(answer, { target: { value: "Marketing" } });

    // Enter cannot send yet: it points at the question still to answer.
    press(answer, "Enter");
    expect(within(card).getByRole("status").textContent).toBe("Answer question 1 first.");
    expect(first.getAttribute("aria-current")).toBe("true");
    expect(backend.answered).toEqual([]);

    press(answer, "Escape");
    press(card, "ArrowDown", { shiftKey: true });
    press(card, "Enter");
    await waitFor(() => {
      expect(backend.answered).toEqual([
        {
          id: 1,
          revision: 1,
          answers: [
            { option: 1, text: null },
            { option: null, text: "Marketing" },
          ],
        },
      ]);
    });
  });

  it("walks on into the next question at the end of an option list", async () => {
    const { slot } = renderPage([
      makeTodo({
        title: "Launch plan",
        questions: [
          {
            ask: "Which plan goes live first?",
            options: ["Basic", "Pro", "Team"].map((label) => ({ label, detail: null })),
            recommended: 2,
          },
          {
            ask: "Which day?",
            options: ["Monday", "Friday"].map((label) => ({ label, detail: null })),
            recommended: 1,
          },
          { ask: "Who announces it?", options: [], recommended: null },
        ],
      }),
    ]);
    const card = await slot.findByRole("article");
    const group = (position: number) =>
      within(card).getByRole("group", { name: new RegExp(`^Question ${position}`, "u") });
    const active = () =>
      [1, 2, 3].find((position) => group(position).getAttribute("aria-current") === "true");
    const picked = (position: number) =>
      within(group(position))
        .queryAllByRole("radio")
        .map((option) => (option.getAttribute("aria-checked") === "true" ? "x" : "-"))
        .join("");
    const down = () => press(card, "ArrowDown", { shiftKey: true });
    const up = () => press(card, "ArrowUp", { shiftKey: true });
    focus(card);

    down();
    down();
    expect([active(), picked(1), picked(2)]).toEqual([1, "--x", "--"]);
    // Past the last option: on to the next question, picking nothing in it.
    down();
    expect([active(), picked(1), picked(2)]).toEqual([2, "--x", "--"]);
    down();
    down();
    expect([active(), picked(2)]).toEqual([2, "-x"]);
    // A question with no options is passed through the same way.
    down();
    expect(active()).toBe(3);
    down();
    expect(active()).toBe(3);

    up();
    expect([active(), picked(2)]).toEqual([2, "-x"]);
    up();
    up();
    // Back in the first question, its pick is as it was left.
    expect([active(), picked(1), picked(2)]).toEqual([1, "--x", "x-"]);
    up();
    expect([active(), picked(1)]).toEqual([1, "-x-"]);
  });

  it("marks the selected todo with its border alone", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    const urgent = await slot.findByRole("article", {
      name: "Todo 2: Approve the production deploy",
    });
    expect(urgent.className).toContain("border-destructive/50");

    focus(urgent);

    expect(urgent.className).toContain("border-primary");
    expect(urgent.className).not.toContain("border-destructive/50");
    expect(urgent.className).not.toMatch(/\bring-/u);
  });

  it("leaves keys to the search box and to buttons", async () => {
    const { slot, backend } = renderPage([notice(1, "Deploy finished")]);
    const card = await slot.findByRole("article");

    const search = slot.getByRole("searchbox");
    press(search, "ArrowDown");
    press(search, "Enter");
    expect(selectedTitle(slot.container)).toBeNull();

    // Enter on a button presses that button; it does not send the todo.
    const defer = within(card).getByRole("button", { name: "Defer" });
    focus(defer);
    press(defer, "Enter");
    expect(backend.answered).toEqual([]);

    // On the card itself Enter closes a single-option todo with its option.
    focus(card);
    press(card, "Enter");
    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: 1, text: null }] },
      ]);
    });
  });

  it("puts focus on the card after a click on an option, so Enter sends it", async () => {
    const { slot, backend } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");

    fireEvent.click(within(card).getByRole("radio", { name: /BullMQ/u }), { detail: 1 });
    expect(focused()).toBe(card);
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");
    press(card, "Enter");
    await waitFor(() => {
      expect(backend.answered).toEqual([
        { id: 1, revision: 1, answers: [{ option: 2, text: null }] },
      ]);
    });
  });

  it("selects the next todo after one is sent, and holds Enter for a moment", async () => {
    const { slot, backend } = renderPage([
      notice(1, "First notice"),
      notice(2, "Second notice"),
    ]);
    backend.closeAnswered = true;
    await slot.findByText("Second notice");

    press(document.body, "ArrowDown");
    expect(selectedTitle(slot.container)).toBe("First notice");
    press(focused(), "Enter");
    await waitFor(() => {
      expect(selectedTitle(slot.container)).toBe("Second notice");
    });
    expect(focused().getAttribute("data-todo-id")).toBe("2");

    // A double press must not close the todo that moved up unread.
    press(focused(), "Enter");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(backend.answered).toHaveLength(1);
    expect(selectedTitle(slot.container)).toBe("Second notice");
    await new Promise((resolve) => setTimeout(resolve, 600));
    press(focused(), "Enter");
    await waitFor(() => expect(backend.answered).toHaveLength(2));
  });

  it("hands a key pressed with no focus to the selected todo", async () => {
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    focus(card);
    act(() => card.blur());
    expect(focused()).toBe(document.body);

    press(document.body, "ArrowDown", { shiftKey: true });
    expect(picks(card)).toEqual([true, false]);
    expect(focused()).toBe(card);
  });

  it("takes keys only inside the list in a thread's tab", async () => {
    const { slot } = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo()],
    );
    const card = await slot.findByRole("article");

    // The tab sits beside the chat: a key pressed elsewhere is not ours.
    press(document.body, "ArrowDown");
    expect(selectedTitle(slot.container)).toBeNull();

    focus(card);
    expect(selectedTitle(slot.container)).toBe("Pick the queue backend");
    press(card, "ArrowDown", { shiftKey: true });
    expect(picks(card)).toEqual([true, false]);
  });
});

describe("creating a todo from a chat message", () => {
  const action = app.messageActions.find((entry) => entry.id === "create-todo")!;
  const overlay = app.appOverlays[0]!;
  const message = {
    id: "msg_1",
    threadId: "thr_a",
    role: "assistant",
    text: "  The invoice is ready and the total is $6,420.\nThe PDF is in Drive.  ",
    sourceSeqEnd: 412,
    experimental_messageSeq: 410,
    experimental_settled: true,
    experimental_attachments: [],
    experimental_imageUrls: [],
  };
  interface SavedRequest {
    id: string;
    note: string;
  }

  function fakeComposer(text = "") {
    const inserted: unknown[] = [];
    const focus = vi.fn();
    const composer = {
      draft: { text, mentions: [], attachments: [] },
      insert: (parts: unknown, options: unknown) => inserted.push({ parts, options }),
      focus,
    };
    return { composer, inserted, focus };
  }
  const ALL_ON = readUiPrefs(undefined);
  const itemFor = (overrides: object, composer: unknown, data = ALL_ON) =>
    action.experimental_item?.({
      message: { ...message, ...overrides },
      composer,
      requestEdit: null,
      data,
    } as never) ?? null;
  const selectionFor = (
    selection: { text: string; markdown: string },
    composer: unknown,
    data = ALL_ON,
  ) =>
    action.experimental_selectionItem?.({
      message,
      composer,
      requestEdit: null,
      data,
      selection,
    } as never) ?? null;

  function renderOverlay(save?: (input: SavedRequest) => unknown) {
    const saved: SavedRequest[] = [];
    const slot = renderSlot(overlay as never, {} as never, {
      pluginId: "todo-queue",
      rpc: {
        requestSave: (input: SavedRequest) => {
          saved.push(input);
          return save === undefined ? { id: input.id } : save(input);
        },
      } as never,
    });
    return { slot, saved };
  }
  async function openCard(composer: unknown) {
    const item = itemFor({}, composer);
    await act(async () => {
      await item?.run({ invokedFrom: "menu", confirm() {} });
    });
  }

  it("sits in the message menu, beside Add to chat", () => {
    expect(action.title).toBe("Create a todo");
    expect(action.experimental_placement).toBe("menu");
    expect(action.experimental_group).toBe("3_compose");
    const { composer } = fakeComposer();
    expect(itemFor({}, composer)?.label).toBe("Create a todo");
    // Nowhere to put the chip, nothing to quote, or a message still changing.
    expect(itemFor({}, null)).toBeNull();
    expect(itemFor({ text: "  " }, composer)).toBeNull();
    expect(itemFor({ experimental_settled: false }, composer)).toBeNull();
    // Turned off in the settings.
    expect(itemFor({}, composer, { ...ALL_ON, todoFromMessage: false })).toBeNull();
  });

  it("files a todo about selected text alone, from the selection menu", async () => {
    const { slot, saved } = renderOverlay();
    const { composer, inserted } = fakeComposer();
    const selection = { text: "The PDF is in Drive.", markdown: "The **PDF** is in Drive." };
    const item = selectionFor(selection, composer);
    expect(item?.label).toBe("Create a todo");
    expect(selectionFor(selection, composer, { ...ALL_ON, todoFromSelection: false })).toBeNull();
    expect(selectionFor({ text: " ", markdown: " " }, composer)).toBeNull();
    // The message menu can be off while the selection menu stays.
    expect(
      selectionFor(selection, composer, { ...ALL_ON, todoFromMessage: false }),
    ).not.toBeNull();

    await act(async () => {
      await item?.run({ invokedFrom: "selection", confirm() {} });
    });
    const card = slot.getByRole("dialog", { name: "Create a todo" });
    expect(card.textContent).toContain("Create a todo for the selected text");
    expect(card.textContent).toContain("The **PDF** is in Drive.");
    expect(card.textContent).not.toContain("$6,420");
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      messageSeq: 410,
      part: "selection",
      quote: "The **PDF** is in Drive.",
    });
    await waitFor(() => expect(inserted).toHaveLength(1));
  });

  it("opens a note card and puts a chip with the request in the composer", async () => {
    const { slot, saved } = renderOverlay();
    expect(slot.queryByRole("dialog")).toBeNull();
    const { composer, inserted, focus } = fakeComposer("Please check");

    await openCard(composer);
    const card = slot.getByRole("dialog", { name: "Create a todo" });
    expect(card.textContent).toContain("The invoice is ready and the total is $6,420.");
    fireEvent.change(within(card).getByRole("textbox", { name: "Note for the todo" }), {
      target: { value: "  Send it on Friday  " },
    });
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
    expect(saved).toEqual([
      {
        id: expect.any(String),
        threadId: "thr_a",
        messageSeq: 410,
        role: "assistant",
        part: "message",
        quote: "The invoice is ready and the total is $6,420.\nThe PDF is in Drive.",
        note: "Send it on Friday",
      },
    ]);
    // The chip follows the text already in the draft, set off by spaces.
    expect(inserted).toEqual([
      {
        parts: [
          " ",
          { provider: "todo-request", id: saved[0]?.id, label: "Todo: Send it on Friday" },
          " ",
        ],
        options: { at: "end" },
      },
    ]);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("adds the request on Enter without a note, named after the message", async () => {
    const { slot, saved } = renderOverlay();
    const { composer, inserted } = fakeComposer();

    await openCard(composer);
    const note = slot.getByRole("textbox", { name: "Note for the todo" });
    // Shift+Enter is a line break, as in any message field.
    fireEvent.keyDown(note, { key: "Enter", shiftKey: true });
    expect(saved).toEqual([]);
    fireEvent.keyDown(note, { key: "Enter" });

    await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
    expect(saved[0]?.note).toBe("");
    expect(inserted).toEqual([
      {
        parts: [
          {
            provider: "todo-request",
            id: saved[0]?.id,
            label: "Todo: The invoice is ready and the…",
          },
          " ",
        ],
        options: { at: "end" },
      },
    ]);
  });

  it("closes on Escape, on Cancel and on a click elsewhere, leaving the draft alone", async () => {
    const { slot, saved } = renderOverlay();
    const { composer, inserted } = fakeComposer();

    await openCard(composer);
    fireEvent.keyDown(slot.getByRole("textbox", { name: "Note for the todo" }), {
      key: "Escape",
    });
    expect(slot.queryByRole("dialog")).toBeNull();

    await openCard(composer);
    fireEvent.click(slot.getByRole("button", { name: "Cancel" }));
    expect(slot.queryByRole("dialog")).toBeNull();

    await openCard(composer);
    fireEvent.pointerDown(document.body);
    expect(slot.queryByRole("dialog")).toBeNull();

    // A click elsewhere must not throw away a note already typed.
    await openCard(composer);
    fireEvent.change(slot.getByRole("textbox", { name: "Note for the todo" }), {
      target: { value: "Half a thought" },
    });
    fireEvent.pointerDown(document.body);
    expect(slot.getByRole("dialog")).toBeTruthy();

    expect(saved).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it("keeps the card and the note when the request cannot be saved", async () => {
    const { slot } = renderOverlay(() => {
      throw new Error("storage is full");
    });
    const { composer, inserted } = fakeComposer();

    await openCard(composer);
    const note = slot.getByRole("textbox", {
      name: "Note for the todo",
    }) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "Send it on Friday" } });
    fireEvent.click(slot.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(note.disabled).toBe(false));
    expect(slot.getByRole("dialog")).toBeTruthy();
    expect(note.value).toBe("Send it on Friday");
    expect(inserted).toEqual([]);
  });
});

describe("a thread's Todos tab", () => {
  it("lists only that thread's todos, without naming the thread", async () => {
    const { slot, backend } = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo(), urgentApprove],
    );

    const card = await slot.findByRole("article");
    expect(cardTitles(slot.container)).toEqual(["Pick the queue backend"]);
    expect(backend.listInputs).toEqual([{ threadId: "thr_a", status: "open" }]);
    expect(card.textContent).not.toContain("Queue work");
    // Narrow panel: project, thread and group controls are left out.
    expect(slot.queryByRole("combobox", { name: "Thread" })).toBeNull();
    expect(slot.queryByRole("combobox", { name: "Group" })).toBeNull();
  });

  it("reads nothing while the tab is not showing", async () => {
    const { backend } = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo()],
      { tabVisible: false },
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(backend.listInputs).toEqual([]);
  });
});

describe("keys of your own", () => {
  const section = () => app.settingsSections.find((entry) => entry.id === "keys")!;

  it("moves and sends with the keys the user picked, and lists them", async () => {
    const { slot, backend } = renderWith(page as never, { subPath: "" }, [makeTodo(), urgentApprove], {
      keymap: { todoNext: "J", todoPrev: "K", send: "Alt+S" },
    });
    await slot.findByText("Approve the production deploy");
    await waitFor(() => expect(backend.listInputs.length).toBeGreaterThan(0));
    // The keys arrive after the first render.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    fireEvent.keyDown(document.body, { key: "ArrowDown", code: "ArrowDown" });
    expect(slot.container.querySelector("article[aria-current='true']")).toBeNull();
    fireEvent.keyDown(document.body, { key: "j", code: "KeyJ" });
    const card = document.activeElement as HTMLElement;
    expect(card.getAttribute("data-todo-id")).toBe("2");
    fireEvent.keyDown(card, { key: "j", code: "KeyJ" });
    expect((document.activeElement as HTMLElement).getAttribute("data-todo-id")).toBe("1");
    expect(slot.getByLabelText("Keyboard shortcuts").textContent).toContain("K J todo");
    expect(slot.getByLabelText("Keyboard shortcuts").textContent).toContain("Alt+S send and dismiss");

    // Enter is no longer the send key; Alt+S is.
    const first = document.activeElement as HTMLElement;
    fireEvent.keyDown(first, { key: "ArrowDown", code: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(first, { key: "Enter", code: "Enter" });
    expect(backend.answered).toEqual([]);
    fireEvent.keyDown(first, { key: "ß", code: "KeyS", altKey: true });
    await waitFor(() => expect(backend.answered).toHaveLength(1));
  });

  it("records a new key in the settings and saves it", async () => {
    const { slot, backend } = renderWith(section() as never, {}, []);
    const next = await slot.findByRole("button", { name: "Next todo: ↓" });

    fireEvent.click(next);
    expect(next.textContent).toBe("Press a key…");
    fireEvent.keyDown(next, { key: "Shift", code: "ShiftLeft", shiftKey: true });
    expect(next.textContent).toBe("Press a key…");
    fireEvent.keyDown(next, { key: "j", code: "KeyJ" });

    await waitFor(() => expect(backend.savedKeymaps).toHaveLength(1));
    expect(backend.savedKeymaps[0]).toMatchObject({ todoNext: "J", todoPrev: "ArrowUp" });
    await slot.findByRole("button", { name: "Next todo: J" });
  });

  it("refuses a key another action has, and a plain key for sending", async () => {
    const { slot, backend } = renderWith(section() as never, {}, []);
    const next = await slot.findByRole("button", { name: "Next todo: ↓" });
    fireEvent.click(next);
    fireEvent.keyDown(next, { key: "ArrowUp", code: "ArrowUp" });
    expect((await slot.findByRole("alert")).textContent).toBe(
      'ArrowUp is already "Previous todo".',
    );

    const send = slot.getByRole("button", { name: "Send and dismiss: Enter" });
    fireEvent.click(send);
    fireEvent.keyDown(send, { key: "s", code: "KeyS" });
    expect(slot.getByRole("alert").textContent).toContain("needs Enter or Alt");
    // Escape leaves the key as it was.
    fireEvent.keyDown(send, { key: "Escape", code: "Escape" });
    expect(send.textContent).toBe("Enter");
    expect(backend.savedKeymaps).toEqual([]);
  });

  it("takes a key away and puts every key back", async () => {
    const { slot, backend } = renderWith(section() as never, {}, [], {
      keymap: { todoNext: "J" },
    });
    await slot.findByRole("button", { name: "Next todo: J" });

    const row = slot.getByRole("button", { name: "Write a note: Alt+A" }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "No key" }));
    await waitFor(() => expect(backend.savedKeymaps.at(-1)?.note).toBe(""));
    await slot.findByRole("button", { name: "Write a note: —" });

    fireEvent.click(slot.getByRole("button", { name: "Put every key back to its default" }));
    await waitFor(() =>
      expect(backend.savedKeymaps.at(-1)).toMatchObject({ todoNext: "ArrowDown", note: "Alt+A" }),
    );
  });
});

describe("switches under headings", () => {
  it("draws six headed sections, Notifications first and Keyboard last", () => {
    expect(app.settingsSections.map((entry) => entry.title)).toEqual([
      "Notifications",
      "Notifications by project",
      "Where todos show",
      "Chat menus",
      "Todo cards",
      "Keyboard",
    ]);
  });

  it("flips a switch, saves it and keeps it for the next visit", async () => {
    const where = app.settingsSections.find((entry) => entry.id === "where")!;
    const { slot, backend } = renderWith(where as never, {}, [], {
      settings: { showComposerChip: false },
    });
    const chip = await slot.findByRole("switch", { name: "Count above the composer" });
    await waitFor(() => expect(chip.getAttribute("aria-checked")).toBe("false"));
    const badge = slot.getByRole("switch", { name: "Count on the sidebar's Todos icon" });
    expect(badge.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(badge);
    await waitFor(() => expect(badge.getAttribute("aria-checked")).toBe("false"));
    expect(backend.uiPrefs).toMatchObject({ showSidebarBadge: false, showComposerChip: false });
    // The browser keeps a copy, so the next visit starts from it.
    expect(JSON.parse(window.localStorage.getItem("todo-queue:ui-prefs") ?? "{}")).toMatchObject({
      showSidebarBadge: false,
    });
  });

  it("lists the notification switches, a push for every new todo off", async () => {
    const notify = app.settingsSections.find((entry) => entry.id === "notify")!;
    const { slot } = renderWith(notify as never, {}, []);
    const names = [
      "An urgent todo arrives",
      "A high or normal todo arrives",
      "An agent updates a todo",
      "A todo comes back",
      "An agent replies",
    ];
    for (const name of names) await slot.findByRole("switch", { name });
    const states = names.map((name) =>
      slot.getByRole("switch", { name }).getAttribute("aria-checked"),
    );
    expect(states).toEqual(["true", "false", "true", "true", "true"]);
  });

  it("turns one project's notifications off and on", async () => {
    const byProject = app.settingsSections.find((entry) => entry.id === "notify-projects")!;
    const { slot, backend } = renderWith(byProject as never, {}, []);
    const ops = await slot.findByRole("switch", { name: "Ops" });
    const personal = slot.getByRole("switch", { name: "Personal" });
    expect(ops.getAttribute("aria-checked")).toBe("true");
    slot.getByText("Threads outside a project.");

    fireEvent.click(ops);
    await waitFor(() => expect(ops.getAttribute("aria-checked")).toBe("false"));
    expect(backend.mutedProjects).toEqual(["proj_ops"]);
    expect(personal.getAttribute("aria-checked")).toBe("true");

    await waitFor(() => expect((ops as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(ops);
    await waitFor(() => expect(ops.getAttribute("aria-checked")).toBe("true"));
    expect(backend.mutedProjects).toEqual([]);
  });

  it("puts the shortcut switches above the keys", async () => {
    const keys = app.settingsSections.find((entry) => entry.id === "keys")!;
    const { slot } = renderWith(keys as never, {}, []);
    const shortcuts = await slot.findByRole("switch", { name: "Shortcuts" });
    const next = slot.getByRole("button", { name: "Next todo: ↓" });
    expect(shortcuts.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("links on agents' reply lines", () => {
  const directive = app.messageDirectives.find((entry) => entry.id === "todo-reply")!;
  const message = { id: "msg_1", threadId: "thr_a", turnId: null, projectId: "proj_1" };
  const renderLine = (
    attributes: Record<string, string>,
    options: Parameters<typeof renderWith>[3] = {},
  ) =>
    renderWith(
      directive as never,
      { attributes, source: "::todo-reply{…}", message, openWorkspaceFile: null },
      [],
      options,
    ).slot;

  it("opens the todo in the thread's Todos tab", async () => {
    const opened: unknown[] = [];
    const slot = renderLine(
      { id: "41" },
      { openTab: ((options: unknown) => opened.push(options) > 0) as never },
    );

    expect(slot.container.textContent).toBe("Reply to todo#41");
    fireEvent.click(slot.getByRole("button", { name: "#41" }));
    expect(opened).toEqual([
      { tab: expect.objectContaining({ id: "todos" }), target: { todoId: 41 } },
    ]);
    expect(slot.inspection.navigateCalls).toEqual([]);
  });

  it("opens the Todos page where the tab cannot open", async () => {
    const slot = renderLine({ id: "3, 5" }, { openTab: () => false });

    expect(slot.container.textContent).toBe("Reply to todos#3,#5");
    fireEvent.click(slot.getByRole("button", { name: "#5" }));
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toPluginPanel", path: "todos", options: { subPath: "5" } },
    ]);
  });

  it("is plain text with the switch off, and its source when it names no todo", async () => {
    const off = renderLine({ id: "41" }, { settings: { replyLinks: false } });
    // The switches arrive after the first render.
    await waitFor(() => expect(off.queryByRole("button")).toBeNull());
    expect(off.container.textContent).toBe("Reply to todo#41");
    cleanup();

    const empty = renderLine({ id: "N" });
    expect(empty.container.textContent).toBe("::todo-reply{…}");
  });

  it("shows the linked todo alone in the tab, whatever its status", async () => {
    const done = makeTodo({ id: 7, status: "answered", title: "Pick the cache" });
    const { slot, backend } = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo(), done],
      { tabTarget: { tabId: "todos", target: { todoId: 7 } } },
    );

    const card = await slot.findByRole("article", { name: "Todo 7: Pick the cache" });
    expect(cardTitles(slot.container)).toEqual(["Pick the cache"]);
    expect(backend.listInputs.at(-1)).toEqual({ threadId: "thr_a", status: "all" });
    expect(slot.queryByRole("combobox", { name: "Sort" })).toBeNull();
    await waitFor(() => expect(card.getAttribute("aria-current")).toBe("true"));

    fireEvent.click(slot.getByRole("button", { name: "Show all todos" }));
    await waitFor(() =>
      expect(cardTitles(slot.container)).toEqual(["Pick the queue backend"]),
    );
  });

  it("says so when the linked todo is not in the thread", async () => {
    const { slot } = renderWith(
      threadTab as never,
      { threadId: "thr_a", environment: null },
      [makeTodo(), urgentApprove],
      { tabTarget: { tabId: "todos", target: { todoId: 2 } } },
    );
    expect(await slot.findByText("Todo #2 is not in this thread.")).toBeTruthy();
  });

  it("shows one todo on the page from its address", async () => {
    const { slot } = renderWith(page as never, { subPath: "2" }, [makeTodo(), urgentApprove]);

    await slot.findByRole("article", { name: "Todo 2: Approve the production deploy" });
    expect(cardTitles(slot.container)).toEqual(["Approve the production deploy"]);
    fireEvent.click(slot.getByRole("button", { name: "Show all todos" }));
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toPluginPanel", path: "todos" },
    ]);
  });
});

describe("markers outside the list", () => {
  function probe(hook: () => unknown) {
    return {
      component: (() => (
        <output data-testid="probe">{JSON.stringify(hook())}</output>
      )) as never,
    };
  }
  const read = (slot: { getByTestId(id: string): HTMLElement }) =>
    JSON.parse(slot.getByTestId("probe").textContent ?? "null") as unknown;

  it("badges the page with the open count, critical when one is urgent", async () => {
    const { slot } = renderWith(probe(() => page.experimental_useBadge?.()), {}, [
      makeTodo(),
      urgentApprove,
      makeTodo({ id: 3, status: "answered" }),
    ]);
    await waitFor(() => {
      expect(read(slot)).toEqual({
        count: 2,
        tone: "critical",
        label: "2 open todos, 1 urgent",
      });
    });
  });

  it("shows no badge when nothing is open", async () => {
    const { slot } = renderWith(probe(() => page.experimental_useBadge?.() ?? null), {}, [
      makeTodo({ status: "answered" }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(read(slot)).toBeNull();
  });

  it("shows the tab only on threads that have a todo", async () => {
    const visibleFor = (threadId: string) =>
      renderWith(
        probe(() => threadTab.useVisible?.({ threadId, environment: null } as never)),
        {},
        [makeTodo({ status: "answered" })],
      ).slot;

    const withTodo = visibleFor("thr_a");
    await waitFor(() => expect(read(withTodo)).toBe(true));
    cleanup();
    resetQueueSummaryForTests();
    const without = visibleFor("thr_zzz");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(read(without)).toBe(false);
  });

  it("puts a chip above the composer that opens the tab", async () => {
    const opened: unknown[] = [];
    const segment = app.threadContextSegments[0]!;
    const { slot } = renderWith(
      { component: segment.summary as never },
      { threadId: "thr_b", projectId: "proj_2", environment: null },
      [makeTodo(), urgentApprove],
      {
        openTab: (...args: unknown[]) => {
          opened.push(args[0]);
          return true;
        },
      } as never,
    );

    const chip = await slot.findByRole("button", { name: "1 todo" });
    expect(chip.getAttribute("title")).toBe("1 open todo, 1 urgent waiting on you");
    fireEvent.click(chip);
    expect(opened).toEqual([
      {
        tab: expect.objectContaining({
          id: "todos",
          context: { kind: "thread" },
          availability: "fixed",
        }),
      },
    ]);
  });

  it("marks a thread's row with its open count", async () => {
    const item = app.threadRowMetadata[0]!;
    const Row = item.component as (props: {
      thread: { id: string };
      data: unknown;
    }) => ReactElement | null;
    const { slot } = renderWith(
      {
        component: (() => (
          <div data-testid="row">
            <Row thread={{ id: "thr_b" }} data={item.useData?.({ threads: [] })} />
          </div>
        )) as never,
      },
      {},
      [makeTodo(), urgentApprove],
    );
    await waitFor(() => expect(slot.getByTestId("row").textContent).toBe("1"));
  });
});

describe("switches in the settings", () => {
  it("leaves out the history and the newest message", async () => {
    const todo = makeTodo({
      history: [historyEntry({ kind: "update", text: "Benchmarks are in" })],
    });
    const on = renderPage([todo]);
    const shown = await on.slot.findByRole("article");
    expect(within(shown).queryByRole("button", { name: "History (1)" })).not.toBeNull();
    expect(shown.textContent).toContain("Benchmarks are in");
    on.slot.unmount();
    // A new backend: the app reads its switches again.
    resetUiPrefsForTests();

    const off = renderPage([todo], { showHistory: false, showLatest: false });
    const card = await off.slot.findByRole("article");
    await waitFor(() =>
      expect(within(card).queryByRole("button", { name: "History (1)" })).toBeNull(),
    );
    expect(card.textContent).not.toContain("Benchmarks are in");
  });

  it("turns the shortcuts and their legend off", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove], { hotkeys: false });
    await slot.findByText("Approve the production deploy");
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(slot.container.querySelector("article[aria-current='true']")).toBeNull();

    // A click still selects; the keys stay unlisted and do nothing.
    const card = slot.getAllByRole("article")[1] as HTMLElement;
    act(() => card.focus());
    expect(card.getAttribute("aria-current")).toBe("true");
    expect(slot.queryByLabelText("Keyboard shortcuts")).toBeNull();
    fireEvent.keyDown(card, { key: "ArrowDown" });
    fireEvent.keyDown(card, { key: "ArrowDown", shiftKey: true });
    expect(
      within(card)
        .getAllByRole("radio")
        .some((option) => option.getAttribute("aria-checked") === "true"),
    ).toBe(false);
  });

  it("hides only the legend, keeping the shortcuts", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove], { hotkeyLegend: false });
    await slot.findByText("Approve the production deploy");
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(slot.container.querySelector("article[aria-current='true']")).not.toBeNull();
    expect(slot.queryByLabelText("Keyboard shortcuts")).toBeNull();
  });

  it("keeps no unsent answer, and deletes kept ones", async () => {
    window.localStorage.setItem(
      "todo-queue:draft:7",
      JSON.stringify({ key: "x", answers: [], atMs: Date.now() }),
    );
    const { slot } = renderPage([makeTodo()], { keepDrafts: false });
    const card = await slot.findByRole("article");
    await waitFor(() => expect(window.localStorage.getItem("todo-queue:draft:7")).toBeNull());
    fireEvent.click(within(card).getAllByRole("radio")[1] as HTMLElement);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.localStorage.getItem("todo-queue:draft:1")).toBeNull();
  });

  it("hides the badge, the tab, the chip and the row count", async () => {
    const probeHook = (hook: () => unknown) => ({
      component: (() => <div data-testid="probe">{JSON.stringify(hook() ?? null)}</div>) as never,
    });
    const off = {
      showSidebarBadge: false,
      showThreadTab: false,
      showComposerChip: false,
      showThreadRowCount: false,
    };
    const segment = app.threadContextSegments[0]!;
    const item = app.threadRowMetadata[0]!;
    const Row = item.component as (props: { thread: { id: string }; data: unknown }) => ReactElement | null;
    const { slot } = renderWith(
      probeHook(() => ({
        badge: page.experimental_useBadge?.() ?? null,
        tab: threadTab.useVisible?.({ threadId: "thr_a", environment: null } as never),
        chip: segment.useVisible?.({ threadId: "thr_b", projectId: "proj_2", environment: null } as never),
      })),
      {},
      [makeTodo(), urgentApprove],
      { settings: off },
    );
    const rows = renderWith(
      {
        component: (() => (
          <div data-testid="row">
            <Row thread={{ id: "thr_b" }} data={item.useData?.({ threads: [] })} />
          </div>
        )) as never,
      },
      {},
      [makeTodo(), urgentApprove],
      { settings: off },
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(JSON.parse(slot.getByTestId("probe").textContent ?? "null")).toEqual({
      badge: null,
      tab: false,
      chip: false,
    });
    expect(rows.slot.getByTestId("row").textContent).toBe("");
  });
});


describe("replying to selected text", () => {
  afterEach(() => document.getSelection()?.removeAllRanges());

  it("sends a reply about text in the details straight to the thread", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ details: "The staging box runs Postgres 15." }),
    ]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));
    select(card, "runs Postgres 15");

    fireEvent.click(await within(card).findByRole("button", { name: "Reply to the selected text" }));
    const box = within(card).getByRole("dialog", { name: "Reply about todo 1" });
    expect(box.textContent).toContain("runs Postgres 15");
    const field = within(box).getByRole("textbox", { name: "Your reply" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    // The pill is gone while the box is open, and the note field is untouched.
    expect(within(card).queryByRole("button", { name: "Reply to the selected text" })).toBeNull();
    expect(within(card).queryByRole("textbox", { name: "Note" })).toBeNull();

    const send = within(box).getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Is 16 out yet?" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(backend.asked).toHaveLength(1));
    expect(backend.asked[0]).toEqual({ id: 1, text: "> runs Postgres 15\n\nIs 16 out yet?" });
    await waitFor(() => expect(within(card).queryByRole("dialog")).toBeNull());
    expect(backend.noted).toEqual([]);
  });

  it("asks about a closed todo from its history", async () => {
    const now = Date.now();
    const closed = makeTodo({
      status: "withdrawn",
      closedAtMs: now - 60_000,
      closeReason: "Checks are done",
      history: [
        historyEntry({
          atMs: now - 5 * 60_000,
          kind: "reply",
          text: "Smoke test reply for todo #1",
          revision: null,
        }),
      ],
    });
    const { slot, backend } = renderPage([closed]);
    await slot.findByText("Nothing is waiting on you.");
    openOptions(slot);
    fireEvent.click(
      within(slot.getByRole("group", { name: "Status" })).getByRole("button", { name: "Done" }),
    );
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "History (1)" }));
    select(within(card).getByRole("list", { name: "History" }), "Smoke test reply");

    fireEvent.click(await within(card).findByRole("button", { name: "Reply to the selected text" }));
    const box = within(card).getByRole("dialog", { name: "Reply about todo 1" });
    fireEvent.change(within(box).getByRole("textbox", { name: "Your reply" }), {
      target: { value: "What did it check?" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(backend.asked).toHaveLength(1));
    expect(backend.asked[0]).toEqual({ id: 1, text: "> Smoke test reply\n\nWhat did it check?" });
  });

  it("closes an untouched box on Escape or Cancel and keeps it on a failed send", async () => {
    const { slot, backend } = renderPage([
      makeTodo({ details: "The staging box runs Postgres 15." }),
    ]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));

    backend.askError = "thread is busy";
    select(card, "box runs");
    fireEvent.click(await within(card).findByRole("button", { name: "Reply to the selected text" }));
    const words = within(card).getByRole("textbox", { name: "Your reply" });
    fireEvent.change(words, { target: { value: "Still there?" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send" }));
    expect((await within(card).findByRole("alert")).textContent).toContain("thread is busy");
    // What the user typed is still there to send again.
    expect((words as HTMLTextAreaElement).value).toBe("Still there?");
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    backend.askError = null;

    select(card, "Postgres");
    fireEvent.click(await within(card).findByRole("button", { name: "Reply to the selected text" }));
    fireEvent.keyDown(within(card).getByRole("textbox", { name: "Your reply" }), { key: "Escape" });
    expect(within(card).queryByRole("dialog")).toBeNull();

    select(card, "staging box");
    fireEvent.click(await within(card).findByRole("button", { name: "Reply to the selected text" }));
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(within(card).queryByRole("dialog")).toBeNull();
  });

  it("offers nothing for a selection inside a text field", async () => {
    const { slot } = renderPage([makeTodo()]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "Add note" }));
    const field = within(card).getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "typed words" } });
    const selection = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(field);
    selection?.removeAllRanges();
    selection?.addRange(range);
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(within(card).queryByRole("button", { name: "Reply to the selected text" })).toBeNull();
  });

  it("sets a quoted note off from the user's words in the history", async () => {
    const { slot } = renderPage([
      makeTodo({
        history: [
          historyEntry({
            atMs: Date.now() - 60_000,
            by: "user",
            kind: "note",
            text: "> Uses the shared Redis\n\nWhich one?",
            revision: null,
          }),
        ],
      }),
    ]);
    const card = await slot.findByRole("article");
    fireEvent.click(within(card).getByRole("button", { name: "History (1)" }));
    const history = within(card).getByRole("list", { name: "History" });
    expect(history.querySelector("blockquote")?.textContent).toBe("Uses the shared Redis");
    expect(history.textContent).toContain("Which one?");
    expect(history.textContent).not.toContain("> Uses");
  });
});
