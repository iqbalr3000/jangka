import type { InterviewState } from "@jangka/shared/assistant";
import type { Section } from "@jangka/shared/document";
import { describe, expect, it } from "vitest";
import {
  askAboutText,
  draftLabel,
  draftPlan,
  primaryAction,
  railHeading,
  railRows,
} from "./drafting";

type Row = Parameters<typeof draftPlan>[0][number];

const section = (key: string, over: Partial<Row> = {}): Row => ({
  key,
  title: key,
  required: true,
  completeness: "empty" as Section["completeness"],
  completenessNote: "",
  cutOff: false,
  retired: false,
  ...over,
});

const state = (
  coverage: Record<string, [InterviewState["sections"][number]["coverage"], string?]>,
): InterviewState => ({
  sections: Object.entries(coverage).map(([key, [level, note = ""]]) => ({
    key,
    coverage: level,
    note,
  })),
  openQuestions: [],
  readyToDraft: false,
  suggestions: [],
});

describe("draftPlan", () => {
  it("drafts only empty sections the conversation covers", () => {
    const sections = [
      section("overview"),
      section("goals"),
      section("risks"),
      section("written", { completeness: "partial" }),
      section("old", { retired: true }),
    ];
    const coverage = state({
      overview: ["covered"],
      goals: ["partial"],
      risks: ["missing"],
      written: ["covered"],
      old: ["covered"],
    });

    expect(draftPlan(sections, coverage).ready).toEqual(["overview", "goals"]);
  });

  it("counts only required sections as missing", () => {
    const sections = [section("overview"), section("risks", { required: false })];
    const coverage = state({ overview: ["missing"], risks: ["missing"] });

    expect(draftPlan(sections, coverage).missingRequired).toBe(1);
  });

  it("has nothing ready before the first assessment", () => {
    expect(draftPlan([section("overview")], null)).toEqual({ ready: [], missingRequired: 1 });
  });
});

describe("askAboutText", () => {
  it("starts a question about the section", () => {
    expect(askAboutText("", "Goals")).toBe("About Goals: ");
  });

  it("switches an untouched question to another section", () => {
    expect(askAboutText("About Goals: ", "Risks & Mitigations")).toBe(
      "About Risks & Mitigations: ",
    );
  });

  it("never replaces what the user typed", () => {
    const notes = "Meeting notes: refunds take a week";
    expect(askAboutText(notes, "Goals")).toBe(notes);
    expect(askAboutText("About Goals: 24 hours", "Risks")).toBe("About Goals: 24 hours");
  });
});

describe("draftLabel", () => {
  it("says how many sections it writes", () => {
    expect(draftLabel(9)).toBe("Draft 9 sections");
    expect(draftLabel(1)).toBe("Draft 1 section");
  });
});

describe("primaryAction", () => {
  const complete = { ready: ["overview"], missingRequired: 0 };

  it("is Draft once nothing required is missing", () => {
    expect(primaryAction(complete, "")).toBe("draft");
  });

  it("stays Send while required sections are missing", () => {
    expect(primaryAction({ ready: ["overview"], missingRequired: 1 }, "")).toBe("send");
  });

  it("is Send while the user types", () => {
    expect(primaryAction(complete, "One more thing")).toBe("send");
  });

  it("is Send when there is nothing to draft", () => {
    expect(primaryAction({ ready: [], missingRequired: 0 }, "")).toBe("send");
  });
});

describe("railRows in the interview", () => {
  const notes = (sections: Row[], coverage: InterviewState | null) =>
    railRows(sections, coverage, "interview", null).map((row) => [row.mark, row.note]);

  it("says what each section still needs", () => {
    const sections = [
      section("overview"),
      section("stories"),
      section("goals"),
      section("risks", { required: false }),
    ];
    const coverage = state({
      overview: ["covered", "All set"],
      stories: ["partial", "Rejected refunds"],
      goals: ["missing", "A target"],
      risks: ["missing", "Known risks"],
    });

    expect(notes(sections, coverage)).toEqual([
      ["complete", ""],
      ["partial", "Needs: Rejected refunds"],
      ["empty", "Needs: A target"],
      ["empty", "Optional, not covered"],
    ]);
  });

  it("shows no notes before the first assessment", () => {
    expect(notes([section("overview"), section("risks", { required: false })], null)).toEqual([
      ["empty", ""],
      ["empty", ""],
    ]);
  });
});

describe("railRows in the document", () => {
  it("shows what a written section lacks, not what the interview lacked", () => {
    const sections = [
      section("goals", { completeness: "partial", completenessNote: "A deadline" }),
      section("overview", { completeness: "complete" }),
      section("flow", { completeness: "partial", cutOff: true }),
    ];
    const coverage = state({ goals: ["partial", "Old note"], overview: ["partial", "Old note"] });

    expect(railRows(sections, coverage, "document", null).map((row) => row.note)).toEqual([
      "Needs: A deadline",
      "",
      "Incomplete",
    ]);
  });

  it("marks the running and the queued sections of a draft", () => {
    const sections = [
      section("overview", { completeness: "complete" }),
      section("goals"),
      section("risks"),
      section("later"),
    ];
    const draft = {
      targets: ["overview", "goals", "risks"],
      current: "goals",
      finished: ["overview"],
    };

    expect(railRows(sections, null, "document", draft).map((row) => row.mark)).toEqual([
      "complete",
      "drafting",
      "queued",
      "empty",
    ]);
  });

  it("marks sections the template dropped", () => {
    const [row] = railRows(
      [section("old", { retired: true, completeness: "complete" })],
      null,
      "document",
      null,
    );
    expect(row?.note).toBe("Removed from template");
  });
});

describe("railHeading", () => {
  const sections = [
    section("overview", { completeness: "complete" }),
    section("goals"),
    section("old", { retired: true, completeness: "complete" }),
  ];

  it("counts what is ready during the interview", () => {
    const coverage = state({ overview: ["partial"], goals: ["missing"] });
    expect(railHeading(sections, coverage, "interview", null)).toBe("1 of 2 ready to draft");
  });

  it("counts what is written, without retired sections", () => {
    expect(railHeading(sections, null, "document", null)).toBe("1 of 2 written");
  });

  it("follows a running draft and never passes its total", () => {
    const draft = (finished: string[]) => ({ targets: ["a", "b"], current: null, finished });
    expect(railHeading(sections, null, "document", draft(["a"]))).toBe("Drafting 2 of 2");
    expect(railHeading(sections, null, "document", draft(["a", "b"]))).toBe("Drafting 2 of 2");
  });
});
