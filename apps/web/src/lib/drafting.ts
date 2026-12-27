import type { CoverageLevel, InterviewState } from "@jangka/shared/assistant";
import type { Completeness, Section } from "@jangka/shared/document";
import type { DraftProgress } from "./use-assistant";

type RailSection = Pick<
  Section,
  "key" | "title" | "required" | "completeness" | "completenessNote" | "cutOff" | "retired"
>;

/** The interview covers the document's content area until there is something to read. */
export type Phase = "interview" | "document";

export type DraftPlan = {
  /** Empty sections the conversation covers: exactly what a draft writes. */
  ready: string[];
  /** Required empty sections it doesn't cover yet. */
  missingRequired: number;
};

function coverageLookup(state: InterviewState | null) {
  const byKey = new Map(state?.sections.map((s) => [s.key, s]));
  return (key: string): { coverage: CoverageLevel; note: string } =>
    byKey.get(key) ?? { coverage: "missing", note: "" };
}

export function draftPlan(sections: RailSection[], state: InterviewState | null): DraftPlan {
  const coverageOf = coverageLookup(state);
  const empty = sections.filter((s) => !s.retired && s.completeness === "empty");
  const ready = empty.filter((s) => coverageOf(s.key).coverage !== "missing");
  const missing = empty.filter((s) => s.required && coverageOf(s.key).coverage === "missing");

  return { ready: ready.map((s) => s.key), missingRequired: missing.length };
}

/** Starts a question about a section, unless the composer already holds the user's own words. */
export function askAboutText(typed: string, title: string): string {
  const untouched = typed.trim() === "" || /^About [^:]+:\s*$/.test(typed);
  return untouched ? `About ${title}: ` : typed;
}

export function draftLabel(count: number): string {
  return `Draft ${count} section${count === 1 ? "" : "s"}`;
}

/** The composer has one primary button: Draft when it is the next step, otherwise Send. */
export function primaryAction(plan: DraftPlan, typed: string): "draft" | "send" {
  const draftIsNext = plan.ready.length > 0 && plan.missingRequired === 0;
  return draftIsNext && typed.trim() === "" ? "draft" : "send";
}

export type RailMark = Completeness | "drafting" | "queued";
export type RailRow = { key: string; title: string; mark: RailMark; note: string };

const markOfCoverage: Record<CoverageLevel, Completeness> = {
  covered: "complete",
  partial: "partial",
  missing: "empty",
};

const needs = (note: string) => (note ? `Needs: ${note}` : "");

export function railRows(
  sections: RailSection[],
  state: InterviewState | null,
  phase: Phase,
  draft: DraftProgress | null,
): RailRow[] {
  const coverageOf = coverageLookup(state);

  function gapNote(section: RailSection): string {
    if (!state) return "";
    const { coverage, note } = coverageOf(section.key);
    if (coverage === "covered") return "";
    if (coverage === "missing" && !section.required) return "Optional, not covered";
    return needs(note);
  }

  return sections.map((section) => {
    const { key, title, completeness } = section;
    const pending = draft?.targets.includes(key) && !draft.finished.includes(key);

    if (section.retired) return { key, title, mark: completeness, note: "Removed from template" };
    if (pending && draft?.current === key) {
      return { key, title, mark: "drafting", note: "Drafting…" };
    }
    if (pending) return { key, title, mark: "queued", note: "" };
    if (phase === "interview") {
      const mark = markOfCoverage[coverageOf(key).coverage];
      return { key, title, mark, note: gapNote(section) };
    }
    if (completeness === "empty") return { key, title, mark: "empty", note: gapNote(section) };
    if (section.cutOff) return { key, title, mark: "partial", note: "Incomplete" };
    return {
      key,
      title,
      mark: completeness,
      note: completeness === "partial" ? needs(section.completenessNote) : "",
    };
  });
}

export function writtenCount(values: Completeness[]): number {
  return values.filter((completeness) => completeness !== "empty").length;
}

export function draftPosition(draft: DraftProgress): string {
  const { finished, targets } = draft;
  return `${Math.min(finished.length + 1, targets.length)} of ${targets.length}`;
}

export function railHeading(
  sections: RailSection[],
  state: InterviewState | null,
  phase: Phase,
  draft: DraftProgress | null,
): string {
  if (draft) return `Drafting ${draftPosition(draft)}`;

  const current = sections.filter((s) => !s.retired);
  if (phase === "document") {
    return `${writtenCount(current.map((s) => s.completeness))} of ${current.length} written`;
  }

  const coverageOf = coverageLookup(state);
  const ready = current.filter((s) => coverageOf(s.key).coverage !== "missing").length;
  return `${ready} of ${current.length} ready to draft`;
}
