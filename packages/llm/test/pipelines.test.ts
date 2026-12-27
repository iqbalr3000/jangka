import { builtinTemplates } from "@jangka/templates";
import { describe, expect, it } from "vitest";
import { fakeRequirementTable, sampleFromSchema } from "../src/adapters/fake";
import { createProvider, fakeResponses, type LLMProvider } from "../src/index";
import {
  assessCoverage,
  checkSection,
  coverageSchema,
  type DocumentContext,
  draftSection,
  fitBudget,
  fixDiagram,
  interview,
  reviseSection,
  toTurns,
} from "../src/pipelines/index";
import { jsonSchemaOf } from "../src/structured";
import { collect } from "../src/testing";

const template = builtinTemplates[0];
if (!template) throw new Error("PRD template missing");

const doc: DocumentContext = {
  template,
  title: "Refunds",
  sections: template.sections.map((s) => ({ key: s.key, title: s.title, markdown: "" })),
};
const fake = createProvider({ kind: "fake", apiKey: "" });

/** Records the requests a pipeline makes, answering like the fake. */
function recording(): { provider: LLMProvider; system: string[]; messages: string[] } {
  const system: string[] = [];
  const messages: string[] = [];
  return {
    system,
    messages,
    provider: {
      ...fake,
      streamText(req, signal) {
        system.push(req.system ?? "");
        messages.push(req.messages.map((m) => `${m.role}:${m.content}`).join("|"));
        return fake.streamText(req, signal);
      },
      generateObject(req, schema, signal) {
        system.push(req.system ?? "");
        messages.push(req.messages.map((m) => `${m.role}:${m.content}`).join("|"));
        return fake.generateObject(req, schema, signal);
      },
    },
  };
}

describe("coverage", () => {
  it("builds the schema from template keys and normalizes the result", async () => {
    const keys = Object.keys(
      (jsonSchemaOf(coverageSchema(template)).properties as { coverage: { properties: object } })
        .coverage.properties,
    );
    expect(keys).toEqual(template.sections.map((s) => s.key));

    fakeResponses({
      coverage: Object.fromEntries(template.sections.map((s) => [s.key, "missing"])),
      notes: Object.fromEntries(template.sections.map((s) => [s.key, ""])),
      openQuestions: ["Who requests refunds?"],
      readyToDraft: true,
    });
    const state = await assessCoverage(
      { provider: fake, model: "fake-small" },
      { doc, transcript: [] },
    );
    expect(state.sections).toHaveLength(12);
    expect(state.sections[0]).toEqual({ key: "overview", coverage: "missing", note: "" });
    // Recomputed from the template, not trusted from the model.
    expect(state.readyToDraft).toBe(false);
  });

  it("the fake's schema sample reads as fully covered", async () => {
    const state = await assessCoverage(
      { provider: fake, model: "fake-small" },
      { doc, transcript: [] },
    );
    expect(state.sections.every((s) => s.coverage === "covered")).toBe(true);
    expect(state.readyToDraft).toBe(true);
    expect(sampleFromSchema({ type: "array", items: { type: "string" } })).toEqual(["Fake"]);
  });
});

describe("update suggestions", () => {
  const withContent: DocumentContext = {
    ...doc,
    sections: doc.sections.map((s) =>
      s.key === "goals" || s.key === "non_functional_requirements"
        ? { ...s, markdown: "Refunds within 5 days." }
        : s,
    ),
  };
  const coverageOnly = {
    coverage: Object.fromEntries(template.sections.map((s) => [s.key, "partial"])),
    notes: Object.fromEntries(template.sections.map((s) => [s.key, ""])),
    openQuestions: [],
    readyToDraft: true,
  };
  const suggestionKeys = (schema: ReturnType<typeof coverageSchema>) =>
    (
      jsonSchemaOf(schema).properties as {
        suggestions?: { items: { properties: { key: { enum: string[] } } } };
      }
    ).suggestions?.items.properties.key.enum;

  it("may only name sections with content, and has no field when none do", () => {
    expect(suggestionKeys(coverageSchema(template, ["goals"]))).toEqual(["goals"]);
    expect(suggestionKeys(coverageSchema(template))).toBeUndefined();
  });

  it("keeps known content sections only, once each, at most three", async () => {
    fakeResponses({
      ...coverageOnly,
      suggestions: [
        { key: "goals", reason: "Refunds now within 3 days" },
        { key: "goals", reason: "Duplicate" },
        { key: "non_functional_requirements", reason: "3-day SLA" },
      ],
    });
    const state = await assessCoverage(
      { provider: fake, model: "m" },
      { doc: withContent, transcript: [], suggest: true },
    );
    expect(state.suggestions).toEqual([
      { key: "goals", reason: "Refunds now within 3 days" },
      { key: "non_functional_requirements", reason: "3-day SLA" },
    ]);
  });

  it("asks for suggestions only when told to", async () => {
    const rec = recording();
    const state = await assessCoverage(
      { provider: rec.provider, model: "m" },
      { doc: withContent, transcript: [] },
    );
    expect(state.suggestions).toEqual([]);
    expect(rec.system[0]).not.toContain("In suggestions");

    await assessCoverage(
      { provider: rec.provider, model: "m" },
      { doc: withContent, transcript: [], suggest: true },
    );
    expect(rec.system[1]).toContain("Use only facts the user stated");
  });

  it("an update from the conversation sends the transcript and the facts-only rule", async () => {
    const rec = recording();
    const section = template.sections.find((s) => s.key === "goals");
    if (!section) throw new Error("goals missing");
    await collect(
      reviseSection(
        { provider: rec.provider, model: "m" },
        {
          doc: withContent,
          section,
          current: "Refunds within 5 days.",
          instruction: "Update with: refunds now within 3 days",
          transcript: [{ role: "user", content: "Refunds must now finish in 3 days" }],
        },
      ),
    );
    expect(rec.messages[0]).toContain("Refunds must now finish in 3 days");
    expect(rec.messages[0]).toContain("Instruction: Update with: refunds now within 3 days");
    expect(rec.system[0]).toContain("Apply only facts the user stated");
  });
});

describe("prompts", () => {
  it("interview asks for at most 3 questions and forbids drafting and invention", async () => {
    const rec = recording();
    await collect(
      interview(
        { provider: rec.provider, model: "m" },
        { doc, transcript: [{ role: "user", content: "Refunds are slow" }] },
      ),
    );
    expect(rec.system[0]).toContain("at most 3 focused questions");
    expect(rec.system[0]).toContain("Do not draft");
    expect(rec.system[0]).toContain("Never invent");
  });

  it("interview gives the model the template's interview questions", async () => {
    const rec = recording();

    await collect(interview({ provider: rec.provider, model: "m" }, { doc, transcript: [] }));

    const hints = template.sections.flatMap((s) => s.interviewHints);
    expect(hints.length).toBeGreaterThan(0);
    for (const hint of hints) expect(rec.system[0]).toContain(hint);
  });

  it("interview replies in the user's language", async () => {
    const rec = recording();

    await collect(interview({ provider: rec.provider, model: "m" }, { doc, transcript: [] }));

    expect(rec.system[0]).toContain("Reply in the language the user writes in");
  });

  it("drafts in the user's language but keeps the indexed table headers", async () => {
    const rec = recording();
    const section = template.sections.find((s) => s.key === "functional_requirements");
    if (!section) throw new Error("functional_requirements missing");

    await collect(
      draftSection(
        { provider: rec.provider, model: "m" },
        { doc, transcript: [], section, note: "" },
      ),
    );

    expect(rec.system[0]).toContain("Write in the language the user writes in");
    expect(rec.system[0]).toContain("Keep requirement codes, priorities and table headers");
  });

  it("draft includes the section guidance, the diagram rule and the transcript", async () => {
    const rec = recording();
    const section = template.sections.find((s) => s.key === "user_flow");
    if (!section) throw new Error("user_flow missing");
    const events = await collect(
      draftSection(
        { provider: rec.provider, model: "m" },
        {
          doc,
          transcript: [{ role: "user", content: "Customers tap Refund" }],
          section,
          note: "no decision points",
        },
      ),
    );
    expect(events.at(-1)?.type).toBe("done");
    expect(rec.system[0]).toContain(section.guidance);
    expect(rec.system[0]).toContain("```mermaid");
    expect(rec.messages[0]).toContain("Customers tap Refund");
    expect(rec.messages[0]).toContain("no decision points");
  });

  it("includes the source document and its citable codes only when given", async () => {
    const rec = recording();
    const section = template.sections.find((s) => s.key === "functional_requirements");
    if (!section) throw new Error("functional_requirements missing");
    const withSource: DocumentContext = {
      ...doc,
      source: {
        docType: "brd",
        title: "Refund BRD",
        markdown: "Customers lose trust when refunds take 7 days.",
        requirements: [{ code: "BR-001", text: "Refunds within 24 hours" }],
      },
    };
    await collect(
      draftSection(
        { provider: rec.provider, model: "m" },
        { doc: withSource, transcript: [], section, note: "" },
      ),
    );
    await collect(
      draftSection(
        { provider: rec.provider, model: "m" },
        { doc, transcript: [], section, note: "" },
      ),
    );
    expect(rec.system[0]).toContain('Source BRD "Refund BRD"');
    expect(rec.system[0]).toContain("refunds take 7 days");
    expect(rec.system[0]).toContain("only codes you may cite");
    expect(rec.system[0]).toContain("- BR-001: Refunds within 24 hours");
    expect(rec.system[1]).not.toContain("Source BRD");
  });

  it("checkSection returns a validated completeness", async () => {
    const section = template.sections[0];
    if (!section) throw new Error("section missing");
    await expect(
      checkSection({ provider: fake, model: "m" }, { section, markdown: "Text" }),
    ).resolves.toEqual({ completeness: "complete", note: "Fake" });
  });
});

describe("toTurns", () => {
  it("merges consecutive roles and starts with the user", () => {
    expect(
      toTurns([
        { role: "assistant", content: "Drafted 3 sections." },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
        { role: "assistant", content: "c" },
        { role: "assistant", content: " " },
      ]),
    ).toEqual([
      { role: "user", content: "a\n\nb" },
      { role: "assistant", content: "c" },
    ]);
  });
});

describe("fitBudget", () => {
  it("clips the source markdown last and keeps its requirement list", () => {
    const requirements = [{ code: "BR-001", text: "Refunds within 24 hours" }];
    const big: DocumentContext = {
      ...doc,
      source: { docType: "brd", title: "BRD", markdown: "z".repeat(40_000), requirements },
    };
    const fitted = fitBudget({ doc: big, transcript: [] }, 10_000);
    expect(fitted.doc.source?.markdown).toContain("(truncated)");
    expect(fitted.doc.source?.requirements).toEqual(requirements);
  });

  const turn = (i: number) => ({
    role: i % 2 ? ("assistant" as const) : ("user" as const),
    content: `${i} ${"x".repeat(4000)}`,
  });

  it("keeps everything when it fits", () => {
    const transcript = [turn(0), turn(1)];
    expect(fitBudget({ doc, transcript }).transcript).toEqual(transcript);
  });

  it("drops the oldest turns but keeps the first message", () => {
    const transcript = Array.from({ length: 10 }, (_, i) => turn(i));
    const fitted = fitBudget({ doc, transcript }, 10_000);
    expect(fitted.transcript[0]).toEqual(transcript[0]);
    expect(fitted.transcript.at(-1)).toEqual(transcript.at(-1));
    expect(fitted.transcript.length).toBeLessThan(10);
  });

  it("clips sections other than the focus when turns alone aren't enough", () => {
    const big = {
      ...doc,
      sections: doc.sections.map((s) => ({ ...s, markdown: "y".repeat(20_000) })),
    };
    const fitted = fitBudget({ doc: big, transcript: [turn(0)], focusKey: "goals" }, 20_000);
    expect(fitted.doc.sections.find((s) => s.key === "goals")?.markdown).toHaveLength(20_000);
    expect(fitted.doc.sections.find((s) => s.key === "overview")?.markdown).toContain(
      "(truncated)",
    );
  });
});

describe("fixDiagram", () => {
  it("sends the source and the renderer error, and strips a code fence", async () => {
    const rec = recording();
    fakeResponses({ source: "```mermaid\nflowchart TD\n  A --> B\n```" });
    const fixed = await fixDiagram(
      { provider: rec.provider, model: "fake-small" },
      {
        source: "flowchart TD\n  A -->",
        error: "Parse error on line 2",
        expectsDiagram: "flowchart",
      },
    );
    expect(fixed).toBe("flowchart TD\n  A --> B");
    expect(rec.system[0]).toContain("expected type: flowchart");
    expect(rec.messages[0]).toContain("Parse error on line 2");
  });

  it("retries when the output is invalid, then gives up", async () => {
    fakeResponses({ source: "" }, { source: "" }, { source: "" });
    await expect(
      fixDiagram({ provider: fake, model: "fake-small" }, { source: "x", error: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_output" });
  });
});

describe("fake requirement drafts", () => {
  const prd = builtinTemplates.find((t) => t.docType === "prd" && t.version === 2);
  if (!prd) throw new Error("PRD v2 missing");
  const prdDoc: DocumentContext = {
    template: prd,
    title: "Refunds",
    sections: prd.sections.map((s) => ({ key: s.key, title: s.title, markdown: "" })),
    source: {
      docType: "brd",
      title: "BRD",
      markdown: "",
      requirements: [{ code: "BR-001", text: "Refunds within 24 hours" }],
    },
  };

  it("drafts a requirement section as a table citing the source", async () => {
    const section = prd.sections.find((s) => s.key === "functional_requirements");
    if (!section) throw new Error("functional_requirements missing");
    const events = await collect(
      draftSection(
        { provider: fake, model: "m" },
        { doc: prdDoc, transcript: [], section, note: "" },
      ),
    );
    const text = events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(text).toContain("| ID | Requirement | Priority | Upstream |");
    expect(text).toContain("| FR-001 | Fake requirement one | Must | BR-001 |");
  });

  it("keeps the table rule when a custom template rewrote the guidance", async () => {
    const custom = {
      ...prd,
      sections: prd.sections.map((s) =>
        s.key === "functional_requirements" ? { ...s, guidance: "List what it must do." } : s,
      ),
    };
    const section = custom.sections.find((s) => s.key === "functional_requirements");
    if (!section) throw new Error("functional_requirements missing");
    const rec = recording();
    const events = await collect(
      draftSection(
        { provider: rec.provider, model: "m" },
        { doc: { ...prdDoc, template: custom }, transcript: [], section, note: "" },
      ),
    );
    expect(rec.system[0]).toContain("Requirement table:");
    expect(rec.system[0]).toContain("ID | Requirement | Priority | Upstream");
    const text = events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(text).toContain("| FR-001 |");
  });

  it("drafts other sections as plain replies", () => {
    expect(
      fakeRequirementTable('Write the "Overview" section. Guidance: Two sentences.'),
    ).toBeNull();
  });
});
