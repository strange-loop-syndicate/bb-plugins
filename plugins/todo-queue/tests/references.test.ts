import {
  fileHref,
  linkifyMarkdown,
  parseFileHref,
  parseLinkRules,
  segmentText,
} from "../lib/references";

const rules = parseLinkRules(
  [
    "M=https://linear.app/acme/issue/{key}",
    "OPS=/plugins/tasks/tasks/task/{key}",
  ].join("\n"),
);

describe("parseLinkRules", () => {
  it("reads one rule per line and upper-cases the prefix", () => {
    expect(parseLinkRules("m=https://linear.app/acme/issue/{key}\nOPS=/tasks/{key}")).toEqual([
      { prefix: "M", template: "https://linear.app/acme/issue/{key}" },
      { prefix: "OPS", template: "/tasks/{key}" },
    ]);
  });

  it("skips what is not a rule: no key, no placeholder, an unsafe target", () => {
    expect(
      parseLinkRules(
        [
          "",
          "just words",
          "M=https://linear.app/acme/issue/",
          "X=javascript:alert({key})",
          "Y=//evil.example/{key}",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

describe("segmentText", () => {
  it("leaves plain text as one piece", () => {
    expect(segmentText("Use pg-boss: it reuses our Postgres.", rules)).toEqual([
      { kind: "text", text: "Use pg-boss: it reuses our Postgres." },
    ]);
  });

  it("links keys that have a rule and leaves the rest", () => {
    expect(segmentText("See M-12, OPS-5 and UTF-8.", rules)).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "M-12", href: "https://linear.app/acme/issue/M-12" },
      { kind: "text", text: ", " },
      { kind: "link", text: "OPS-5", href: "/plugins/tasks/tasks/task/OPS-5" },
      { kind: "text", text: " and UTF-8." },
    ]);
    // No rules, no key links; and a key inside a longer word is not a key.
    expect(segmentText("See M-12", [])).toEqual([{ kind: "text", text: "See M-12" }]);
    expect(segmentText("FORM-12 and M-12-b", rules)).toEqual([
      { kind: "text", text: "FORM-12 and M-12-b" },
    ]);
  });

  it("links web pages and threads, keeping sentence punctuation out", () => {
    expect(segmentText("Read https://example.com/a?b=1. Then ask thr_abc12345.", rules)).toEqual([
      { kind: "text", text: "Read " },
      { kind: "link", text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { kind: "text", text: ". Then ask " },
      { kind: "link", text: "thr_abc12345", href: "/threads/thr_abc12345" },
      { kind: "text", text: "." },
    ]);
  });

  it("finds a file by its absolute path, with the line when given", () => {
    expect(segmentText("See /Users/claude/work/AGENTS.md:12, then /home/bb/notes.txt.", rules)).toEqual([
      { kind: "text", text: "See " },
      { kind: "file", text: "/Users/claude/work/AGENTS.md:12", path: "/Users/claude/work/AGENTS.md", line: 12 },
      { kind: "text", text: ", then " },
      { kind: "file", text: "/home/bb/notes.txt", path: "/home/bb/notes.txt", line: null },
      { kind: "text", text: "." },
    ]);
  });

  it("does not take a folder, a relative path, an app route or a fraction for a file", () => {
    for (const text of [
      "The folder /Users/claude/work/reports/ holds it",
      "In scripts/halt.py and src/app.ts",
      "Open /plugins/tasks/tasks and/or 24/7",
      "A URL path https://example.com/Users/claude/x.md",
    ]) {
      expect(segmentText(text, rules).filter((part) => part.kind === "file")).toEqual([]);
    }
  });
});

describe("file links", () => {
  it("round-trips a path and its line through a link target", () => {
    const href = fileHref("/Users/claude/My (old) notes/a b.md", 7);
    expect(href).not.toMatch(/[() ]/u);
    expect(parseFileHref(href)).toEqual({ path: "/Users/claude/My (old) notes/a b.md", line: 7 });
    expect(parseFileHref(fileHref("/tmp/x.log", null))).toEqual({ path: "/tmp/x.log", line: null });
  });

  it("recognises only its own links", () => {
    expect(parseFileHref("/plugins/tasks/tasks/task/OPS-5")).toBeNull();
    expect(parseFileHref("https://example.com")).toBeNull();
    expect(parseFileHref("/__todo-file__/%E0%A4%A")).toBeNull();
  });
});

describe("linkifyMarkdown", () => {
  it("links bare keys and threads", () => {
    expect(linkifyMarkdown("Linear M-12 (verification), task OPS-5, thread thr_abc12345.", rules)).toBe(
      "Linear [M-12](https://linear.app/acme/issue/M-12) (verification), task [OPS-5](/plugins/tasks/tasks/task/OPS-5), thread [thr_abc12345](/threads/thr_abc12345).",
    );
  });

  it("points a path at its file, whether bare, in code or already a link", () => {
    const target = fileHref("/Users/claude/work/AGENTS.md", null);
    expect(linkifyMarkdown("See /Users/claude/work/AGENTS.md.", rules)).toBe(
      `See [\`/Users/claude/work/AGENTS.md\`](${target}).`,
    );
    expect(linkifyMarkdown("See `/Users/claude/work/AGENTS.md:3`", rules)).toBe(
      `See [\`/Users/claude/work/AGENTS.md:3\`](${fileHref("/Users/claude/work/AGENTS.md", 3)})`,
    );
    expect(linkifyMarkdown("See [the rules](/Users/claude/work/AGENTS.md)", rules)).toBe(
      `See [the rules](${target})`,
    );
  });

  it("leaves code, existing links, images and folders as written", () => {
    for (const source of [
      "```\nM-12 in /Users/claude/work/AGENTS.md\n```",
      "Run `python3 /Users/claude/work/run.py apply`",
      "The key `M-12` in code",
      "[M-12 notes](https://example.com/M-12)",
      "![shot](/Users/claude/work/shot.png)",
      "<https://example.com/M-12>",
      "https://example.com/issue/M-12",
      "Folder `/Users/claude/work/reports/` and `scripts/halt.py`",
    ]) {
      expect(linkifyMarkdown(source, rules)).toBe(source);
    }
  });

  it("handles several references on one line and after a code block", () => {
    const source = "```ui\nCard(\"M-1\")\n```\n\nThen M-2 and M-3.";
    expect(linkifyMarkdown(source, rules)).toBe(
      "```ui\nCard(\"M-1\")\n```\n\nThen [M-2](https://linear.app/acme/issue/M-2) and [M-3](https://linear.app/acme/issue/M-3).",
    );
  });
});
