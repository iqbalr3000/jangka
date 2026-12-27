import { chatMessages } from "@jangka/db";
import { fromMarkdown, toMarkdown } from "@jangka/export";
import { LLMError, type StreamEvent } from "@jangka/llm";
import {
  assessCoverage,
  checkSection,
  draftSection,
  fixDiagram,
  interview,
  reviseSection,
} from "@jangka/llm/pipelines";
import {
  type AssistantEvent,
  type ChatReference,
  chatRequest,
  draftRequest,
  fixDiagramRequest,
  proposeUpdatesRequest,
  reviseRequest,
} from "@jangka/shared/assistant";
import type { DocNode, Section } from "@jangka/shared/document";
import { AppError } from "@jangka/shared/errors";
import type { TemplateSection } from "@jangka/templates";
import { type Context, Hono } from "hono";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { audit } from "../lib/audit";
import { requireLlmQuota } from "../lib/rate-limit";
import { requireAuth } from "../lib/session";
import { zValidate } from "../lib/validate";
import type { Logger } from "../logger";
import { loadAccess } from "../services/access";
import {
  documentContext,
  ensureThread,
  loadState,
  type ResolvedLlm,
  resolveLlm,
  saveState,
  sourceContext,
  threadMessages,
  transcriptOf,
} from "../services/assistant";
import { ensureDiagrams, MAX_DIAGRAM_FIXES } from "../services/diagrams";
import {
  type DocumentRow,
  requireDocEdit,
  requireNotApproved,
  saveSection,
  sectionByKey,
  sectionsOf,
  viewableDocument,
} from "../services/documents";
import { callProvider } from "../services/llm-providers";
import { retrieveSections } from "../services/retrieval";
import { type LlmOperation, recordUsage, usageMeter } from "../services/usage";
import type { AppEnv, RouteDeps } from "../types";

const idParam = z.object({ id: z.uuid() });
const sectionParam = z.object({ id: z.uuid(), key: z.string().regex(/^[a-z][a-z0-9_]*$/) });

type Usage = { inputTokens: number; outputTokens: number };

/** Collects a provider stream, forwarding text; returns the text and how it ended. */
async function relay(
  events: AsyncIterable<StreamEvent>,
  onText: (delta: string) => Promise<void>,
): Promise<{ text: string; usage: Usage; error: LLMError | null }> {
  let text = "";
  for await (const event of events) {
    if (event.type === "text") {
      text += event.delta;
      await onText(event.delta);
    } else if (event.type === "done") {
      return { text, usage: event.usage, error: null };
    } else {
      const usage = event.usage ?? { inputTokens: 0, outputTokens: 0 };
      return { text, usage, error: event.error };
    }
  }
  return { text, usage: { inputTokens: 0, outputTokens: 0 }, error: null };
}

const UNCHECKED = { completeness: "partial" as const, note: "" };

const llmOptions = ({ provider, model, contextWindow }: ResolvedLlm) => ({
  provider,
  model,
  contextWindow,
});

export function assistantRoutes({
  db,
  config,
  llm,
  logger,
  diagrams,
  llmLimiter,
  locks,
}: RouteDeps) {
  type Owner = { userId: string; documentId: string; resolved: ResolvedLlm };

  /** Records a run's tokens; usage is cost control, so a failed write never breaks the run. */
  async function track(owner: Owner, operation: LlmOperation, usage: Usage): Promise<void> {
    await recordUsage(db, { ...owner, operation, usage }).catch((error: unknown) =>
      logger.error({ err: error, documentId: owner.documentId }, "llm usage not recorded"),
    );
  }

  /** LLM-written diagrams are rendered and, when rejected, fixed before anyone sees them. */
  async function withRenderedDiagrams(
    doc: DocNode,
    owner: Owner,
    section: TemplateSection,
    signal: AbortSignal,
  ): Promise<DocNode> {
    const meter = usageMeter();
    try {
      return await renderDiagrams(doc, owner.resolved, section, signal, meter.onUsage);
    } finally {
      await track(owner, "diagram_fix", meter.total);
    }
  }

  function renderDiagrams(
    doc: DocNode,
    resolved: ResolvedLlm,
    section: TemplateSection,
    signal: AbortSignal,
    onUsage: (usage: Usage) => void,
  ): Promise<DocNode> {
    return ensureDiagrams(
      doc,
      {
        checker: diagrams,
        fix: (source, error) =>
          fixDiagram(
            { provider: resolved.provider, model: resolved.model, onUsage },
            { source, error, expectsDiagram: section.expectsDiagram },
            signal,
          ),
      },
      signal,
    );
  }

  async function finishDraft(
    text: string,
    owner: Owner,
    section: TemplateSection,
    signal: AbortSignal,
  ) {
    const content = await withRenderedDiagrams(fromMarkdown(text), owner, section, signal);
    const meter = usageMeter();
    const check = await checkSection(
      { ...llmOptions(owner.resolved), onUsage: meter.onUsage },
      { section, markdown: text },
      signal,
    ).catch(() => UNCHECKED);
    await track(owner, "check", meter.total);

    return { content, check };
  }

  async function prepare(c: Context<AppEnv>, documentId: string) {
    const auth = requireAuth(c);
    const data = await loadAccess(db, {
      userId: auth.user.id,
      isAdmin: auth.user.isAdmin,
      groupIds: auth.groupIds,
    });
    const doc = await viewableDocument(db, data, documentId);
    requireDocEdit(data, doc);
    const resolved = await resolveLlm(db, config, llm);
    requireLlmQuota(llmLimiter, auth.user.id);
    return { auth, doc, resolved, data };
  }

  /**
   * Takes the document lock, then does the request's writes (user message, audit). A request
   * refused because another generation runs leaves nothing behind.
   */
  async function locked<T>(doc: DocumentRow, writes: () => Promise<T>) {
    const release = locks.acquire(doc.id);
    try {
      return { release, value: await writes() };
    } catch (error) {
      release();
      throw error;
    }
  }

  /**
   * Runs a generation as SSE, holding the lock taken by `locked` for its duration; a client
   * disconnect aborts the provider request.
   */
  function generate(
    c: Context<AppEnv>,
    doc: DocumentRow,
    release: () => void,
    run: (
      send: (event: AssistantEvent) => Promise<void>,
      signal: AbortSignal,
      unlock: () => void,
    ) => Promise<void>,
  ) {
    let released = false;
    // Another generation may hold the lock by the time `finally` runs.
    const unlock = () => {
      if (!released) release();
      released = true;
    };
    return streamSSE(c, async (stream: SSEStreamingApi) => {
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      const send = async (event: AssistantEvent) => {
        if (!controller.signal.aborted) await stream.writeSSE({ data: JSON.stringify(event) });
      };
      try {
        await run(send, controller.signal, unlock);
      } catch (error) {
        logger.error({ err: error, documentId: doc.id }, "assistant stream failed");
        await send({ type: "error", code: "internal", message: "Something went wrong" });
      } finally {
        unlock();
      }
    });
  }

  function providerError(resolved: ResolvedLlm, error: LLMError, log: Logger): AssistantEvent {
    // A user stop isn't a provider failure.
    if (error.code !== "aborted") {
      log.warn({ providerKind: resolved.kind, reason: error.code }, "llm provider call failed");
    }
    return { type: "error", code: error.code, message: error.message };
  }

  async function saveAssistantMessage(
    threadId: string,
    input: {
      id: string;
      kind: "chat" | "draft" | "revise";
      content: string;
      interrupted: boolean;
      usage: Usage;
      resolved: ResolvedLlm;
      references?: ChatReference[];
    },
  ) {
    await db.insert(chatMessages).values({
      id: input.id,
      threadId,
      role: "assistant",
      kind: input.kind,
      content: input.content,
      interrupted: input.interrupted,
      providerKind: input.resolved.kind,
      model: input.resolved.model,
      inputTokens: input.usage.inputTokens,
      outputTokens: input.usage.outputTokens,
      references: input.references ?? [],
    });
  }

  return new Hono<AppEnv>()
    .get("/:id/chat", zValidate("param", idParam), async (c) => {
      const auth = requireAuth(c);
      const data = await loadAccess(db, {
        userId: auth.user.id,
        isAdmin: auth.user.isAdmin,
        groupIds: auth.groupIds,
      });
      const doc = await viewableDocument(db, data, c.req.valid("param").id);
      return c.json({
        messages: await threadMessages(db, doc.id),
        state: await loadState(db, doc.id),
      });
    })
    .post("/:id/chat", zValidate("param", idParam), zValidate("json", chatRequest), async (c) => {
      const { auth, doc, resolved, data } = await prepare(c, c.req.valid("param").id);
      const { message } = c.req.valid("json");
      const { release, value: threadId } = await locked(doc, async () => {
        const thread = await ensureThread(db, doc.id, auth.user.id);
        await db.insert(chatMessages).values({
          threadId: thread,
          role: "user",
          kind: "chat",
          content: message,
          createdBy: auth.user.id,
        });
        await audit(c, { action: "assistant.chat", targetType: "document", targetId: doc.id });
        return thread;
      });

      return generate(c, doc, release, async (send, signal, unlock) => {
        const messageId = uuidv7();
        await send({ type: "message_start", messageId });
        const { context } = await documentContext(db, doc, data);
        const transcript = transcriptOf(await threadMessages(db, doc.id));
        const common = llmOptions(resolved);

        // Other documents only from what this user can view; the source is already in context.
        const related = await retrieveSections(db, data, {
          query: message,
          excludeDocumentIds: [doc.id, ...(doc.sourceDocumentId ? [doc.sourceDocumentId] : [])],
        });
        const references = related.map(({ markdown: _markdown, ...reference }) => reference);
        if (references.length > 0) await send({ type: "references", items: references });

        const owner = { userId: auth.user.id, documentId: doc.id, resolved };
        const result = await relay(
          interview(common, { doc: { ...context, related }, transcript }, signal),
          (delta) => send({ type: "text", delta }),
        );
        await track(owner, "chat", result.usage);
        const interrupted = result.error !== null;
        await saveAssistantMessage(threadId, {
          id: messageId,
          kind: "chat",
          content: result.text,
          interrupted,
          usage: result.usage,
          resolved,
          references,
        });
        if (result.error) {
          await send(providerError(resolved, result.error, logger));
          return;
        }
        // Coverage is advisory: the next message may be sent while it is assessed.
        await send({ type: "reply_done", messageId });
        unlock();

        const coverageMeter = usageMeter();
        try {
          const transcriptNow = transcriptOf(await threadMessages(db, doc.id));
          const state = await assessCoverage(
            { ...common, onUsage: coverageMeter.onUsage },
            { doc: context, transcript: transcriptNow, suggest: true },
            signal,
          );
          // A newer turn reassesses; this one must not overwrite it.
          if ((await threadMessages(db, doc.id)).at(-1)?.id === messageId) {
            await saveState(db, doc.id, state);
            await send({ type: "coverage", state });
          }
        } catch (error) {
          // Coverage is advisory: the reply is already saved, so a failed assessment isn't fatal.
          if (error instanceof LLMError) {
            logger.warn(
              { providerKind: resolved.kind, reason: error.code },
              "coverage assessment failed",
            );
            await send({ type: "coverage_failed", message: error.message });
          } else {
            throw error;
          }
        } finally {
          await track(owner, "coverage", coverageMeter.total);
        }
        await send({ type: "done", usage: result.usage });
      });
    })
    .post("/:id/draft", zValidate("param", idParam), zValidate("json", draftRequest), async (c) => {
      const { auth, doc, resolved, data } = await prepare(c, c.req.valid("param").id);
      requireNotApproved(doc);
      const {
        sections: requested,
        onlyEmpty,
        replaceRevision,
        force,
        fromSource,
      } = c.req.valid("json");
      const replaces = requested !== undefined && !onlyEmpty;
      const mayWrite = (section: Section) =>
        section.completeness === "empty" ||
        (replaces && (replaceRevision ?? section.revision) === section.revision);
      if (fromSource && !(await sourceContext(db, doc, data))) {
        throw new AppError("invalid_source", 409, "This document has no source you can view");
      }
      const { template } = await documentContext(db, doc, data);
      const current = (await sectionsOf(db, doc)).filter((s) => !s.retired);
      const known = new Set(current.map((s) => s.key));
      for (const key of requested ?? []) {
        if (!known.has(key)) throw new AppError("not_found", 404, `Unknown section: ${key}`);
      }
      const targets =
        requested ?? current.filter((s) => s.completeness === "empty").map((s) => s.key);
      const state = await loadState(db, doc.id);
      let coverage = new Map(state?.sections.map((s) => [s.key, s]) ?? []);
      const missingRequired = template.sections.filter(
        (s) =>
          s.required &&
          targets.includes(s.key) &&
          (coverage.get(s.key)?.coverage ?? "missing") === "missing",
      );
      // From a source, coverage is assessed in the stream below, so the gate doesn't apply yet.
      if (!force && !fromSource && missingRequired.length > 0) {
        throw new AppError(
          "coverage_incomplete",
          409,
          `${missingRequired.length} required sections lack information`,
          { sections: missingRequired.map((s) => s.key) },
        );
      }
      const { release, value: threadId } = await locked(doc, async () => {
        const thread = await ensureThread(db, doc.id, auth.user.id);
        await audit(c, {
          action: "assistant.draft",
          targetType: "document",
          targetId: doc.id,
          metadata: { sections: targets },
        });
        return thread;
      });

      return generate(c, doc, release, async (send, signal) => {
        const messageId = uuidv7();
        await send({ type: "message_start", messageId });
        const transcript = transcriptOf(await threadMessages(db, doc.id));
        const common = llmOptions(resolved);
        const usage = { inputTokens: 0, outputTokens: 0 };
        const drafted: string[] = [];
        const skipped: string[] = [];
        const kept: string[] = [];
        const unwritten: string[] = [];
        let stopped = false;
        const owner = { userId: auth.user.id, documentId: doc.id, resolved };

        if (fromSource) {
          const { context } = await documentContext(db, doc, data);
          const coverageMeter = usageMeter();
          try {
            const assessed = await assessCoverage(
              { ...common, onUsage: coverageMeter.onUsage },
              { doc: context, transcript },
              signal,
            );
            await saveState(db, doc.id, assessed);
            await send({ type: "coverage", state: assessed });
            coverage = new Map(assessed.sections.map((s) => [s.key, s]));
          } catch (error) {
            if (!(error instanceof LLMError)) throw error;
            await send(providerError(resolved, error, logger));
            return;
          } finally {
            await track(owner, "coverage", coverageMeter.total);
          }
        }

        for (const key of targets) {
          const section = template.sections.find((s) => s.key === key);
          if (!section) continue;
          const sectionCoverage = coverage.get(key);
          if ((sectionCoverage?.coverage ?? "missing") === "missing") {
            skipped.push(section.title);
            await send({ type: "section_skipped", key, reason: "missing_coverage" });
            continue;
          }
          const before = await sectionByKey(db, doc, key);
          // Checked at its turn: someone may have written it while earlier sections were drafted.
          if (!mayWrite(before)) {
            kept.push(section.title);
            await send({ type: "section_kept", section: before });
            continue;
          }
          await send({ type: "section_start", key });
          // Context is reloaded per section so later sections see earlier drafts.
          const { context } = await documentContext(db, doc, data);
          const result = await relay(
            draftSection(
              common,
              { doc: context, transcript, section, note: sectionCoverage?.note ?? "" },
              signal,
            ),
            (delta) => send({ type: "text", delta, sectionKey: key }),
          );
          usage.inputTokens += result.usage.inputTokens;
          usage.outputTokens += result.usage.outputTokens;
          await track(owner, "draft", result.usage);
          const cutOff = result.error?.code === "truncated";
          if (cutOff && result.text.trim() === "") {
            unwritten.push(section.title);
            await send({ type: "section_skipped", key, reason: "cut_off" });
            continue;
          }
          if (result.error && !cutOff) {
            // The section in progress is discarded; finished ones stay.
            await send(providerError(resolved, result.error, logger));
            stopped = true;
            break;
          }

          const { content, check } = cutOff
            ? { content: fromMarkdown(result.text), check: UNCHECKED }
            : await finishDraft(result.text, owner, section, signal);
          if (signal.aborted) {
            stopped = true;
            break;
          }
          let saved: Awaited<ReturnType<typeof saveSection>>;
          try {
            saved = await saveSection(db, doc.id, key, {
              content,
              revision: before.revision,
              userId: auth.user.id,
              source: "llm",
              completeness: check.completeness,
              completenessNote: check.note,
              cutOff,
            });
          } catch (error) {
            // Approved by someone else mid-run: keep what's drafted, stop, and say so.
            if (!(error instanceof AppError) || error.code !== "document_approved") throw error;
            await send({ type: "error", code: error.code, message: error.message });
            stopped = true;
            break;
          }
          if (saved === "conflict") {
            await send({
              type: "section_conflict",
              key,
              section: await sectionByKey(db, doc, key),
            });
            continue;
          }
          drafted.push(section.title);
          await send({ type: "section_done", section: await sectionByKey(db, doc, key) });
        }

        const summary = [
          drafted.length ? `Drafted ${drafted.join(", ")}.` : "Nothing was drafted.",
          skipped.length ? `Skipped (not enough information yet): ${skipped.join(", ")}.` : "",
          kept.length ? `Kept what was written: ${kept.join(", ")}.` : "",
          unwritten.length
            ? `Not written (the model stopped before any text): ${unwritten.join(", ")}.`
            : "",
        ]
          .filter(Boolean)
          .join(" ");
        await saveAssistantMessage(threadId, {
          id: messageId,
          kind: "draft",
          content: summary,
          interrupted: stopped,
          usage,
          resolved,
        });
        await send({ type: "done", usage });
      });
    })
    .post(
      "/:id/sections/:key/revise",
      zValidate("param", sectionParam),
      zValidate("json", reviseRequest),
      async (c) => {
        const { id, key } = c.req.valid("param");
        const { auth, doc, resolved, data } = await prepare(c, id);
        // A proposal couldn't be accepted anyway while the document is approved.
        requireNotApproved(doc);
        const { instruction } = c.req.valid("json");
        const { template } = await documentContext(db, doc, data);
        const section = template.sections.find((s) => s.key === key);
        if (!section) throw new AppError("not_found", 404, "Section not found");
        const { release, value: threadId } = await locked(doc, async () => {
          const thread = await ensureThread(db, doc.id, auth.user.id);
          await db.insert(chatMessages).values({
            threadId: thread,
            role: "user",
            kind: "revise",
            content: `@${section.title} ${instruction}`,
            createdBy: auth.user.id,
          });
          await audit(c, {
            action: "assistant.revise",
            targetType: "document",
            targetId: doc.id,
            metadata: { section: key },
          });
          return thread;
        });

        return generate(c, doc, release, async (send, signal) => {
          const messageId = uuidv7();
          await send({ type: "message_start", messageId });
          const { context } = await documentContext(db, doc, data);
          const current = context.sections.find((s) => s.key === key)?.markdown ?? "";
          const owner = { userId: auth.user.id, documentId: doc.id, resolved };
          const result = await relay(
            reviseSection(
              llmOptions(resolved),
              { doc: context, section, current, instruction },
              signal,
            ),
            (delta) => send({ type: "text", delta, sectionKey: key }),
          );
          await track(owner, "revise", result.usage);
          await saveAssistantMessage(threadId, {
            id: messageId,
            kind: "revise",
            content: result.error
              ? `Couldn't revise ${section.title}.`
              : `Proposed changes to ${section.title}. Review them in the document.`,
            interrupted: result.error !== null,
            usage: result.usage,
            resolved,
          });
          if (result.error) {
            await send(providerError(resolved, result.error, logger));
            return;
          }
          const proposed = fromMarkdown(result.text);
          const rendered = await withRenderedDiagrams(proposed, owner, section, signal);
          if (rendered !== proposed) {
            await send({ type: "proposal", sectionKey: key, markdown: toMarkdown(rendered) });
          }
          await send({ type: "done", usage: result.usage });
        });
      },
    )
    .post(
      "/:id/propose-updates",
      zValidate("param", idParam),
      zValidate("json", proposeUpdatesRequest),
      async (c) => {
        const { auth, doc, resolved, data } = await prepare(c, c.req.valid("param").id);
        requireNotApproved(doc);
        const requested = c.req.valid("json").sections;
        const state = await loadState(db, doc.id);
        const reasons = new Map((state?.suggestions ?? []).map((s) => [s.key, s.reason]));
        if (!state || requested.some((key) => !reasons.has(key))) {
          throw new AppError(
            "validation_failed",
            400,
            "Only sections the assistant suggested can be updated from the chat",
          );
        }
        const { template } = await documentContext(db, doc, data);
        const targets = template.sections.filter((s) => requested.includes(s.key));
        const titles = targets.map((s) => s.title).join(", ");

        const { release, value: threadId } = await locked(doc, async () => {
          const thread = await ensureThread(db, doc.id, auth.user.id);
          await db.insert(chatMessages).values({
            threadId: thread,
            role: "user",
            kind: "revise",
            content: `Update from chat: ${titles}`,
            createdBy: auth.user.id,
          });
          await audit(c, {
            action: "assistant.propose_updates",
            targetType: "document",
            targetId: doc.id,
            metadata: { sections: requested },
          });
          return thread;
        });

        return generate(c, doc, release, async (send, signal) => {
          const messageId = uuidv7();
          await send({ type: "message_start", messageId });
          const { context } = await documentContext(db, doc, data);
          const transcript = transcriptOf(await threadMessages(db, doc.id));
          const common = llmOptions(resolved);
          const usage = { inputTokens: 0, outputTokens: 0 };
          const owner = { userId: auth.user.id, documentId: doc.id, resolved };

          for (const section of targets) {
            const result = await relay(
              reviseSection(
                common,
                {
                  doc: context,
                  section,
                  current: context.sections.find((s) => s.key === section.key)?.markdown ?? "",
                  instruction: `Update this section with the new information from the conversation: ${reasons.get(section.key)}`,
                  transcript,
                },
                signal,
              ),
              (delta) => send({ type: "text", delta, sectionKey: section.key }),
            );
            usage.inputTokens += result.usage.inputTokens;
            usage.outputTokens += result.usage.outputTokens;
            await track(owner, "propose", result.usage);
            if (result.error) {
              await saveAssistantMessage(threadId, {
                id: messageId,
                kind: "revise",
                content: `Couldn't propose updates to ${titles}.`,
                interrupted: true,
                usage,
                resolved,
              });
              await send(providerError(resolved, result.error, logger));
              return;
            }
            const rendered = await withRenderedDiagrams(
              fromMarkdown(result.text),
              owner,
              section,
              signal,
            );
            await send({
              type: "proposal_ready",
              sectionKey: section.key,
              markdown: toMarkdown(rendered),
            });
            // Done ones leave the chip; a stop or failure leaves the rest suggested.
            const latest = await loadState(db, doc.id);
            if (latest) {
              await saveState(db, doc.id, {
                ...latest,
                suggestions: latest.suggestions.filter((s) => s.key !== section.key),
              });
            }
          }

          await saveAssistantMessage(threadId, {
            id: messageId,
            kind: "revise",
            content: `Proposed updates to ${titles}. Review them in the document.`,
            interrupted: false,
            usage,
            resolved,
          });
          await send({ type: "done", usage });
        });
      },
    )
    .post("/:id/coverage", zValidate("param", idParam), async (c) => {
      const { auth, doc, resolved, data } = await prepare(c, c.req.valid("param").id);
      const { context } = await documentContext(db, doc, data);
      const messages = await threadMessages(db, doc.id);
      const transcript = transcriptOf(messages);
      const meter = usageMeter();
      try {
        const state = await callProvider(logger, resolved.kind, () =>
          assessCoverage(
            { ...llmOptions(resolved), onUsage: meter.onUsage },
            { doc: context, transcript, suggest: true },
            c.req.raw.signal,
          ),
        );
        // A newer turn reassesses; this one must not overwrite it.
        if ((await threadMessages(db, doc.id)).at(-1)?.id === messages.at(-1)?.id) {
          await saveState(db, doc.id, state);
        }
        await audit(c, { action: "assistant.coverage", targetType: "document", targetId: doc.id });
        return c.json(state);
      } finally {
        await track(
          { userId: auth.user.id, documentId: doc.id, resolved },
          "coverage",
          meter.total,
        );
      }
    })
    .delete("/:id/chat/suggestions", zValidate("param", idParam), async (c) => {
      const auth = requireAuth(c);
      const data = await loadAccess(db, {
        userId: auth.user.id,
        isAdmin: auth.user.isAdmin,
        groupIds: auth.groupIds,
      });
      const doc = await viewableDocument(db, data, c.req.valid("param").id);
      requireDocEdit(data, doc);
      const state = await loadState(db, doc.id);
      if (state && state.suggestions.length > 0) {
        await saveState(db, doc.id, { ...state, suggestions: [] });
      }
      await audit(c, {
        action: "assistant.dismiss_suggestions",
        targetType: "document",
        targetId: doc.id,
      });
      return c.body(null, 204);
    })
    .post(
      "/:id/sections/:key/fix-diagram",
      zValidate("param", sectionParam),
      zValidate("json", fixDiagramRequest),
      async (c) => {
        const { id, key } = c.req.valid("param");
        const { auth, doc, resolved, data } = await prepare(c, id);
        requireNotApproved(doc);
        const { template } = await documentContext(db, doc, data);
        const section = template.sections.find((s) => s.key === key);
        if (!section) throw new AppError("not_found", 404, "Section not found");
        await audit(c, {
          action: "assistant.fix_diagram",
          targetType: "document",
          targetId: doc.id,
          metadata: { section: key },
        });

        // The editor saves the returned source like any edit, so nothing is written here.
        const signal = c.req.raw.signal;
        let { source, error } = c.req.valid("json");
        const meter = usageMeter();
        try {
          for (let attempt = 0; attempt < MAX_DIAGRAM_FIXES; attempt++) {
            source = await callProvider(logger, resolved.kind, () =>
              fixDiagram(
                { provider: resolved.provider, model: resolved.model, onUsage: meter.onUsage },
                { source, error, expectsDiagram: section.expectsDiagram },
                signal,
              ),
            );
            const check = await diagrams.check(source, signal);
            // No verdict (worker down): the editor renders it and shows any error itself.
            if (check === null || "ok" in check) return c.json({ source });
            error = check.error;
          }
        } finally {
          await track(
            { userId: auth.user.id, documentId: doc.id, resolved },
            "diagram_fix",
            meter.total,
          );
        }
        throw new AppError(
          "diagram_unfixed",
          422,
          "The assistant couldn't fix this diagram. Edit the source by hand.",
        );
      },
    );
}
