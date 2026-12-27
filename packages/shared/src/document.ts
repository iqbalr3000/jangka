import { requirementKinds } from "@jangka/templates";
import { z } from "zod";

/**
 * Whitelist of TipTap nodes/marks a section may contain. The web editor enables exactly these
 * extensions and `packages/export` serializes exactly these; unknown nodes, marks or attrs are rejected.
 */
export const MAX_SECTION_BYTES = 512 * 1024;
export const MAX_MERMAID_CHARS = 20_000;

/** Link targets a section may hold. */
export const SAFE_HREF = /^(https?:|mailto:)/i;

const bold = z.strictObject({ type: z.literal("bold") });
const italic = z.strictObject({ type: z.literal("italic") });
const code = z.strictObject({ type: z.literal("code") });
const link = z.strictObject({
  type: z.literal("link"),
  attrs: z.strictObject({
    href: z.string().max(2000).regex(SAFE_HREF, { error: "Links must be http(s) or mailto" }),
    target: z.string().nullish(),
    rel: z.string().nullish(),
    class: z.string().nullish(),
    title: z.string().nullish(),
  }),
});
const mark = z.discriminatedUnion("type", [bold, italic, code, link]);
export type Mark = z.infer<typeof mark>;

const text = z.strictObject({
  type: z.literal("text"),
  text: z.string().min(1),
  marks: z.array(mark).optional(),
});
const plainText = z.strictObject({ type: z.literal("text"), text: z.string().min(1) });
const hardBreak = z.strictObject({ type: z.literal("hardBreak") });
const inline = z.discriminatedUnion("type", [text, hardBreak]);
export type TextNode = z.infer<typeof text>;
export type InlineNode = z.infer<typeof inline>;

export type ParagraphNode = { type: "paragraph"; content?: InlineNode[] };
export type HeadingNode = { type: "heading"; attrs: { level: 3 | 4 }; content?: InlineNode[] };
export type CodeBlockNode = {
  type: "codeBlock";
  attrs?: { language?: string | null };
  content?: { type: "text"; text: string }[];
};
export type BlockquoteNode = { type: "blockquote"; content: BlockNode[] };
export type ListItemNode = { type: "listItem"; content: BlockNode[] };
export type BulletListNode = { type: "bulletList"; content: ListItemNode[] };
export type OrderedListNode = {
  type: "orderedList";
  attrs?: { start?: number; type?: string | null };
  content: ListItemNode[];
};
export type HorizontalRuleNode = { type: "horizontalRule" };
export type CellAttrs = {
  colspan?: number;
  rowspan?: number;
  colwidth?: number[] | null;
  align?: "left" | "center" | "right" | null;
};
export type TableCellNode = {
  type: "tableCell" | "tableHeader";
  attrs?: CellAttrs;
  content: BlockNode[];
};
export type TableRowNode = { type: "tableRow"; content: TableCellNode[] };
export type TableNode = { type: "table"; content: TableRowNode[] };
export type MermaidNode = { type: "mermaidBlock"; attrs: { source: string } };
export type BlockNode =
  | ParagraphNode
  | HeadingNode
  | CodeBlockNode
  | BlockquoteNode
  | BulletListNode
  | OrderedListNode
  | HorizontalRuleNode
  | TableNode
  | MermaidNode;
export type DocNode = { type: "doc"; content?: BlockNode[] };

const blocks = (): z.ZodType<BlockNode[]> => z.array(block);

const listItem: z.ZodType<ListItemNode> = z.lazy(() =>
  z.strictObject({ type: z.literal("listItem"), content: blocks() }),
);
const cellAttrs = z.strictObject({
  colspan: z.number().int().min(1).optional(),
  rowspan: z.number().int().min(1).optional(),
  colwidth: z.array(z.number()).nullish(),
  // TipTap's table extension (v3) adds it to every cell it touches.
  align: z.enum(["left", "center", "right"]).nullish(),
});
const cell: z.ZodType<TableCellNode> = z.lazy(() =>
  z.strictObject({
    type: z.enum(["tableCell", "tableHeader"]),
    attrs: cellAttrs.optional(),
    content: blocks(),
  }),
);
const row: z.ZodType<TableRowNode> = z.lazy(() =>
  z.strictObject({ type: z.literal("tableRow"), content: z.array(cell) }),
);

const block: z.ZodType<BlockNode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("paragraph"), content: z.array(inline).optional() }),
    z.strictObject({
      type: z.literal("heading"),
      attrs: z.strictObject({ level: z.union([z.literal(3), z.literal(4)]) }),
      content: z.array(inline).optional(),
    }),
    z.strictObject({
      type: z.literal("codeBlock"),
      attrs: z.strictObject({ language: z.string().max(50).nullish() }).optional(),
      content: z.array(plainText).optional(),
    }),
    z.strictObject({ type: z.literal("blockquote"), content: blocks() }),
    z.strictObject({ type: z.literal("bulletList"), content: z.array(listItem) }),
    z.strictObject({
      type: z.literal("orderedList"),
      attrs: z
        .strictObject({ start: z.number().int().optional(), type: z.string().nullish() })
        .optional(),
      content: z.array(listItem),
    }),
    z.strictObject({ type: z.literal("horizontalRule") }),
    z.strictObject({ type: z.literal("table"), content: z.array(row) }),
    z.strictObject({
      type: z.literal("mermaidBlock"),
      attrs: z.strictObject({ source: z.string().max(MAX_MERMAID_CHARS) }),
    }),
  ]),
);

export const docContent: z.ZodType<DocNode> = z
  .strictObject({ type: z.literal("doc"), content: z.array(block).optional() })
  .refine((doc) => new TextEncoder().encode(JSON.stringify(doc)).length <= MAX_SECTION_BYTES, {
    error: "Section is too large",
  });

export const EMPTY_DOC: DocNode = { type: "doc", content: [{ type: "paragraph" }] };

/** No text, diagram, table or rule anywhere: what "empty" means for completeness. */
export function isBlankDoc(doc: DocNode): boolean {
  const visit = (
    node: BlockNode | InlineNode | ListItemNode | TableRowNode | TableCellNode,
  ): boolean => {
    switch (node.type) {
      case "text":
        return node.text.trim() === "";
      case "hardBreak":
        return true;
      case "mermaidBlock":
        return node.attrs.source.trim() === "";
      case "horizontalRule":
      case "table":
        return false;
      default:
        return (node.content ?? []).every(visit);
    }
  };
  return (doc.content ?? []).every(visit);
}

export const completeness = z.enum(["empty", "partial", "complete"]);
export type Completeness = z.infer<typeof completeness>;
export const documentStatus = z.enum(["draft", "in_review", "approved"]);
export const docTypeSchema = z.enum(["brd", "prd", "tsd"]);

export const templateSummary = z.object({
  id: z.string(),
  docType: docTypeSchema,
  name: z.string(),
  version: z.number(),
  sectionCount: z.number(),
  isBuiltin: z.boolean(),
  /** Preselected for new documents of this type. */
  isDefault: z.boolean(),
});
export type TemplateSummary = z.infer<typeof templateSummary>;
export const templateList = z.object({ items: z.array(templateSummary) });

export const documentSummary = z.object({
  id: z.string(),
  title: z.string(),
  docType: docTypeSchema,
  status: documentStatus,
  collectionId: z.string().nullable(),
  /** One entry per template section, in order. */
  completeness: z.array(completeness),
  createdBy: z.string().nullable(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type DocumentSummary = z.infer<typeof documentSummary>;
export const documentList = z.object({ items: z.array(documentSummary) });

const userRef = z.object({ id: z.string(), name: z.string() });

export const section = z.object({
  key: z.string(),
  title: z.string(),
  required: z.boolean(),
  expectsDiagram: z.string().nullable(),
  position: z.number(),
  content: docContent,
  completeness,
  /** What a draft still misses, from the assistant's check; empty after any other edit. */
  completenessNote: z.string(),
  /** The model stopped before finishing this draft. */
  cutOff: z.boolean(),
  /** What the template asks for, shown while the section is empty. */
  question: z.string().nullable(),
  revision: z.number(),
  updatedAt: z.string(),
  updatedBy: userRef.nullable(),
  /** Its key left the template in an upgrade; kept (while it has content) so no text is lost. */
  retired: z.boolean(),
});
export type Section = z.infer<typeof section>;

/** A linked document; `restricted` when the viewer can't see it (no id, title or type). */
export const documentRef = z.object({ id: z.string(), title: z.string(), docType: docTypeSchema });
export type DocumentRef = z.infer<typeof documentRef>;
export const linkedDocument = z.union([documentRef, z.object({ restricted: z.literal(true) })]);
export type LinkedDocument = z.infer<typeof linkedDocument>;

export const documentDetail = z.object({
  document: documentSummary,
  /** The document this one was generated from (PRD ← BRD, TSD ← PRD). */
  source: linkedDocument.nullable(),
  /** Null until the status first changes. */
  statusChange: z.object({ at: z.string(), by: userRef.nullable() }).nullable(),
  level: z.enum(["view", "edit"]),
  collection: z
    .object({ id: z.string(), name: z.string(), personalOwnerId: z.string().nullable() })
    .nullable(),
  /** Inside a personal collection: the UI shows "Personal" for its root. */
  inPersonalTree: z.boolean(),
  sections: z.array(section),
  /** A newer version of the document's template family (editors only). */
  templateUpgrade: z.object({ templateId: z.string(), version: z.number() }).nullable(),
});
export type DocumentDetail = z.infer<typeof documentDetail>;

const templateVersionRef = z.object({
  templateId: z.string(),
  name: z.string(),
  version: z.number(),
});

/** What upgrading to the newest template version changes; section content never does. */
export const templateUpgradePreview = z.object({
  from: templateVersionRef,
  to: templateVersionRef,
  added: z.array(z.object({ key: z.string(), title: z.string() })),
  retired: z.array(z.object({ key: z.string(), title: z.string(), hasContent: z.boolean() })),
  renamed: z.array(z.object({ key: z.string(), from: z.string(), to: z.string() })),
  requirementChanges: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      from: z.enum(requirementKinds).nullable(),
      to: z.enum(requirementKinds).nullable(),
      requirementCount: z.number(),
    }),
  ),
});
export type TemplateUpgradePreview = z.infer<typeof templateUpgradePreview>;

export const upgradeTemplateRequest = z.object({ templateId: z.uuid() });

const title = z.string().trim().min(1, { error: "Required" }).max(200);

export const createDocumentRequest = z.object({
  title,
  collectionId: z.uuid().nullable(),
  docType: docTypeSchema,
  /** PRD from a BRD, TSD from a PRD. */
  sourceDocumentId: z.uuid().optional(),
  /** A published template of this type; omitted = the type's default. */
  templateId: z.uuid().optional(),
});
export const updateDocumentRequest = z.object({ title });
export const moveDocumentRequest = z.object({ collectionId: z.uuid().nullable() });

export const saveSectionRequest = z.object({
  content: docContent,
  revision: z.number().int().min(0),
  /** "llm" when accepting an assistant revision: always versioned as such. */
  source: z.enum(["human", "llm"]).optional(),
});

export const restoreSectionRequest = z.object({
  versionId: z.uuid(),
  /** The section revision the restore is based on (optimistic lock, like PUT). */
  revision: z.number().int().min(0),
});

/** `details` of `409 revision_conflict`. */
export const revisionConflictDetails = z.object({ current: section });

export const sectionVersion = z.object({
  id: z.string(),
  revision: z.number(),
  source: z.enum(["llm", "human"]),
  createdBy: userRef.nullable(),
  createdAt: z.string(),
  content: docContent,
  restoredFromRevision: z.number().nullable(),
});
export type SectionVersion = z.infer<typeof sectionVersion>;
export const sectionVersionList = z.object({
  items: z.array(sectionVersion),
  nextCursor: z.string().nullable(),
});
