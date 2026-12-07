import {
  BREVITY_PRESETS,
  applyPatch,
  charLength,
  normalizeDraft,
  type Todo,
  type TodoDraft,
  type TodoPolicy,
} from "../shared/model";

const policy: TodoPolicy = {
  limits: BREVITY_PRESETS.standard,
  allowDetails: true,
};

const decide: TodoDraft = {
  type: "decide",
  title: "Pick the queue backend",
  recommendation: "Use pg-boss: it reuses our Postgres.",
  points: ["No new infrastructure", "2k jobs/s is enough"],
  options: [
    { label: "pg-boss", detail: "Runs on the existing database" },
    { label: "BullMQ", detail: "Needs a Redis instance" },
  ],
  recommended: 1,
};

function problemsOf(draft: TodoDraft, withPolicy = policy): string[] {
  const result = normalizeDraft(draft, withPolicy);
  return result.ok ? [] : result.problems;
}

describe("normalizeDraft", () => {
  it("accepts a well-formed decide todo and defaults the priority", () => {
    const result = normalizeDraft(decide, policy);
    expect(result).toEqual({
      ok: true,
      todo: {
        type: "decide",
        priority: "normal",
        title: "Pick the queue backend",
        recommendation: "Use pg-boss: it reuses our Postgres.",
        points: ["No new infrastructure", "2k jobs/s is enough"],
        options: [
          { label: "pg-boss", detail: "Runs on the existing database" },
          { label: "BullMQ", detail: "Needs a Redis instance" },
        ],
        recommended: 1,
        details: null,
      },
    });
  });

  it("collapses line breaks so a one-line field stays one line", () => {
    const result = normalizeDraft(
      { ...decide, title: "Pick the\n  queue   backend " },
      policy,
    );
    expect(result.ok && result.todo.title).toBe("Pick the queue backend");
  });

  it("reports every overage at once, with the length and the limit", () => {
    const problems = problemsOf({
      ...decide,
      title: "x".repeat(81),
      recommendation: "y".repeat(161),
      points: ["z".repeat(121)],
    });
    expect(problems).toEqual([
      "title is 81 characters; the limit is 80.",
      "recommendation is 161 characters; the limit is 160.",
      "points[1] is 121 characters; the limit is 120.",
    ]);
  });

  it("applies the tighter preset when the user asks for brevity", () => {
    const tight: TodoPolicy = { limits: BREVITY_PRESETS.tight, allowDetails: true };
    expect(problemsOf({ ...decide, title: "x".repeat(61) }, tight)).toEqual([
      "title is 61 characters; the limit is 60.",
    ]);
    expect(problemsOf({ ...decide, title: "x".repeat(61) })).toEqual([]);
  });

  it("counts an emoji as one character", () => {
    expect(charLength("👍👍")).toBe(2);
  });

  it("requires a recommendation except on an fyi", () => {
    const { recommendation: _dropped, ...withoutRecommendation } = decide;
    expect(problemsOf(withoutRecommendation)).toEqual([
      "recommendation is required for a decide todo: state the answer you recommend in one sentence.",
    ]);
    expect(problemsOf({ type: "fyi", title: "Deploy finished" })).toEqual([]);
  });

  it("requires two options and a recommended one for a decide", () => {
    expect(
      problemsOf({ ...decide, options: [{ label: "pg-boss" }], recommended: 1 }),
    ).toEqual(["a decide todo needs at least 2 options."]);
    const { recommended: _dropped, ...withoutRecommended } = decide;
    expect(problemsOf(withoutRecommended)).toEqual([
      "recommended is required: give the 1-based position of the option you recommend.",
    ]);
    expect(problemsOf({ ...decide, recommended: 3 })).toEqual([
      "recommended is 3; it must be between 1 and 2.",
    ]);
  });

  it("caps points and options", () => {
    const problems = problemsOf({
      ...decide,
      points: ["a", "b", "c", "d"],
      options: ["a", "b", "c", "d", "e", "f"].map((label) => ({ label })),
    });
    expect(problems).toEqual([
      "points has 4 entries; the limit is 3. Merge overlapping points.",
      "options has 6 entries; the limit is 5.",
    ]);
  });

  it("rejects options that are not mutually exclusive", () => {
    expect(
      problemsOf({
        ...decide,
        options: [{ label: "pg-boss" }, { label: "PG-Boss" }],
      }),
    ).toEqual(["options repeat a label; options must be mutually exclusive."]);
  });

  it("rejects a catch-all option, since free text is always available", () => {
    const problems = problemsOf({
      ...decide,
      options: [{ label: "pg-boss" }, { label: "Other" }],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('options[2] "Other" is a catch-all');
  });

  it("supplies the standard options for approve, review, do and fyi", () => {
    const labels = (type: TodoDraft["type"]) => {
      const result = normalizeDraft(
        { type, title: "Do it", recommendation: "Yes." },
        policy,
      );
      return result.ok
        ? { labels: result.todo.options.map((o) => o.label), pick: result.todo.recommended }
        : null;
    };
    expect(labels("approve")).toEqual({ labels: ["Approve", "Reject"], pick: 1 });
    expect(labels("review")).toEqual({
      labels: ["Looks good", "Needs changes"],
      pick: 1,
    });
    expect(labels("do")).toEqual({ labels: ["Done", "Won't do"], pick: 1 });
    expect(labels("fyi")).toEqual({ labels: ["Acknowledge"], pick: 1 });
  });

  it("lets an ask have no options, so the answer is free text", () => {
    const result = normalizeDraft(
      {
        type: "ask",
        title: "Name the staging domain",
        recommendation: "staging.example.com matches the prod pattern.",
      },
      policy,
    );
    expect(result.ok && result.todo.options).toEqual([]);
    expect(result.ok && result.todo.recommended).toBeNull();
  });

  it("enforces the details limit and the details switch", () => {
    expect(problemsOf({ ...decide, details: "d".repeat(1501) })).toEqual([
      "details is 1501 characters; the limit is 1500.",
    ]);
    expect(
      problemsOf({ ...decide, details: "A diagram" }, { ...policy, allowDetails: false }),
    ).toEqual(["details is turned off in this plugin's settings; remove it."]);
  });
});

describe("applyPatch", () => {
  const stored = {
    type: "decide",
    priority: "normal",
    title: "Pick the queue backend",
    recommendation: "Use pg-boss.",
    points: ["No new infrastructure"],
    options: [
      { label: "pg-boss", detail: null },
      { label: "BullMQ", detail: "Needs Redis" },
    ],
    recommended: 1,
    details: "Old details",
  } as Todo;

  it("keeps every field the patch leaves out", () => {
    expect(applyPatch(stored, { note: "raised", priority: "high" })).toEqual({
      type: "decide",
      priority: "high",
      title: "Pick the queue backend",
      recommendation: "Use pg-boss.",
      points: ["No new infrastructure"],
      options: [{ label: "pg-boss" }, { label: "BullMQ", detail: "Needs Redis" }],
      recommended: 1,
      details: "Old details",
    });
  });

  it("drops the stored pick when the options are replaced", () => {
    const draft = applyPatch(stored, {
      note: "new option",
      options: [{ label: "SQS" }, { label: "pg-boss" }],
    });
    expect(draft.recommended).toBeUndefined();
    expect(problemsOf(draft)).toEqual([
      "recommended is required: give the 1-based position of the option you recommend.",
    ]);
  });

  it("clears details with an empty string", () => {
    const result = normalizeDraft(
      applyPatch(stored, { note: "trim", details: "" }),
      policy,
    );
    expect(result.ok && result.todo.details).toBeNull();
  });
});
