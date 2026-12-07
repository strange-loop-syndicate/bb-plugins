// @vitest-environment jsdom
import type { ReactElement } from "react";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { resetQueueSummaryForTests } from "../hooks/use-todos";
import type { QueueSummaryDto } from "../server/contract";
import type { Todo } from "../shared/model";
import { makeTodo, titleQuestion } from "./fixtures";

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
  listInputs: { threadId?: string; status: string }[];
  seen: number[][];
}

function renderWith(
  registration: { component: never },
  props: object,
  todos: Todo[],
  options: { tabVisible?: boolean; openTab?: () => boolean } = {},
) {
  const backend: Backend = { todos, answered: [], listInputs: [], seen: [] };
  const slot = renderSlot(registration, props as never, {
    pluginId: "todo-queue",
    sidebarThreads,
    ...(options.tabVisible === undefined ? {} : { tabVisible: options.tabVisible }),
    ...(options.openTab === undefined
      ? {}
      : { experimental_panel: { openTab: options.openTab } }),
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
        return { ...makeTodo({ id: input.id }), status: "answered", delivery: "sent" };
      },
      markSeen: (input: { ids: number[] }) => {
        backend.seen.push(input.ids);
        return { updated: input.ids.length };
      },
    } as never,
  });
  return { slot, backend };
}

function summarise(todos: Todo[]): QueueSummaryDto {
  const summary: QueueSummaryDto = { open: 0, urgent: 0, high: 0, byThread: {} };
  for (const todo of todos) {
    const counts = (summary.byThread[todo.threadId] ??= {
      open: 0,
      urgent: 0,
      high: 0,
      total: 0,
    });
    counts.total += 1;
    if (todo.status !== "open") continue;
    counts.open += 1;
    summary.open += 1;
    if (todo.priority === "urgent") {
      counts.urgent += 1;
      summary.urgent += 1;
    }
    if (todo.priority === "high") {
      counts.high += 1;
      summary.high += 1;
    }
  }
  return summary;
}

const renderPage = (todos: Todo[]) =>
  renderWith(page as never, { subPath: "" }, todos);

function cardTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("article h3")).map(
    (heading) => heading.textContent ?? "",
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetQueueSummaryForTests();
});
afterEach(cleanup);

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

    const send = within(card).getByRole("button", { name: "Send answer" });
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
    fireEvent.click(within(card).getByRole("button", { name: "Send as free text" }));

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
    const send = within(card).getByRole("button", { name: "Send answer" });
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
    const send = within(card).getByRole("button", { name: "Send answers" });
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
    fireEvent.click(within(card).getByRole("button", { name: "Send answers" }));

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
      within(card).getByRole("button", { name: "Send answers" }),
    ).toHaveProperty("disabled", true);
  });

  it("filters by type and priority, and clears the filters", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");
    const toolbar = slot.getByRole("toolbar");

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

  it("filters by thread and searches", async () => {
    const { slot } = renderPage([makeTodo(), urgentApprove]);
    await slot.findByText("Approve the production deploy");

    fireEvent.change(slot.getByRole("combobox", { name: "Thread" }), {
      target: { value: "thr_a" },
    });
    expect(cardTitles(slot.container)).toEqual(["Pick the queue backend"]);

    fireEvent.change(slot.getByRole("combobox", { name: "Thread" }), {
      target: { value: "" },
    });
    fireEvent.change(slot.getByRole("searchbox", { name: "Search todos" }), {
      target: { value: "deploy" },
    });
    expect(cardTitles(slot.container)).toEqual(["Approve the production deploy"]);
  });

  it("re-sorts and groups, and remembers the view", async () => {
    const first = renderPage([makeTodo(), urgentApprove]);
    await first.slot.findByText("Approve the production deploy");

    fireEvent.change(first.slot.getByRole("combobox", { name: "Sort" }), {
      target: { value: "oldest" },
    });
    expect(cardTitles(first.slot.container)).toEqual([
      "Pick the queue backend",
      "Approve the production deploy",
    ]);
    fireEvent.change(first.slot.getByRole("combobox", { name: "Group" }), {
      target: { value: "thread" },
    });
    expect(
      first.slot.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Queue work (live title)1", "Deploy1"]);
    cleanup();

    const second = renderPage([makeTodo(), urgentApprove]);
    await second.slot.findByText("Approve the production deploy");
    expect(second.slot.getByRole("combobox", { name: "Sort" })).toHaveProperty(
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

    fireEvent.click(slot.getByRole("button", { name: "Collapse all" }));
    expect(cardTitles(slot.container)).toEqual([]);
    expect(slot.getAllByRole("heading", { level: 2 })).toHaveLength(2);

    fireEvent.click(slot.getByRole("button", { name: "Expand all" }));
    expect(cardTitles(slot.container)).toHaveLength(2);
    // Folding belongs to grouped lists only.
    fireEvent.change(slot.getByRole("combobox", { name: "Group" }), {
      target: { value: "none" },
    });
    expect(slot.queryByRole("button", { name: "Collapse all" })).toBeNull();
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
    // One group needs no "Collapse all".
    expect(slot.queryByRole("button", { name: "Collapse all" })).toBeNull();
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
    expect(slot.queryByRole("button", { name: "Send answer" })).toBeNull();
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
        history: [{ revision: 2, atMs: Date.now() - 5 * 60_000, note: "Benchmarks are in" }],
      }),
    ]);

    const card = await slot.findByRole("article");
    expect(within(card).getByText("Updated")).toBeTruthy();
    expect(card.textContent).toContain("Updated 5m ago: Benchmarks are in");
    expect(within(card).queryByRole("list", { name: "" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "History (1 update)" }));
    expect(card.textContent).toContain("5m ago — Benchmarks are in");
  });

  it("keeps details folded until asked for", async () => {
    const { slot } = renderPage([makeTodo({ details: "Benchmark table goes here" })]);

    const card = await slot.findByRole("article");
    expect(card.textContent).not.toContain("Benchmark table goes here");
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(card.textContent).toContain("Benchmark table goes here");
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
      { tab: { id: "todos", context: { kind: "thread" }, availability: "fixed" } },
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
