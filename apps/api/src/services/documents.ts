import {
  type Database,
  documentSections,
  documents,
  sectionVersions,
  type Transaction,
  templates,
  users,
} from "@jangka/db";
import { toMarkdown } from "@jangka/export";
import { resolveLevel } from "@jangka/permissions";
import {
  type Completeness,
  type DocNode,
  type DocumentSummary,
  docContent,
  isBlankDoc,
  type LinkedDocument,
  type Section,
} from "@jangka/shared/document";
import { AppError } from "@jangka/shared/errors";
import { retiredSectionTitle, type TemplateSection, UPSTREAM_DOC_TYPE } from "@jangka/templates";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type AccessData, isHidden, resolveDocLevel } from "./access";
import { indexRequirements } from "./requirements";
import { definitionOf } from "./templates";

type Db = Database | Transaction;
export type DocumentRow = typeof documents.$inferSelect;
type SectionRow = typeof documentSections.$inferSelect;

/** A new editing session starts after this much idle time (or another author / an LLM write). */
export const VERSION_SESSION_MS = 10 * 60 * 1000;

export async function findDocument(db: Db, id: string): Promise<DocumentRow | undefined> {
  const [row] = await db.select().from(documents).where(eq(documents.id, id));
  return row;
}

/**
 * Row-locks the document: `update` for status changes, `share` for writes the approval gate reads.
 * New comments wait too: their FK check takes a key-share lock.
 */
export async function lockDocument(
  tx: Transaction,
  id: string,
  mode: "update" | "share",
): Promise<DocumentRow> {
  const [row] = await tx.select().from(documents).where(eq(documents.id, id)).for(mode);
  if (!row) throw new AppError("not_found", 404, "Document not found");
  return row;
}

/** The document when the subject can view it; 404 otherwise, so existence never leaks. */
export async function viewableDocument(db: Db, data: AccessData, id: string): Promise<DocumentRow> {
  const row = await findDocument(db, id);
  if (!row || resolveDocLevel(data, row) === "none") {
    throw new AppError("not_found", 404, "Document not found");
  }
  return row;
}

export function documentApproved(): AppError {
  return new AppError(
    "document_approved",
    409,
    "This document is approved. Reopen it to make changes.",
  );
}

/** Approved documents are frozen until they're reopened. */
export function requireNotApproved(row: DocumentRow): void {
  if (row.status === "approved") throw documentApproved();
}

export function requireDocEdit(data: AccessData, row: DocumentRow): void {
  if (resolveDocLevel(data, row) !== "edit") {
    throw new AppError("forbidden", 403, "You need edit access to do this");
  }
}

/** Collection a document may be created in / moved to: exists, viewable, not archived. */
export function assertUsableCollection(data: AccessData, collectionId: string | null): void {
  if (collectionId === null) return;
  const row = data.rows.get(collectionId);
  if (!row || resolveLevel(data.ctx, collectionId) === "none") {
    throw new AppError("not_found", 404, "Collection not found");
  }
  if (isHidden(data, collectionId)) {
    throw new AppError("conflict", 409, "The collection is archived");
  }
}

/** The document `row` was generated from, as the viewer may see it. */
export async function linkedSource(
  db: Db,
  data: AccessData,
  row: DocumentRow,
): Promise<LinkedDocument | null> {
  if (!row.sourceDocumentId) return null;
  const source = await findDocument(db, row.sourceDocumentId);
  if (!source || resolveDocLevel(data, source) === "none") return { restricted: true };
  return { id: source.id, title: source.title, docType: source.docType };
}

/**
 * A source must be the upstream type (PRD ← BRD, TSD ← PRD), viewable and not archived. An
 * unviewable source gets the same answer as a missing one, so existence never leaks.
 */
export async function validSource(
  db: Db,
  data: AccessData,
  docType: DocumentRow["docType"],
  sourceId: string,
): Promise<DocumentRow> {
  const source = await findDocument(db, sourceId);
  const upstream = UPSTREAM_DOC_TYPE[docType];
  if (
    !upstream ||
    !source ||
    resolveDocLevel(data, source) === "none" ||
    source.archivedAt ||
    source.docType !== upstream
  ) {
    throw new AppError(
      "invalid_source",
      400,
      upstream
        ? `The source must be a ${upstream.toUpperCase()} you can view`
        : `A ${docType.toUpperCase()} has no source document`,
    );
  }
  return source;
}

function completenessOf(content: DocNode): Completeness {
  return isBlankDoc(content) ? "empty" : "complete";
}

export async function summaries(db: Db, rows: DocumentRow[]): Promise<DocumentSummary[]> {
  if (rows.length === 0) return [];
  // Retired sections don't count towards completeness: only the template's keys do.
  const templateRows = await db
    .select()
    .from(templates)
    .where(inArray(templates.id, [...new Set(rows.map((r) => r.templateId))]));
  const templateKeys = new Map(
    templateRows.map((t) => [t.id, new Set(definitionOf(t).sections.map((s) => s.key))]),
  );
  const templateOf = new Map(rows.map((r) => [r.id, r.templateId]));
  const sections = await db
    .select({
      documentId: documentSections.documentId,
      sectionKey: documentSections.sectionKey,
      completeness: documentSections.completeness,
    })
    .from(documentSections)
    .where(
      inArray(
        documentSections.documentId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(documentSections.position));
  const byDoc = new Map<string, Completeness[]>();
  for (const s of sections) {
    const keys = templateKeys.get(templateOf.get(s.documentId) ?? "");
    if (!keys?.has(s.sectionKey)) continue;
    const list = byDoc.get(s.documentId) ?? [];
    list.push(s.completeness);
    byDoc.set(s.documentId, list);
  }
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    docType: row.docType,
    status: row.status,
    collectionId: row.collectionId,
    completeness: byDoc.get(row.id) ?? [],
    createdBy: row.createdBy,
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  }));
}

// The position of the last row on a page. `at` is Postgres' own text for updated_at: a JS Date
// would drop the microseconds and break ties between rows saved in the same millisecond.
const pageCursor = z.object({ at: z.string().min(1).max(64), id: z.uuid() });

function encodeCursor(cursor: z.infer<typeof pageCursor>): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(value: string): z.infer<typeof pageCursor> {
  try {
    return pageCursor.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new AppError("validation_failed", 400, "Invalid cursor");
  }
}

/** Non-archived documents directly in a collection (`null` = root), most recently updated first. */
export async function documentsPage(
  db: Db,
  collectionId: string | null,
  page: { cursor?: string; limit: number },
): Promise<{ items: DocumentSummary[]; nextCursor: string | null; total: number }> {
  const inCollection = and(
    collectionId === null
      ? isNull(documents.collectionId)
      : eq(documents.collectionId, collectionId),
    isNull(documents.archivedAt),
  );
  const after = page.cursor ? decodeCursor(page.cursor) : null;
  const rows = await db
    .select({ document: documents, at: sql<string>`${documents.updatedAt}::text` })
    .from(documents)
    .where(
      and(
        inCollection,
        after
          ? sql`(${documents.updatedAt}, ${documents.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(documents.updatedAt), desc(documents.id))
    .limit(page.limit + 1);
  const [counted] = await db.select({ n: count() }).from(documents).where(inCollection);
  const shown = rows.slice(0, page.limit);
  const last = shown.at(-1);
  return {
    items: await summaries(
      db,
      shown.map((r) => r.document),
    ),
    nextCursor:
      rows.length > page.limit && last ? encodeCursor({ at: last.at, id: last.document.id }) : null,
    total: counted?.n ?? 0,
  };
}

/**
 * Sections in template order, merged with the template's titles and flags. Retired sections
 * (keys the template no longer has) follow while they have content; empty ones are left out.
 */
export async function sectionsOf(db: Db, row: DocumentRow): Promise<Section[]> {
  return (await allSections(db, row)).filter((s) => !s.retired || s.completeness !== "empty");
}

/** Every section row, empty retired ones included (a save may have just emptied one). */
async function allSections(db: Db, row: DocumentRow): Promise<Section[]> {
  const [template] = await db.select().from(templates).where(eq(templates.id, row.templateId));
  if (!template) throw new Error("document template missing");
  const meta = new Map(definitionOf(template).sections.map((s) => [s.key, s]));

  const rows = await db
    .select({ section: documentSections, updatedByName: users.name })
    .from(documentSections)
    .leftJoin(users, eq(users.id, documentSections.updatedBy))
    .where(eq(documentSections.documentId, row.id))
    .orderBy(asc(documentSections.position));

  return rows.map(({ section, updatedByName }) =>
    sectionView(section, meta.get(section.sectionKey), updatedByName),
  );
}

function sectionView(
  section: SectionRow,
  meta: TemplateSection | undefined,
  updatedByName: string | null,
): Section {
  return {
    key: section.sectionKey,
    title: meta?.title ?? retiredSectionTitle(section.sectionKey),
    required: meta?.required ?? false,
    expectsDiagram: meta?.expectsDiagram ?? null,
    position: section.position,
    content: docContent.parse(section.content),
    completeness: section.completeness,
    completenessNote: section.completenessNote,
    cutOff: section.cutOff,
    question: meta?.interviewHints[0] ?? null,
    revision: section.revision,
    updatedAt: section.updatedAt.toISOString(),
    updatedBy:
      section.updatedBy && updatedByName ? { id: section.updatedBy, name: updatedByName } : null,
    retired: meta === undefined,
  };
}

export async function createDocumentSections(
  tx: Transaction,
  documentId: string,
  keys: string[],
): Promise<void> {
  const empty: DocNode = { type: "doc", content: [{ type: "paragraph" }] };
  await tx.insert(documentSections).values(
    keys.map((sectionKey, position) => ({
      documentId,
      sectionKey,
      position,
      content: empty,
      contentMd: "",
      completeness: "empty" as const,
    })),
  );
}

type SaveInput = {
  content: DocNode;
  revision: number;
  userId: string;
  /** LLM writes (drafts, accepted revisions) are always versioned. */
  source?: "human" | "llm";
  /** From the assistant's completeness check; human saves derive it from the content. */
  completeness?: Completeness;
  completenessNote?: string;
  cutOff?: boolean;
  /** Restoring an older version: always a new version, marked with the revision it came from. */
  restoredFromRevision?: number;
};

/**
 * Optimistic-locked save. Human versions are per editing session: a new session versions the
 * current (not yet versioned) state first, so each session's end state survives in history.
 * Returns "conflict" when `revision` is stale.
 */
export async function saveSection(
  db: Database,
  documentId: string,
  key: string,
  input: SaveInput,
): Promise<"saved" | "conflict"> {
  return db.transaction(async (tx) => {
    // Locked against a concurrent status change: approval freezes the content.
    const [document] = await tx
      .select({ status: documents.status })
      .from(documents)
      .where(eq(documents.id, documentId))
      .for("update");
    if (document?.status === "approved") throw documentApproved();
    const [section] = await tx
      .select()
      .from(documentSections)
      .where(and(eq(documentSections.documentId, documentId), eq(documentSections.sectionKey, key)))
      .for("update");
    if (!section) throw new AppError("not_found", 404, "Section not found");
    if (section.revision !== input.revision) return "conflict";

    const [latest] = await tx
      .select()
      .from(sectionVersions)
      .where(eq(sectionVersions.sectionId, section.id))
      .orderBy(desc(sectionVersions.revision))
      .limit(1);
    const now = Date.now();
    const source = input.source ?? "human";
    const newSession =
      source === "llm" ||
      input.restoredFromRevision !== undefined ||
      latest?.source !== "human" ||
      latest.createdBy !== input.userId ||
      now - latest.createdAt.getTime() > VERSION_SESSION_MS;
    const nextRevision = section.revision + 1;

    if (newSession) {
      if (section.revision > (latest?.revision ?? 0)) {
        await tx.insert(sectionVersions).values({
          sectionId: section.id,
          revision: section.revision,
          content: section.content,
          source: "human",
          createdBy: section.updatedBy,
        });
      }
      await tx.insert(sectionVersions).values({
        sectionId: section.id,
        revision: nextRevision,
        content: input.content,
        source,
        createdBy: input.userId,
        restoredFromRevision: input.restoredFromRevision ?? null,
      });
    }

    await tx
      .update(documentSections)
      .set({
        content: input.content,
        contentMd: toMarkdown(input.content),
        completeness: isBlankDoc(input.content)
          ? "empty"
          : (input.completeness ?? completenessOf(input.content)),
        completenessNote: input.completenessNote ?? "",
        cutOff: input.cutOff ?? false,
        revision: nextRevision,
        updatedBy: input.userId,
        // Database clock, like the default timestamps it's compared with.
        updatedAt: sql`now()`,
      })
      .where(eq(documentSections.id, section.id));
    await tx.update(documents).set({ updatedAt: sql`now()` }).where(eq(documents.id, documentId));

    const [template] = await tx
      .select({ template: templates })
      .from(documents)
      .innerJoin(templates, eq(templates.id, documents.templateId))
      .where(eq(documents.id, documentId));
    const kind = template
      ? definitionOf(template.template).sections.find((s) => s.key === key)?.requirementKind
      : undefined;
    if (kind) {
      await indexRequirements(tx, { documentId, sectionKey: key, kind, content: input.content });
    }
    return "saved";
  });
}

export async function sectionByKey(db: Db, row: DocumentRow, key: string): Promise<Section> {
  const section = (await allSections(db, row)).find((s) => s.key === key);
  if (!section) throw new AppError("not_found", 404, "Section not found");
  return section;
}
