import {
  requirementTableRule,
  type TemplateDefinition,
  type TemplateSection,
} from "@jangka/templates";

export type SectionContext = {
  key: string;
  title: string;
  /** Current content as markdown; "" when empty. */
  markdown: string;
};

export type Turn = { role: "user" | "assistant"; content: string };

/** The document this one is generated from; only present when the requester can view it. */
export type SourceContext = {
  docType: "brd" | "prd" | "tsd";
  title: string;
  markdown: string;
  requirements: { code: string; text: string }[];
};

/** A section of another document the requesting user can view (chat retrieval). */
export type RelatedSection = {
  title: string;
  docType: "brd" | "prd" | "tsd";
  sectionTitle: string;
  markdown: string;
};

export type DocumentContext = {
  template: TemplateDefinition;
  title: string;
  sections: SectionContext[];
  source?: SourceContext;
  related?: RelatedSection[];
};

const NEVER_INVENT =
  "Never invent facts, numbers, names or requirements. Write only what the conversation and the existing document support. If something is unknown, leave it out.";

function sectionList(template: TemplateDefinition): string {
  return template.sections
    .map(
      (s) =>
        `- ${s.title} (key: ${s.key}${s.required ? ", required" : ""}${s.expectsDiagram ? `, diagram: ${s.expectsDiagram}` : ""}): ${s.guidance}`,
    )
    .join("\n");
}

function currentDocument(sections: SectionContext[]): string {
  return sections
    .map((s) => `## ${s.title}\n${s.markdown.trim() ? s.markdown.trim() : "(empty)"}`)
    .join("\n\n");
}

function sourceDocument(source: SourceContext): string {
  const requirements = source.requirements.length
    ? source.requirements.map((r) => `- ${r.code}: ${r.text}`).join("\n")
    : "(none)";
  return [
    `Source ${source.docType.toUpperCase()} "${source.title}" (this document is derived from it; treat it as information the user gave you):\n${source.markdown.trim() || "(empty)"}`,
    `Requirements in the source. These are the only codes you may cite in an Upstream column:\n${requirements}`,
  ].join("\n\n");
}

function relatedDocuments(related: RelatedSection[]): string {
  const parts = related.map(
    (r) =>
      `### ${r.docType.toUpperCase()} "${r.title}" › ${r.sectionTitle}\n${r.markdown.trim() || "(empty)"}`,
  );
  return `Related documents the user can view (use them only if relevant, and name the document when you do):\n${parts.join("\n\n")}`;
}

function base(doc: DocumentContext): string {
  return [
    `You help a product team write a ${doc.template.docType.toUpperCase()} (${doc.template.name}) titled "${doc.title}".`,
    `Template sections:\n${sectionList(doc.template)}`,
    doc.source ? sourceDocument(doc.source) : "",
    doc.related?.length ? relatedDocuments(doc.related) : "",
    `Current document:\n${currentDocument(doc.sections)}`,
    NEVER_INVENT,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const WRITING_LANGUAGE = [
  "Write in the language the user writes in; without a conversation, use the language of the existing document or its source.",
  "Keep requirement codes, priorities and table headers exactly as given, in English.",
].join(" ");

function interviewQuestions(template: TemplateDefinition): string {
  const lines = template.sections
    .filter((s) => s.interviewHints.length > 0)
    .map((s) => `- ${s.title}: ${s.interviewHints.join(" ")}`);
  if (lines.length === 0) return "";

  return `Questions worth covering (adapt them to what the user already said):\n${lines.join("\n")}`;
}

export function interviewSystem(doc: DocumentContext): string {
  return [
    base(doc),
    interviewQuestions(doc.template),
    [
      "You are interviewing the user to gather what the document needs. Do not draft the document.",
      "Ask at most 3 focused questions per reply, about the sections with the least information first.",
      "Acknowledge briefly what you learned. Keep replies short and plain; no headings.",
      "Reply in the language the user writes in.",
    ].join(" "),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function coverageSystem(doc: DocumentContext, suggest = false): string {
  return [
    base(doc),
    [
      "Assess, for every template section, how much information the conversation and the current document provide:",
      '"missing" (nothing usable), "partial" (some, with gaps), "covered" (enough to write it well).',
      "For each section give a one-line note on what is still missing (empty string if nothing).",
      "Keep each note under 8 words, naming only the missing information.",
      "List the most important open questions. readyToDraft is true when every required section is at least partial.",
      "Write notes, questions and reasons in the language the user writes in.",
    ].join(" "),
    suggest
      ? [
          "In suggestions, list the sections that already have content and that the conversation contradicts or adds a concrete fact to.",
          "The reason is one line naming that fact. Use only facts the user stated; return an empty list if there are none.",
        ].join(" ")
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function diagramInstruction(section: TemplateSection): string {
  return section.expectsDiagram
    ? `Include one Mermaid ${section.expectsDiagram} diagram in a \`\`\`mermaid fenced block, plus one sentence explaining it.`
    : "Do not include diagrams unless the user asked for one.";
}

const OUTPUT_RULES =
  "Output the section body as markdown only: no section heading, no preamble, no closing remarks. Use ### for sub-headings if needed.";

function tableRule(doc: DocumentContext, section: TemplateSection): string {
  return section.requirementKind
    ? requirementTableRule(section.requirementKind, doc.template.docType)
    : "";
}

export function draftSystem(doc: DocumentContext, section: TemplateSection): string {
  return [
    base(doc),
    `Write the "${section.title}" section. Guidance: ${section.guidance}`,
    diagramInstruction(section),
    tableRule(doc, section),
    WRITING_LANGUAGE,
    OUTPUT_RULES,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function transcriptMessage(
  transcript: Turn[],
  note: string,
  closing = "Write the section now.",
): string {
  const lines = transcript.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`);
  return [
    lines.length
      ? `Interview transcript:\n${lines.join("\n\n")}`
      : "There is no interview transcript yet.",
    note ? `What is still missing for this section: ${note}` : "",
    closing,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function checkSystem(section: TemplateSection): string {
  return [
    `Judge the completeness of this "${section.title}" section of a product document against its guidance: ${section.guidance}`,
    '"complete" when it fully satisfies the guidance, "partial" when something required is missing.',
    "The note names what is missing in under 8 words, in the section's language (empty string when complete).",
  ].join(" ");
}

export function reviseSystem(
  doc: DocumentContext,
  section: TemplateSection,
  fromConversation = false,
): string {
  return [
    base(doc),
    `Revise the "${section.title}" section following the user's instruction. Guidance: ${section.guidance}`,
    "Keep everything the instruction doesn't ask to change. Return the full revised section.",
    fromConversation
      ? "Apply only facts the user stated in the transcript. Change only what those facts require; keep all other content as is."
      : "",
    diagramInstruction(section),
    tableRule(doc, section),
    "Keep the section's language unless the instruction asks for another.",
    OUTPUT_RULES,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function reviseMessage(current: string, instruction: string): string {
  return `Current section:\n${current.trim() || "(empty)"}\n\nInstruction: ${instruction}`;
}

export function fixDiagramSystem(expectsDiagram?: string): string {
  return [
    `You fix Mermaid diagram syntax${expectsDiagram ? ` (expected type: ${expectsDiagram})` : ""}.`,
    "Return the corrected Mermaid source only, without code fences. Keep the meaning, nodes and labels;",
    "change only what the renderer's error requires.",
  ].join(" ");
}

export function fixDiagramMessage(source: string, error: string): string {
  return `Mermaid source:\n${source}\n\nRenderer error:\n${error}`;
}
