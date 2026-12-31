import {
  DEFAULT_VIEW,
  countActiveFilters,
  countFacets,
  feedOf,
  filterTodos,
  MAX_COLLAPSED,
  groupId,
  groupTodos,
  moveColumn,
  parseView,
  setCollapsed,
  relativeTime,
  sortTodos,
  splitChoices,
  type QueueView,
  foldAllTodos,
  foldTodo,
  isTodoFolded,
} from "../lib/queue";
import type { Todo } from "../shared/model";
import { historyEntry, makeTodo } from "./fixtures";

const label = (todo: Todo) => todo.threadTitle ?? "";
const project = (todo: Todo) => `Project ${todo.projectId}`;
const NOW = 10_000;
const view = (patch: Partial<QueueView>): QueueView => ({ ...DEFAULT_VIEW, ...patch });
const ids = (todos: Todo[]) => todos.map((todo) => todo.id);

const todos = [
  makeTodo({ id: 1, priority: "normal", type: "decide", createdAtMs: 100, updatedAtMs: 900 }),
  makeTodo({
    id: 2,
    priority: "urgent",
    type: "approve",
    createdAtMs: 300,
    updatedAtMs: 300,
    threadId: "thr_b",
    threadTitle: "Deploy",
    projectId: "proj_2",
    title: "Approve the production deploy",
  }),
  makeTodo({ id: 3, priority: "high", type: "ask", createdAtMs: 200, updatedAtMs: 200 }),
  makeTodo({ id: 4, priority: "urgent", type: "review", createdAtMs: 50, updatedAtMs: 50 }),
];

describe("filterTodos", () => {
  it("keeps everything with no filters", () => {
    expect(ids(filterTodos(todos, DEFAULT_VIEW, label, NOW))).toEqual([1, 2, 3, 4]);
  });

  it("filters by type, priority, project and thread together", () => {
    expect(ids(filterTodos(todos, view({ types: ["ask", "review"] }), label, NOW))).toEqual([3, 4]);
    expect(ids(filterTodos(todos, view({ priorities: ["urgent"] }), label, NOW))).toEqual([2, 4]);
    expect(ids(filterTodos(todos, view({ projectIds: ["proj_2"] }), label, NOW))).toEqual([2]);
    expect(ids(filterTodos(todos, view({ threadIds: ["thr_a"] }), label, NOW))).toEqual([1, 3, 4]);
    // Several values of one filter widen it.
    expect(
      ids(filterTodos(todos, view({ threadIds: ["thr_a", "thr_b"] }), label, NOW)),
    ).toEqual([1, 2, 3, 4]);
    expect(
      ids(filterTodos(todos, view({ priorities: ["urgent"], threadIds: ["thr_a"] }), label, NOW)),
    ).toEqual([4]);
  });

  it("searches title, options, thread name and id, every word required", () => {
    expect(ids(filterTodos(todos, view({ query: "production approve" }), label, NOW))).toEqual([2]);
    expect(ids(filterTodos(todos, view({ query: "bullmq" }), label, NOW))).toEqual([1, 2, 3, 4]);
    expect(ids(filterTodos(todos, view({ query: "deploy" }), label, NOW))).toEqual([2]);
    expect(ids(filterTodos(todos, view({ query: "#3" }), label, NOW))).toEqual([3]);
    expect(ids(filterTodos(todos, view({ query: "nothing-matches" }), label, NOW))).toEqual([]);
  });
});

describe("sortTodos", () => {
  it("defaults to urgency, then the oldest first", () => {
    expect(ids(sortTodos(todos, "priority", label))).toEqual([4, 2, 3, 1]);
  });

  it("sorts by age, update time, type and thread", () => {
    expect(ids(sortTodos(todos, "newest", label))).toEqual([2, 3, 1, 4]);
    expect(ids(sortTodos(todos, "oldest", label))).toEqual([4, 1, 3, 2]);
    expect(ids(sortTodos(todos, "updated", label))).toEqual([1, 2, 3, 4]);
    expect(ids(sortTodos(todos, "type", label))).toEqual([3, 1, 4, 2]);
    expect(ids(sortTodos(todos, "thread", label))).toEqual([2, 4, 3, 1]);
  });

  it("keeps open todos ahead of finished ones in every order", () => {
    const mixed = [
      makeTodo({ id: 9, status: "answered", priority: "urgent", createdAtMs: 999 }),
      ...todos,
    ];
    expect(ids(sortTodos(mixed, "priority", label)).at(-1)).toBe(9);
    expect(ids(sortTodos(mixed, "newest", label)).at(-1)).toBe(9);
  });

  it("does not reorder the list it was given", () => {
    const before = ids(todos);
    sortTodos(todos, "newest", label);
    expect(ids(todos)).toEqual(before);
  });
});

describe("groupTodos", () => {
  const sorted = sortTodos(todos, "priority", label);

  it("returns one unlabelled group when ungrouped, none when empty", () => {
    expect(groupTodos(sorted, "none", label, project)).toEqual([
      { key: "all", label: null, todos: sorted },
    ]);
    expect(groupTodos([], "none", label, project)).toEqual([]);
  });

  it("groups by thread in the order threads first appear", () => {
    const groups = groupTodos(sorted, "thread", label, project);
    expect(groups.map((group) => [group.label, ids(group.todos)])).toEqual([
      ["Queue work", [4, 3, 1]],
      ["Deploy", [2]],
    ]);
  });

  it("groups by type and priority in their fixed order", () => {
    expect(groupTodos(sorted, "type", label, project).map((group) => group.label)).toEqual([
      "Ask",
      "Decide",
      "Review",
      "Approve",
    ]);
    expect(
      groupTodos(sorted, "priority", label, project).map((group) => [group.label, ids(group.todos)]),
    ).toEqual([
      ["Urgent", [4, 2]],
      ["High", [3]],
      ["Normal", [1]],
    ]);
  });
});

describe("the order of groups", () => {
  const order = (group: "thread" | "priority", sort: QueueView["groupSort"]) =>
    groupTodos(sortTodos(todos, "newest", label), group, label, project, NOW, sort).map(
      (entry) => entry.label,
    );

  it("sorts groups on their own, whatever the todos inside are sorted by", () => {
    expect(order("thread", "default")).toEqual(["Deploy", "Queue work"]);
    expect(order("thread", "most")).toEqual(["Queue work", "Deploy"]);
    expect(order("thread", "updated")).toEqual(["Queue work", "Deploy"]);
    expect(order("priority", "default")).toEqual(["Urgent", "High", "Normal"]);
    expect(order("priority", "name")).toEqual(["High", "Normal", "Urgent"]);
  });

  it("keeps the order the user dragged columns into", () => {
    const at = (order: string[]) =>
      groupTodos(todos, "priority", label, project, NOW, "manual", order).map(
        (entry) => entry.key,
      );
    expect(at([])).toEqual(["urgent", "high", "normal"]);
    expect(at(["priority:normal", "status:high", "priority:urgent"])).toEqual([
      "normal",
      "urgent",
      "high",
    ]);
  });

  it("moves a column beside another, starting from the order on screen", () => {
    const shown = ["type:a", "type:b", "type:c"];
    expect(moveColumn([], shown, "type:c", "type:a", false)).toEqual([
      "type:c",
      "type:a",
      "type:b",
    ]);
    expect(moveColumn([], shown, "type:a", "type:b", true)).toEqual([
      "type:b",
      "type:a",
      "type:c",
    ]);
    // Dropped on itself, nothing moves.
    expect(moveColumn(shown, shown, "type:b", "type:b", true)).toEqual(shown);
    // Another grouping's order and a column that is empty now are kept.
    expect(
      moveColumn(["thread:x", "type:b", "type:gone", "type:a"], ["type:b", "type:a"], "type:a", "type:b", false),
    ).toEqual(["thread:x", "type:a", "type:b", "type:gone"]);
  });

  it("shows the todo finished last first, unless another order was picked", () => {
    const finished = [
      makeTodo({ id: 1, status: "answered", createdAtMs: 1, closedAtMs: 100 }),
      makeTodo({ id: 2, status: "answered", createdAtMs: 2, closedAtMs: 300 }),
      makeTodo({ id: 3, status: "withdrawn", createdAtMs: 3, closedAtMs: 200 }),
    ];
    expect(ids(sortTodos(finished, "priority", label))).toEqual([2, 3, 1]);
    expect(ids(sortTodos(finished, "oldest", label))).toEqual([1, 2, 3]);
  });
});

describe("parseView", () => {
  it("restores a stored view", () => {
    const stored = view({
      status: "done",
      types: ["ask"],
      kinds: ["filed", "reply"],
      priorities: ["high"],
      sort: "newest",
      group: "thread",
      query: "deploy",
      projectIds: ["proj_2", "proj_1"],
      threadIds: ["thr_a"],
      groupSort: "manual",
      columnOrder: ["project:proj_2", "project:proj_1"],
      boardGroup: "project",
      collapsed: ["thread:thr_a", "type:ask"],
      foldTodos: true,
      todoExceptions: [4, 9],
    });
    expect(parseView(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it("falls back field by field on anything it does not recognise", () => {
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
    expect(parseView("open")).toEqual(DEFAULT_VIEW);
    expect(
      parseView({ status: "weird", types: ["ask", "nope"], sort: 7, query: 3 }),
    ).toEqual(view({ types: ["ask"] }));
    expect(parseView({ kinds: ["reply", "nope"] }).kinds).toEqual(["reply"]);
    expect(parseView({ collapsed: ["thread:thr_a", 7, null] }).collapsed).toEqual([
      "thread:thr_a",
    ]);
    expect(parseView({ collapsed: "thread:thr_a" }).collapsed).toEqual([]);
    expect(parseView({ foldTodos: "yes", todoExceptions: [3, "4", 1.5] })).toEqual(
      view({ foldTodos: false, todoExceptions: [3] }),
    );
  });
});

describe("folded todos", () => {
  it("folds all, then remembers each todo opened or folded by hand", () => {
    const all = foldAllTodos(view({ todoExceptions: [7] }), true);
    expect(all.todoExceptions).toEqual([]);
    expect(isTodoFolded(all, 1)).toBe(true);
    const one = foldTodo(all, 1, false);
    expect(isTodoFolded(one, 1)).toBe(false);
    expect(isTodoFolded(one, 2)).toBe(true);
    // Folding it again matches the rest, so nothing is left to remember.
    expect(foldTodo(one, 1, true).todoExceptions).toEqual([]);
    expect(isTodoFolded(foldAllTodos(one, false), 1)).toBe(false);
  });
});

describe("folded groups", () => {
  it("names a group by its grouping, so modes do not share folds", () => {
    expect(groupId("thread", "thr_a")).toBe("thread:thr_a");
    expect(groupId("type", "ask")).not.toBe(groupId("priority", "ask"));
  });

  it("folds and opens groups without repeating an entry", () => {
    const folded = setCollapsed(["thread:thr_a"], ["thread:thr_a", "thread:thr_b"], true);
    expect(folded).toEqual(["thread:thr_a", "thread:thr_b"]);
    expect(setCollapsed(folded, ["thread:thr_a"], false)).toEqual(["thread:thr_b"]);
    expect(setCollapsed(folded, ["thread:thr_x"], false)).toEqual(folded);
  });

  it("forgets the oldest folds past the cap", () => {
    const many = Array.from({ length: MAX_COLLAPSED }, (_, index) => `thread:${index}`);
    const next = setCollapsed(many, ["thread:new"], true);
    expect(next).toHaveLength(MAX_COLLAPSED);
    expect(next[0]).toBe("thread:1");
    expect(next.at(-1)).toBe("thread:new");
  });
});

describe("countActiveFilters", () => {
  it("ignores status, sort and grouping", () => {
    expect(countActiveFilters(view({ status: "all", sort: "type", group: "type" }))).toBe(0);
    expect(countActiveFilters(view({ types: ["ask"], query: " x ", threadIds: ["t", "u"] }))).toBe(3);
  });
});

describe("relativeTime", () => {
  const now = Date.UTC(2026, 11, 7, 12, 0, 0);
  it("steps from minutes to hours to days", () => {
    expect(relativeTime(now - 20_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5m ago");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("2d ago");
  });
});

describe("the board", () => {
  it("splits todos into open, deferred and done, and keeps empty ones", () => {
    const byStatus = (list: Todo[]) => groupTodos(list, "status", label, project, NOW);
    expect(
      byStatus([
        makeTodo({ id: 1 }),
        makeTodo({ id: 2, deferredUntilMs: NOW + 1 }),
        makeTodo({ id: 3, status: "dismissed" }),
        makeTodo({ id: 4 }),
      ]).map(({ key, todos }) => [key, ids(todos)]),
    ).toEqual([
      ["open", [1, 4]],
      ["deferred", [2]],
      ["done", [3]],
    ]);
    expect(byStatus([]).map((group) => group.label)).toEqual(["Open", "Deferred", "Done"]);
  });

  it("is remembered, and a view stored before it is a list", () => {
    const board = view({ layout: "board" });
    expect(parseView(JSON.parse(JSON.stringify(board)))).toEqual(board);
    expect(parseView({ status: "open" }).layout).toBe("list");
    expect(parseView({ layout: "table" }).layout).toBe("list");
    // A board always has columns.
    expect(parseView({ boardGroup: "none" }).boardGroup).toBe("status");
  });
});

describe("the read and unread filter", () => {
  const list = [
    makeTodo({ id: 1, seenRevision: 0 }),
    makeTodo({ id: 2, replyUnseen: true }),
    makeTodo({ id: 3 }),
  ];
  const shown = (seen: QueueView["seen"], isUnread?: (todo: Todo) => boolean) =>
    ids(filterTodos(list, view({ seen }), label, NOW, isUnread));

  it("keeps what the user has not seen, or only what they have", () => {
    expect(shown("all")).toEqual([1, 2, 3]);
    expect(shown("unread")).toEqual([1, 2]);
    expect(shown("read")).toEqual([3]);
    // The caller can hold on to a todo the user has just read.
    expect(shown("unread", () => true)).toEqual([1, 2, 3]);
  });

  it("is counted, remembered and told apart from no filter", () => {
    expect(countFacets(list, view({ seen: "read" }), label, NOW).seen).toEqual({
      unread: 2,
      read: 1,
    });
    expect(countActiveFilters(view({ seen: "unread" }))).toBe(1);
    expect(countActiveFilters(view({ kinds: ["filed", "reply"] }))).toBe(1);
    expect(parseView({ seen: "unread" }).seen).toBe("unread");
    expect(parseView({ seen: "maybe" }).seen).toBe("all");
  });
});

describe("splitChoices", () => {
  const picked = (text: string) =>
    splitChoices(text, makeTodo())
      .filter((part) => part.choice)
      .map((part) => part.text);

  it("finds the option the user picked, not the same words in a sentence", () => {
    expect(splitChoices("pg-boss — after 6pm", makeTodo())).toEqual([
      { choice: true, text: "pg-boss" },
      { choice: false, text: " — after 6pm" },
    ]);
    expect(picked("pg-boss\nBullMQ — if it must")).toEqual(["pg-boss", "BullMQ"]);
    expect(picked("pg-boss is fine")).toEqual([]);
    expect(picked("Why not pg-boss")).toEqual([]);
  });

  it("leaves the text whole when the todo has no options", () => {
    expect(splitChoices("Yes", makeTodo({ questions: [] }))).toEqual([
      { choice: false, text: "Yes" },
    ]);
  });
});

describe("feedOf", () => {
  const told = (list: Todo[]) =>
    feedOf(list).map((event) => [event.todo.id, event.kind, event.entry.atMs]);

  it("lists what happened to every todo, newest first", () => {
    const list = [
      makeTodo({
        id: 1,
        createdAtMs: 100,
        history: [
          historyEntry({ atMs: 300 }),
          historyEntry({ atMs: 500, by: "user", kind: "note", text: "Why?" }),
        ],
      }),
      makeTodo({
        id: 2,
        createdAtMs: 200,
        history: [historyEntry({ atMs: 400, kind: "reply", text: "Because" })],
      }),
    ];
    expect(told(list)).toEqual([
      [1, "note", 500],
      [2, "reply", 400],
      [1, "update", 300],
      [2, "filed", 200],
      [1, "filed", 100],
    ]);
  });

  it("puts the later of two entries of one moment on top", () => {
    const todo = makeTodo({
      createdAtMs: 100,
      history: [historyEntry({ atMs: 100 }), historyEntry({ atMs: 100, kind: "reply" })],
    });
    expect(told([todo]).map(([, kind]) => kind)).toEqual(["reply", "update", "filed"]);
  });

  it("tells how a todo was closed, which its history leaves out", () => {
    const image = { path: "a.png", name: "a.png", mimeType: "image/png", sourceProjectId: null };
    const [answer] = feedOf([
      makeTodo({
        status: "answered",
        closedAtMs: 9_000,
        answers: [
          { option: 1, optionLabel: "pg-boss", text: "after 6pm", images: [image] },
        ],
      }),
    ]);
    expect(answer).toMatchObject({ kind: "answer", entry: { atMs: 9_000, by: "user" } });
    expect(answer!.entry.text).toBe("pg-boss — after 6pm");
    expect(answer!.entry.images).toEqual([image]);

    const closed = (status: "dismissed" | "withdrawn", closeReason: string | null) =>
      feedOf([makeTodo({ status, closedAtMs: 9_000, closeReason })])[0];
    expect(closed("dismissed", null)).toMatchObject({
      kind: "dismiss",
      entry: { by: "user", text: "" },
    });
    expect(closed("withdrawn", "Not needed")).toMatchObject({
      kind: "withdraw",
      entry: { by: "agent", text: "Not needed" },
    });
  });

  it("leaves out a quoted question only where the title says the same", () => {
    const text = (quoted: string) =>
      feedOf([
        makeTodo({
          createdAtMs: 100,
          history: [
            historyEntry({ by: "user", kind: "answer", text: `> ${quoted}\npg-boss` }),
          ],
        }),
      ])[0]!.entry.text;
    expect(text("Pick the queue backend")).toBe("pg-boss");
    expect(text("Pick a backend")).toBe("> Pick a backend\npg-boss");
  });

  it("marks the agent's newest entry of each todo", () => {
    const history = [
      historyEntry({ atMs: 300 }),
      historyEntry({ atMs: 400, kind: "reply" }),
      historyEntry({ atMs: 500, by: "user", kind: "note" }),
    ];
    const marked = (todo: Todo) =>
      feedOf([todo]).filter((event) => event.newest).map((event) => event.kind);
    expect(marked(makeTodo({ createdAtMs: 100, history }))).toEqual(["reply"]);
    expect(marked(makeTodo())).toEqual(["filed"]);
  });

  it("tells unread rows: the newest while it is news, and those kept unread", () => {
    const history = [historyEntry({ atMs: 300 }), historyEntry({ atMs: 400, kind: "reply" })];
    const unread = (todo: Todo) =>
      feedOf([todo]).filter((event) => event.unread).map((event) => event.entry.atMs);
    const base = { createdAtMs: 100, history };
    expect(unread(makeTodo(base))).toEqual([]);
    expect(unread(makeTodo({ ...base, replyUnseen: true }))).toEqual([400]);
    expect(unread(makeTodo({ ...base, replyUnseen: true, keptUnread: [100] }))).toEqual([400, 100]);
  });

  it("is a layout the view remembers", () => {
    expect(parseView({ layout: "feed" }).layout).toBe("feed");
  });
});
