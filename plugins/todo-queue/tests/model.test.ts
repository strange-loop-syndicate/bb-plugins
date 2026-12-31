import {
  BREVITY_PRESETS,
  applyPatch,
  charLength,
  deliveredTodoId,
  excerptReply,
  normalizeDraft,
  previewLine,
  replyMarker,
  replyTargets,
  stripDirectives,
  stripReplyMarkers,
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
        questions: [
          {
            ask: null,
            options: [
              { label: "pg-boss", detail: "Runs on the existing database" },
              { label: "BullMQ", detail: "Needs a Redis instance" },
            ],
            recommended: 1,
          },
        ],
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
      const question = result.ok ? result.todo.questions[0] : undefined;
      return question === undefined
        ? null
        : {
            labels: question.options.map((o) => o.label),
            pick: question.recommended,
          };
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
    expect(result.ok && result.todo.questions).toEqual([
      { ask: null, options: [], recommended: null },
    ]);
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

describe("several questions in one todo", () => {
  const launch: TodoDraft = {
    type: "decide",
    title: "Pricing page launch",
    recommendation: "Ship Pro first, next Tuesday.",
    questions: [
      {
        ask: "Which plan goes live first?",
        options: [{ label: "Pro", detail: "Most signups" }, { label: "Basic" }],
        recommended: 1,
      },
      {
        ask: "When do we ship?",
        options: [{ label: "Tuesday" }, { label: "After the audit" }],
        recommended: 2,
      },
    ],
  };

  it("stores each question with its own options and recommended one", () => {
    const result = normalizeDraft(launch, policy);
    expect(result.ok && result.todo.questions).toEqual([
      {
        ask: "Which plan goes live first?",
        options: [
          { label: "Pro", detail: "Most signups" },
          { label: "Basic", detail: null },
        ],
        recommended: 1,
      },
      {
        ask: "When do we ship?",
        options: [
          { label: "Tuesday", detail: null },
          { label: "After the audit", detail: null },
        ],
        recommended: 2,
      },
    ]);
  });

  it("lets a question in an ask have no options, for a free-text answer", () => {
    const result = normalizeDraft(
      {
        type: "ask",
        title: "Staging setup",
        recommendation: "Mirror production.",
        questions: [
          { ask: "Which domain?" },
          {
            ask: "Which region?",
            options: [{ label: "eu-west-1" }, { label: "us-east-1" }],
            recommended: 1,
          },
        ],
      },
      policy,
    );
    expect(result.ok && result.todo.questions[0]).toEqual({
      ask: "Which domain?",
      options: [],
      recommended: null,
    });
  });

  it("refuses questions together with top-level options", () => {
    expect(
      problemsOf({ ...launch, options: [{ label: "A" }, { label: "B" }], recommended: 1 }),
    ).toEqual([
      "give either questions or options, not both: with questions, each question carries its own options and recommended.",
    ]);
  });

  it("names the question and the field that breaks a rule", () => {
    expect(
      problemsOf({
        ...launch,
        questions: [
          { ask: "Which plan goes live first?", options: [{ label: "Pro" }, { label: "Basic" }] },
          { ask: "q".repeat(81), options: [{ label: "Tuesday" }], recommended: 1 },
          { ask: " ", options: [{ label: "Yes" }, { label: "Other" }], recommended: 3 },
        ],
      }),
    ).toEqual([
      "questions[1].recommended is required: give the 1-based position of the option you recommend.",
      "questions[2].ask is 81 characters; the limit is 80.",
      "questions[2] needs at least 2 options in a decide todo.",
      "questions[3].ask is empty.",
      'questions[3].options[2] "Other" is a catch-all. Remove it: the user can always type a free-text answer.',
      "questions[3].recommended is 3; it must be between 1 and 2.",
    ]);
  });

  it("refuses a lone option outside a decide, where free text is the alternative", () => {
    expect(
      problemsOf({
        type: "ask",
        title: "Staging setup",
        recommendation: "Mirror production.",
        questions: [
          { ask: "Which domain?", options: [{ label: "staging.example.com" }], recommended: 1 },
        ],
      }),
    ).toEqual([
      "questions[1] has 1 option; give at least 2, or none for a free-text answer.",
    ]);
  });

  it("caps the number of questions and refuses repeats and an empty list", () => {
    const question = (ask: string) => ({
      ask,
      options: [{ label: "Yes" }, { label: "No" }],
      recommended: 1,
    });
    expect(
      problemsOf({
        ...launch,
        questions: ["A?", "B?", "C?", "D?", "E?"].map(question),
      }),
    ).toEqual(["questions has 5 entries; the limit is 4. Keep a todo to one topic."]);
    expect(
      problemsOf({ ...launch, questions: [question("Ship it?"), question("ship it?")] }),
    ).toEqual(["questions repeat each other; each must ask something else."]);
    expect(problemsOf({ ...launch, questions: [] })).toEqual([
      "questions is empty: give at least one, or leave it out and use options.",
    ]);
  });
});

describe("applyPatch", () => {
  const stored = {
    type: "decide",
    priority: "normal",
    title: "Pick the queue backend",
    recommendation: "Use pg-boss.",
    points: ["No new infrastructure"],
    questions: [
      {
        ask: null,
        options: [
          { label: "pg-boss", detail: null },
          { label: "BullMQ", detail: "Needs Redis" },
        ],
        recommended: 1,
      },
    ],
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

  const several = {
    ...stored,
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
  } as Todo;

  it("keeps the questions a patch leaves out", () => {
    const draft = applyPatch(several, { note: "raised", priority: "urgent" });
    expect(draft.options).toBeUndefined();
    expect(draft.questions).toEqual([
      {
        ask: "Which plan goes live first?",
        options: [{ label: "Pro", detail: "Most signups" }, { label: "Basic" }],
        recommended: 1,
      },
      { ask: "Who announces it?", options: [] },
    ]);
    expect(problemsOf({ ...draft, type: "ask" })).toEqual([]);
  });

  it("replaces every question, or folds them into one with new options", () => {
    const replaced = applyPatch(several, {
      note: "one left",
      questions: [{ ask: "Who announces it?" }],
    });
    expect(replaced.questions).toEqual([{ ask: "Who announces it?" }]);

    const folded = applyPatch(several, {
      note: "settled the rest",
      options: [{ label: "Pro" }, { label: "Basic" }],
      recommended: 2,
    });
    expect(folded.questions).toBeUndefined();
    expect(folded.options).toEqual([{ label: "Pro" }, { label: "Basic" }]);
    expect(folded.recommended).toBe(2);
  });

  it("turns one titled question into several without keeping the old pick", () => {
    const draft = applyPatch(stored, {
      note: "split",
      questions: [
        { ask: "Which backend?", options: [{ label: "pg-boss" }, { label: "BullMQ" }], recommended: 1 },
        { ask: "Who runs it?" },
      ],
    });
    expect(draft.options).toBeUndefined();
    expect(draft.recommended).toBeUndefined();
    expect(problemsOf({ ...draft, type: "ask" })).toEqual([]);
  });
});

describe("excerptReply", () => {
  it("leaves out lines that only drive a chat widget", () => {
    const reply = 'The build is running.\n\n::shell-task{id="35"}\n\nI will report back.';
    expect(excerptReply(reply)).toBe("The build is running.\n\nI will report back.");
    expect(stripDirectives("  ::plan{id=\"a\"}  ")).toBe("");
    // A line that only mentions a directive is prose and stays.
    expect(stripDirectives('Use ::shell-task{id="3"} here')).toBe('Use ::shell-task{id="3"} here');
  });

  it("keeps a reply of a few thousand characters whole", () => {
    const reply = "word ".repeat(500).trim();
    expect(excerptReply(reply)).toBe(reply);
    expect(excerptReply("word ".repeat(700)).endsWith("…")).toBe(true);
  });

  it("keeps code blocks whole: ui, diagrams and any other language", () => {
    const ui = '```ui\nCard("Spacing", [Metric("Gap", "48 px")])\n```';
    const diagram = "```mermaid\nflowchart LR\n  A --> B\n```";
    const reply = `Updated the menus.\n\n${ui}\n\nThen:\n\n\`\`\`ts\nconst x = 1;\n\`\`\`\n\n${diagram}`;
    expect(excerptReply(reply)).toBe(reply);
    // No language, and one inside a list.
    const steps = "Add this:\n\n```\nalias a='ssh a'\n```\n\n- Then:\n  ```sh\n  a\n  ```\n\nDone.";
    expect(excerptReply(steps)).toBe(steps);
  });

  it("counts only the words toward the length cap, and cuts a huge block", () => {
    const ui = `\`\`\`ui\nCard("Data", [Text("${"x".repeat(2_500)}")])\n\`\`\``;
    const reply = `${"word ".repeat(100).trim()}\n\n${ui}\n\nDone.`;
    expect(excerptReply(reply)).toBe(reply);
    const huge = `\`\`\`ui\nText("${"x".repeat(9_000)}")\n\`\`\``;
    expect(excerptReply(`Look:\n\n${huge}`)).toBe("Look:\n\n[block]");
    // An unclosed block is cut: it would swallow the rest of the history entry.
    expect(excerptReply("Look:\n\n```ui\nCard(")).toBe("Look:\n\n[block]");
  });
});

describe("reply markers", () => {
  it("reads the todos a reply names on a line of its own", () => {
    expect(replyTargets(`Done.\n\n${replyMarker(13)}`)).toEqual([13]);
    expect(replyTargets("Done.\n[Reply to todo #3, #5]\n")).toEqual([3, 5]);
    expect(replyTargets("Done.\n  **[reply to todos 3 and 5]**  ")).toEqual([3, 5]);
    expect(replyTargets("Done.\n`[Reply to todo #3]`\n[Reply to todo #3]")).toEqual([3]);
  });

  it("reads the directive form, alone and mixed with the bracket form", () => {
    expect(replyMarker(13)).toBe('::todo-reply{id="13"}');
    expect(replyTargets('Done.\n\n::todo-reply{id="3,5"}')).toEqual([3, 5]);
    expect(replyTargets('Done.\n  ::todo-reply{ ids = "#7 and #2" }  ')).toEqual([7, 2]);
    expect(replyTargets('Done.\n::todo-reply{id="4"}\n[Reply to todo #4, #9]')).toEqual([4, 9]);
    expect(replyTargets('[Reply to todo #9]\n::todo-reply{id="4"}')).toEqual([9, 4]);
  });

  it("takes no directive from a sentence, a code block or another directive", () => {
    expect(replyTargets('Add ::todo-reply{id="3"} at the end.')).toEqual([]);
    expect(replyTargets('```\n::todo-reply{id="3"}\n```')).toEqual([]);
    expect(replyTargets('::shell-task{id="3"}')).toEqual([]);
    expect(replyTargets('::todo-reply{id="N"}')).toEqual([]);
  });

  it("takes no marker from a sentence, a code block or a template", () => {
    expect(replyTargets("End it with [Reply to todo #3] please.")).toEqual([]);
    expect(replyTargets("```\n[Reply to todo #3]\n```")).toEqual([]);
    expect(replyTargets("[Reply to todo #N]")).toEqual([]);
    expect(replyTargets("[Todo #3 answered]")).toEqual([]);
  });

  it("leaves the marker lines out of the saved reply", () => {
    expect(stripReplyMarkers("Done.\n\n[Reply to todo #3]")).toBe("Done.");
    expect(excerptReply("Done.\n\n[Reply to todo #3, #5]\n\nMore.")).toBe("Done.\n\nMore.");
    // A reply that is nothing but its marker says nothing.
    expect(excerptReply("[Reply to todo #3]")).toBe("");
    expect(stripReplyMarkers('Done.\n\n::todo-reply{id="3"}')).toBe("Done.");
    expect(excerptReply('Done.\n\n::todo-reply{id="3,5"}\n\nMore.')).toBe("Done.\n\nMore.");
  });

  it("reads which todo a delivered answer or note is about", () => {
    expect(deliveredTodoId('[Todo #12 answered] decide: "Pick"\nChoice: option 1')).toBe(12);
    expect(deliveredTodoId('[Todo #7 note] ask: "Cost?"')).toBe(7);
    expect(deliveredTodoId('[Todo #7 dismissed] ask: "Cost?"')).toBeNull();
    expect(deliveredTodoId("Please look at [Todo #7 note]")).toBeNull();
  });
});

describe("previewLine", () => {
  it("makes one plain line from an agent's Markdown", () => {
    expect(
      previewLine(
        "## Result\n\n**Benchmarks** are in: see [the report](https://example.com/r).\n\n- 2,100 jobs a second\n- `pg-boss` wins\n\n::shell-task{id=\"3\"}",
      ),
    ).toBe("Result Benchmarks are in: see the report. 2,100 jobs a second pg-boss wins");
  });

  it("leaves code blocks, images and reply markers out", () => {
    expect(previewLine("Run this:\n```sh\nnpm test\n```\nThen ![chart](a.png) done.")).toBe(
      "Run this: Then chart done.",
    );
    expect(previewLine('Done.\n\n::todo-reply{id="3"}')).toBe("Done.");
    expect(previewLine("> quoted _text_ and ~~old~~ words")).toBe("quoted text and old words");
  });

  it("keeps a table's cells as words", () => {
    expect(previewLine("| Lead | Model |\n| --- | --- |\n| Ops | Opus |")).toBe(
      "Lead Model Ops Opus",
    );
  });

  it("keeps plain words that only look like marks", () => {
    expect(previewLine("snake_case and a*b and 3 - 2")).toBe("snake_case and a*b and 3 - 2");
  });
});
