import { SNIPPET_END, SNIPPET_START } from "@jangka/shared/search";
import { describe, expect, it } from "vitest";
import { readableSnippet } from "../src/lib/snippet";

const marked = (word: string) => `${SNIPPET_START}${word}${SNIPPET_END}`;

describe("readableSnippet", () => {
  it("drops a table's header and rule, and separates cells", () => {
    const headline = `Requirement | Priority |\n| --- | --- | --- |\n| BR-001 | Customers can request a ${marked("refund")} | Must |`;

    expect(readableSnippet(headline)).toBe(
      `BR-001 · Customers can request a ${marked("refund")} · Must`,
    );
  });

  it("joins table rows without empty cells between them", () => {
    expect(readableSnippet("Must |  |\n| BR-002 | Low-risk requests")).toBe(
      "Must · BR-002 · Low-risk requests",
    );
  });

  it("turns diagram links into arrows", () => {
    const headline = `mermaid\nerDiagram\n  ${marked("REFUND")}_REQUEST ||--|{ REFUND_ITEM : contains`;

    expect(readableSnippet(headline)).toBe(`${marked("REFUND")}_REQUEST → REFUND_ITEM : contains`);
  });

  it("turns flowchart and sequence links into arrows, labels included", () => {
    expect(readableSnippet("Order --> Check{ok} -.-> Refund ==>|yes| Done")).toBe(
      "Order → Check{ok} → Refund → Done",
    );
    expect(readableSnippet("API->>Queue: enqueue Queue-->>API: ok")).toBe(
      "API → Queue: enqueue Queue → API: ok",
    );
  });

  it("leaves command flags and comparisons alone", () => {
    const command = "npm install --omit=dev --only production --output json, when a == b";

    expect(readableSnippet(command)).toBe(command);
  });

  it("leaves prose, hyphens and dashes alone", () => {
    const prose = `Self-service ${marked("refunds")} take 5-7 days - today.`;

    expect(readableSnippet(prose)).toBe(prose);
  });
});
