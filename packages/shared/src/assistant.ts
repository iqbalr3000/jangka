import { z } from "zod";
import { MAX_MERMAID_CHARS, section } from "./document";

export const coverageLevel = z.enum(["missing", "partial", "covered"]);
export type CoverageLevel = z.infer<typeof coverageLevel>;

/** Normalized to every template section, in template order. */
export const interviewState = z.object({
  sections: z.array(z.object({ key: z.string(), coverage: coverageLevel, note: z.string() })),
  openQuestions: z.array(z.string()),
  readyToDraft: z.boolean(),
  /** Sections with content the conversation adds facts to or contradicts. */
  suggestions: z.array(z.object({ key: z.string(), reason: z.string() })).default([]),
});
export type InterviewState = z.infer<typeof interviewState>;

/** A section of another (viewable) document the assistant drew on. */
export const chatReference = z.object({
  documentId: z.string(),
  title: z.string(),
  docType: z.enum(["brd", "prd", "tsd"]),
  sectionKey: z.string(),
  sectionTitle: z.string(),
});
export type ChatReference = z.infer<typeof chatReference>;

export const chatMessage = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  kind: z.enum(["chat", "draft", "revise"]),
  content: z.string(),
  author: z.object({ id: z.string(), name: z.string() }).nullable(),
  interrupted: z.boolean(),
  createdAt: z.string(),
  references: z.array(chatReference),
});
export type ChatMessage = z.infer<typeof chatMessage>;

export const chatThread = z.object({
  messages: z.array(chatMessage),
  state: interviewState.nullable(),
});
export type ChatThread = z.infer<typeof chatThread>;

const sectionKey = z.string().regex(/^[a-z][a-z0-9_]*$/);

export const chatRequest = z.object({ message: z.string().trim().min(1).max(8000) });
export const draftRequest = z
  .object({
    /** Omitted = every empty section. */
    sections: z.array(sectionKey).min(1).max(50).optional(),
    /** Leave sections that have text by the time it is their turn; without it, `sections` are replaced. */
    onlyEmpty: z.boolean().optional(),
    /** The revision the user agreed to replace; the section is kept if it changed since. */
    replaceRevision: z.number().int().nonnegative().optional(),
    /** Draft even when required sections lack coverage (those stay empty). */
    force: z.boolean().optional(),
    /** Assess coverage from the source document first, then draft every empty section. */
    fromSource: z.boolean().optional(),
  })
  .refine((body) => body.replaceRevision === undefined || body.sections?.length === 1, {
    error: "Only for a single section",
    path: ["replaceRevision"],
  });
export const reviseRequest = z.object({ instruction: z.string().trim().min(1).max(2000) });
export const proposeUpdatesRequest = z.object({
  sections: z
    .array(z.string().regex(/^[a-z][a-z0-9_]*$/))
    .min(1)
    .max(3)
    .refine((keys) => new Set(keys).size === keys.length, { error: "Sections must be unique" }),
});
/** A diagram the editor couldn't render, with the renderer's error. */
export const fixDiagramRequest = z.object({
  source: z.string().trim().min(1).max(MAX_MERMAID_CHARS),
  error: z.string().trim().min(1).max(2000),
});
export const fixDiagramResponse = z.object({ source: z.string() });

/** Server-sent events of every assistant stream; mirrors `StreamEvent` from packages/llm. */
export const assistantEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message_start"), messageId: z.string() }),
  z.object({ type: z.literal("references"), items: z.array(chatReference) }),
  z.object({ type: z.literal("text"), delta: z.string(), sectionKey: z.string().optional() }),
  /** The chat reply is saved; the stream continues only to assess coverage. */
  z.object({ type: z.literal("reply_done"), messageId: z.string() }),
  z.object({ type: z.literal("section_start"), key: z.string() }),
  z.object({ type: z.literal("section_done"), section }),
  z.object({
    type: z.literal("section_skipped"),
    key: z.string(),
    /** `cut_off`: the model hit its limit before writing any text. */
    reason: z.enum(["missing_coverage", "cut_off"]),
  }),
  /** Not drafted: it already has text, written after the client last looked. */
  z.object({ type: z.literal("section_kept"), section }),
  /** Edited while it was being drafted: the edit stays and the draft is dropped. */
  z.object({ type: z.literal("section_conflict"), key: z.string(), section }),
  /** Replaces the streamed revision text (e.g. after diagrams were fixed). */
  z.object({ type: z.literal("proposal"), sectionKey: z.string(), markdown: z.string() }),
  /** One section of a multi-section update is final (after diagram checks). */
  z.object({ type: z.literal("proposal_ready"), sectionKey: z.string(), markdown: z.string() }),
  z.object({ type: z.literal("coverage"), state: interviewState }),
  /** The reply is saved, but the sections couldn't be assessed. */
  z.object({ type: z.literal("coverage_failed"), message: z.string() }),
  z.object({
    type: z.literal("done"),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
  }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() }),
]);
export type AssistantEvent = z.infer<typeof assistantEvent>;
