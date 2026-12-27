import { fromMarkdown } from "@jangka/export";
import type { InterviewState } from "@jangka/shared/assistant";
import {
  type DocNode,
  type DocumentDetail,
  type Section,
  section as sectionSchema,
} from "@jangka/shared/document";
import type { ExportJob } from "@jangka/shared/export";
import type { CommentAnchor } from "@jangka/shared/review";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  ActivityPanel,
  type ActivityTab,
  activityTabs,
} from "@/components/assistant/activity-panel";
import { AssistantDock } from "@/components/assistant/assistant-dock";
import { Conversation } from "@/components/assistant/conversation";
import { StartScreen, startPlaceholders } from "@/components/assistant/start-screen";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DocumentHeader, type SaveSummary } from "@/components/documents/document-header";
import { DocumentSkeleton } from "@/components/documents/document-skeleton";
import { ExportDialog } from "@/components/documents/export-dialog";
import { ExportToast } from "@/components/documents/export-toast";
import { RequirementChipLayer } from "@/components/documents/requirement-chip-layer";
import { SectionBlock } from "@/components/documents/section-block";
import type { SaveState } from "@/components/documents/section-editor";
import { SectionRail } from "@/components/documents/section-rail";
import { SourceChip } from "@/components/documents/source-chip";
import { TemplateUpgradeBanner } from "@/components/documents/template-upgrade-banner";
import { ErrorBanner } from "@/components/error-banner";
import { LoadingRows } from "@/components/loading-rows";
import { ApiError, apiFetch } from "@/lib/api";
import { chatQuery } from "@/lib/assistant";
import { NO_ANCHORS } from "@/lib/comment-anchors-extension";
import { displayMessages } from "@/lib/conversation";
import { applySavedSection, documentQuery, sectionAnchor } from "@/lib/documents";
import { askAboutText, draftPlan, type Phase, railHeading, railRows } from "@/lib/drafting";
import { createExport } from "@/lib/exports";
import { errorMessage } from "@/lib/form-errors";
import { isPlainKey } from "@/lib/keyboard";
import { llmStatusQuery, timeAgo } from "@/lib/llm";
import { usePersistentState } from "@/lib/persistent-state";
import { chipIndex } from "@/lib/requirement-chips";
import { commentsQuery } from "@/lib/review";
import { traceQuery } from "@/lib/trace";
import { useAssistant } from "@/lib/use-assistant";
import { useCurrentSection } from "@/lib/use-current-section";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/d/$documentId")({
  // Set by notification links: open the Comments tab on this section and thread.
  validateSearch: z.object({
    comments: z.string().optional().catch(undefined),
    thread: z.string().optional().catch(undefined),
  }),
  component: DocumentRoute,
});

function DocumentRoute() {
  const { documentId } = Route.useParams();
  const { me } = Route.useRouteContext();
  const detail = useQuery(documentQuery(documentId));

  if (detail.isPending) {
    return <DocumentSkeleton />;
  }
  if (detail.error) {
    if (detail.error instanceof ApiError && detail.error.status === 404) {
      return (
        <div className="blueprint-grid flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="text-base font-medium">Document not found.</p>
          <p className="text-sm text-muted-foreground">
            It doesn't exist or you don't have access to it.
          </p>
          <Link to="/" className="text-sm text-primary hover:underline">
            Back to home
          </Link>
        </div>
      );
    }
    return (
      <div className="p-10">
        <ErrorBanner>{errorMessage(detail.error)}</ErrorBanner>
      </div>
    );
  }
  // Keyed so editors are recreated (fresh content + revision) when switching documents.
  return <DocumentWorkspace key={documentId} detail={detail.data} userId={me.user.id} />;
}

/** "@Non-Functional Requirements make it measurable" → section + instruction. */
function parseMention(message: string, sections: Section[]) {
  const lower = message.toLowerCase();
  const section = [...sections]
    .sort((a, b) => b.title.length - a.title.length)
    .find((s) => lower.startsWith(`@${s.title.toLowerCase()} `));
  if (!section) return null;

  const instruction = message.slice(section.title.length + 2).trim();
  return instruction ? { section, instruction } : null;
}

function DocumentWorkspace({ detail, userId }: { detail: DocumentDetail; userId: string }) {
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const { document: doc } = detail;
  const approved = doc.status === "approved";
  const editable = detail.level === "edit" && !approved;
  const states = useRef(new Map<string, SaveState>());
  const [save, setSave] = useState<SaveSummary>({ state: "idle", at: null });
  const [seeds, setSeeds] = useState<Record<string, DocNode>>({});
  const [accepted, setAccepted] = useState<Record<string, DocNode>>({});
  const [composer, setComposer] = useState("");
  const [redraftingKey, setRedraftingKey] = useState<string | null>(null);
  const redrafting = detail.sections.find((s) => s.key === redraftingKey);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [activity, setActivity] = usePersistentState(
    "jangka.activity",
    ["open", "closed"],
    "closed",
  );
  const [tab, setTab] = usePersistentState("jangka.panel-tab", activityTabs, "chat");
  const [rail, setRail] = usePersistentState("jangka.outline", ["open", "closed"], "open");
  /** The document has been opened for writing: emptying it again doesn't bring the interview back. */
  const [opened, setOpened] = useState(false);
  /** The last reply that was already there or closed; undefined until the chat is loaded. */
  const [seenReply, setSeenReply] = useState<string | null>();
  const scroller = useRef<HTMLDivElement>(null);
  const [historyKey, setHistoryKey] = useState(detail.sections[0]?.key ?? "");
  const [commentsSection, setCommentsSection] = useState("");
  const [commentFocus, setCommentFocus] = useState<{ thread: string; at: number } | null>(null);
  const linked = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const openThreads = useQuery(commentsQuery(doc.id, "open")).data;
  const openComments = openThreads?.openCountBySection ?? {};
  // Per section, the open threads that point at words (highlighted in its editor).
  const anchors = useMemo(() => {
    const bySection = new Map<string, { thread: string; anchor: CommentAnchor }[]>();
    for (const thread of openThreads?.threads ?? []) {
      const { anchor, sectionKey, id } = thread.root;
      if (!anchor || thread.resolvedAt) continue;
      bySection.set(sectionKey, [...(bySection.get(sectionKey) ?? []), { thread: id, anchor }]);
    }
    return bySection;
  }, [openThreads]);
  const [pendingAnchor, setPendingAnchor] = useState<{
    sectionKey: string;
    anchor: CommentAnchor;
  } | null>(null);
  const trace = useQuery(traceQuery(doc.id));
  const chips = useMemo(() => chipIndex(trace.data), [trace.data]);
  const [traceFocus, setTraceFocus] = useState<{ code: string; at: number } | null>(null);
  const hasRequirements = (trace.data?.requirements.length ?? 0) > 0;
  const source = detail.source !== null && !("restricted" in detail.source) ? detail.source : null;
  const llmStatus = useQuery(llmStatusQuery);
  const llmConfigured = llmStatus.data?.configured ?? false;
  const chat = useQuery(chatQuery(doc.id));

  const onSaveState = useCallback((key: string, state: SaveState) => {
    states.current.set(key, state);
    const all = [...states.current.values()];
    const overall: SaveState = all.includes("conflict")
      ? "conflict"
      : all.includes("error")
        ? "error"
        : all.includes("saving")
          ? "saving"
          : "saved";
    setSave((current) => ({
      state: overall,
      at: overall === "saved" ? new Date().toISOString() : current.at,
    }));
  }, []);

  const onSaved = useCallback(
    (saved: Section) => applySavedSection(queryClient, doc.id, saved),
    [queryClient, doc.id],
  );

  const assistant = useAssistant(doc.id);
  const { replaceSection, generations, draft } = assistant;
  const running = assistant.running !== null;
  // Drafting reads the coverage the last chat turn is still assessing.
  const canGenerate = editable && llmConfigured && !running && !assistant.coverageUpdating;

  // Retired sections aren't the assistant's: no coverage, no @mentions, no drafts.
  const templateSections = detail.sections.filter((s) => !s.retired);
  const emptyKeys = detail.sections.filter((s) => s.completeness === "empty").map((s) => s.key);
  const written = emptyKeys.length < detail.sections.length;
  const untouched = editable && doc.status === "draft" && !opened && !draft && !written;
  useEffect(() => {
    if (written) setOpened(true);
  }, [written]);

  const phase: Phase = untouched && llmConfigured ? "interview" : "document";
  const settling = untouched && (llmStatus.isPending || (llmConfigured && chat.isPending));
  const bare = phase === "interview" || settling;

  const interview = chat.data?.state ?? null;
  const plan = draftPlan(detail.sections, interview);
  const saved = chat.data?.messages ?? [];
  const messages = displayMessages(saved, assistant);
  const lastReply = messages.findLast((m) => m.role === "assistant");
  const pendingDraft = new Set(draft?.targets.filter((key) => !draft.finished.includes(key)));
  const showReply =
    lastReply !== undefined &&
    seenReply !== undefined &&
    lastReply.id !== seenReply &&
    !(activity === "open" && tab === "chat");

  const chatLoaded = chat.data !== undefined;
  const lastSavedReply = saved.findLast((m) => m.role === "assistant")?.id ?? null;
  useEffect(() => {
    if (chatLoaded) setSeenReply((seen) => (seen === undefined ? lastSavedReply : seen));
  }, [chatLoaded, lastSavedReply]);

  const current = useCurrentSection(
    scroller,
    detail.sections.map((s) => s.key),
    phase === "document" && !settling,
  );

  const showSection = useCallback((key: string) => {
    requestAnimationFrame(() =>
      document
        .getElementById(sectionAnchor(key))
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }, []);

  const draftingKey = draft?.current;
  useEffect(() => {
    if (draftingKey) showSection(draftingKey);
  }, [draftingKey, showSection]);

  /** `[` / `]`: the section above / below the one at the top of the view. */
  const stepSection = useCallback(
    (step: 1 | -1) => {
      const top = scroller.current?.getBoundingClientRect().top ?? 0;
      const offsets = detail.sections.map(
        (s) =>
          (document.getElementById(sectionAnchor(s.key))?.getBoundingClientRect().top ?? 0) - top,
      );
      // `scroll-mt-6` leaves a section that was scrolled to 24 px below the top.
      const reached = offsets.findLastIndex((offset) => offset <= 32);
      // Back from the middle of a section goes to its start first.
      const midway = reached >= 0 && (offsets[reached] ?? 0) < 16;
      const target = step === -1 && midway ? reached : reached + step;
      const section = detail.sections[Math.min(Math.max(target, 0), detail.sections.length - 1)];
      if (section) showSection(section.key);
    },
    [detail.sections, showSection],
  );

  const toggleActivity = useCallback(
    () => setActivity(activity === "open" ? "closed" : "open"),
    [activity, setActivity],
  );

  // Esc stops, ⌘. / ⌘\ toggle Activity / the section rail, ⌘⇧E exports, [ ] move between sections.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && running) assistant.stop();
      if (event.key === "." && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleActivity();
      }
      if (event.key === "\\" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setRail(rail === "open" ? "closed" : "open");
      }
      if (isPlainKey(event, "[") || isPlainKey(event, "]")) {
        event.preventDefault();
        stepSection(event.key === "]" ? 1 : -1);
      }
      if (event.key.toLowerCase() === "e" && event.shiftKey && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setExporting(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running, assistant.stop, toggleActivity, rail, setRail, stepSection]);

  const showActivity = useCallback(
    (next: ActivityTab) => {
      setTab(next);
      setActivity("open");
    },
    [setTab, setActivity],
  );

  const showComments = useCallback(
    (sectionKey: string) => {
      setCommentsSection(sectionKey);
      showActivity("comments");
    },
    [showActivity],
  );

  useEffect(() => {
    if (!linked.comments) return;
    setOpened(true);
    setCommentFocus(linked.thread ? { thread: linked.thread, at: Date.now() } : null);
    showComments(linked.comments);
    void navigate({ search: {}, replace: true });
  }, [linked.comments, linked.thread, navigate, showComments]);

  // A highlighted quote opens its thread.
  useEffect(() => {
    function click(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target : null;
      const thread = target?.closest<HTMLElement>(".comment-anchor[data-thread]")?.dataset.thread;
      const found = openThreads?.threads.find((t) => t.root.id === thread);
      if (!found) return;
      setCommentFocus({ thread: found.root.id, at: Date.now() });
      showComments(found.root.sectionKey);
    }
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [openThreads, showComments]);

  const openTrace = useCallback(
    (code: string) => {
      setTraceFocus({ code, at: Date.now() });
      showActivity("trace");
    },
    [showActivity],
  );

  async function put(section: Section, content: DocNode, from: "human" | "llm") {
    setBusy(true);
    try {
      const result = await apiFetch(`/documents/${doc.id}/sections/${section.key}`, {
        method: "PUT",
        body: { content, revision: section.revision, source: from },
        schema: sectionSchema,
      });
      replaceSection(result);
      return true;
    } catch (error) {
      setProblem({ title: "Couldn't save the section", message: errorMessage(error) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function accept(section: Section) {
    const proposal = assistant.proposals[section.key];
    if (!proposal) return;
    const previous = section.content;
    if (await put(section, fromMarkdown(proposal.markdown), "llm")) {
      assistant.clearProposal(section.key);
      setAccepted((a) => ({ ...a, [section.key]: previous }));
    }
  }

  async function undo(section: Section) {
    const previous = accepted[section.key];
    if (previous && (await put(section, previous, "human"))) {
      setAccepted(({ [section.key]: _undone, ...rest }) => rest);
    }
  }

  function editBeforeAccepting(section: Section) {
    const proposal = assistant.proposals[section.key];
    if (!proposal) return;
    setSeeds((s) => ({ ...s, [section.key]: fromMarkdown(proposal.markdown) }));
    assistant.remountSection(section.key);
    assistant.clearProposal(section.key);
  }

  function revise(key: string, instruction: string) {
    setAccepted(({ [key]: _replaced, ...rest }) => rest);
    assistant.revise(key, instruction);
    showSection(key);
  }

  /** `@Section instruction` revises that section; there is nothing to revise in an empty one. */
  function send(message: string) {
    const mention = parseMention(message, templateSections);
    if (mention && mention.section.completeness !== "empty") {
      revise(mention.section.key, mention.instruction);
    } else {
      assistant.sendChat(message);
    }
  }

  function reviewUpdates(suggestions: InterviewState["suggestions"]) {
    const keys = new Set(suggestions.map((s) => s.key));
    setAccepted((a) => Object.fromEntries(Object.entries(a).filter(([key]) => !keys.has(key))));
    assistant.proposeUpdates(suggestions);
    const first = detail.sections.find((s) => keys.has(s.key));
    if (first) showSection(first.key);
  }

  function askAbout(title: string) {
    setComposer((typed) => askAboutText(typed, title));
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Message the assistant"]',
      );
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function selectFromRail(key: string) {
    if (phase === "document") return showSection(key);
    const title = detail.sections.find((s) => s.key === key)?.title;
    if (title) askAbout(title);
  }

  async function retryExport(job: ExportJob) {
    try {
      setExportJob(
        await createExport(doc.id, {
          format: job.format,
          includeCover: job.includeCover,
          includeAppendix: job.includeAppendix,
        }),
      );
    } catch (error) {
      setProblem({ title: "Couldn't start the export", message: errorMessage(error) });
    }
  }

  const draftFromSource = () =>
    assistant.draftSections({
      mode: "source",
      targets: templateSections.filter((s) => s.completeness === "empty").map((s) => s.key),
    });
  const starting = phase === "interview" && messages.length === 0;
  const dock = (
    <AssistantDock
      documentId={doc.id}
      sections={templateSections}
      assistant={assistant}
      phase={phase}
      state={interview}
      plan={plan}
      unchecked={
        chatLoaded &&
        interview === null &&
        saved.some((m) => m.kind === "chat" && m.role === "assistant" && !m.interrupted)
      }
      announcement={
        lastReply && !lastReply.streaming && lastReply.id !== seenReply ? lastReply.content : ""
      }
      isAdmin={me.user.isAdmin}
      value={composer}
      onChange={setComposer}
      onSend={send}
      onDraft={() => assistant.draftSections({ mode: "empty", targets: plan.ready })}
      onDraftFromSource={source && !starting && emptyKeys.length > 0 ? draftFromSource : null}
      onReviewUpdates={reviewUpdates}
      start={
        starting
          ? { placeholder: startPlaceholders[doc.docType], hasSource: source !== null }
          : undefined
      }
      reply={
        phase === "document" && showReply
          ? {
              message: lastReply,
              onOpenConversation: () => showActivity("chat"),
              onDismiss: () => setSeenReply(lastReply.id),
            }
          : undefined
      }
    />
  );

  return (
    <div className="flex h-full flex-col">
      <DocumentHeader
        detail={detail}
        userId={userId}
        save={save}
        bare={bare}
        onWriteMyself={
          phase === "interview" && !starting && !settling ? () => setOpened(true) : null
        }
        drafting={draft !== null}
        activityOpen={activity === "open"}
        onToggleActivity={toggleActivity}
        onExport={() => setExporting(true)}
        onShowComments={showComments}
      />
      {approved ? (
        <div className="border-b border-border bg-secondary px-4 py-2 text-[13px] text-muted-foreground">
          Approved
          {detail.statusChange?.by ? ` by ${detail.statusChange.by.name}` : ""}
          {detail.statusChange ? ` · ${timeAgo(detail.statusChange.at)}` : ""}.
          {detail.level === "edit" ? " Reopen it from the status menu to make changes." : ""}
        </div>
      ) : (
        !editable && (
          <div className="border-b border-border bg-secondary px-4 py-2 text-[13px] text-muted-foreground">
            You have view access.
          </div>
        )
      )}
      {editable && detail.templateUpgrade && (
        <TemplateUpgradeBanner
          documentId={doc.id}
          version={detail.templateUpgrade.version}
          busy={running}
        />
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className="@container min-w-0 flex-1">
          <div className={cn("flex h-full flex-col", rail === "open" && "@3xl:flex-row")}>
            <SectionRail
              heading={railHeading(detail.sections, interview, phase, draft)}
              rows={railRows(detail.sections, interview, phase, draft)}
              phase={phase}
              current={current}
              updating={assistant.coverageUpdating}
              column={rail === "open"}
              onSelect={selectFromRail}
            />
            {settling ? (
              <div className="mx-auto w-full max-w-158 flex-1 px-4 pt-24">
                <LoadingRows />
              </div>
            ) : starting ? (
              <div className="min-h-0 min-w-0 flex-1 overflow-auto">
                <StartScreen
                  docType={doc.docType}
                  source={source}
                  onDraftFromSource={draftFromSource}
                  sourceIsPrimary={composer.trim() === ""}
                  onWriteMyself={() => setOpened(true)}
                >
                  {dock}
                </StartScreen>
              </div>
            ) : (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
                  {phase === "interview" ? (
                    <div className="mx-auto w-full max-w-170 px-4 py-8">
                      <Conversation
                        messages={messages}
                        referenceCount={assistant.referenceCount}
                        size="comfortable"
                      />
                    </div>
                  ) : (
                    // Wider on the left: the block gutter sits in that padding. The space at the
                    // end lets the last section reach the top.
                    <article className="mx-auto flex max-w-[72ch] flex-col gap-10 px-6 pt-8 pb-[40vh] sm:pl-11">
                      <div className="flex flex-col items-start gap-3">
                        <h1 className="text-[32px] leading-tight font-semibold tracking-[-0.02em] break-words">
                          {doc.title}
                        </h1>
                        {detail.source && <SourceChip source={detail.source} />}
                      </div>
                      {detail.sections.map((section) => {
                        const { key } = section;
                        const locked =
                          pendingDraft.has(key) || assistant.proposals[key] !== undefined;
                        const coverage = interview?.sections.find((s) => s.key === key)?.coverage;
                        return (
                          <SectionBlock
                            key={`${key}:${generations[key] ?? 0}`}
                            chips={chips}
                            documentId={doc.id}
                            section={section}
                            editable={editable && !locked}
                            canGenerate={canGenerate}
                            draftable={coverage === "covered" || coverage === "partial"}
                            queued={pendingDraft.has(key) && draft?.current !== key}
                            streaming={assistant.streaming[key]}
                            proposal={assistant.proposals[key]}
                            accepted={accepted[key] !== undefined}
                            busy={busy}
                            seed={seeds[key]}
                            onSaved={onSaved}
                            onSaveState={onSaveState}
                            onRevise={(instruction) => revise(key, instruction)}
                            onDraft={() =>
                              section.completeness === "empty"
                                ? assistant.draftSections({ mode: "empty", targets: [key] })
                                : setRedraftingKey(key)
                            }
                            registerEditor={assistant.registerEditor}
                            onDraftAgain={() => assistant.redraftSection(section)}
                            onAccept={() => void accept(section)}
                            onDiscard={() => assistant.clearProposal(key)}
                            onEdit={() => editBeforeAccepting(section)}
                            onUndo={() => void undo(section)}
                            onAsk={() => askAbout(section.title)}
                            openComments={openComments[key] ?? 0}
                            onComments={() => showComments(key)}
                            anchors={anchors.get(key) ?? NO_ANCHORS}
                            onCommentOnText={(anchor) => {
                              setPendingAnchor({ sectionKey: key, anchor });
                              showComments(key);
                            }}
                            onHistory={() => {
                              setHistoryKey(key);
                              showActivity("history");
                            }}
                          />
                        );
                      })}
                    </article>
                  )}
                </div>
                {editable && llmConfigured && (
                  <div className="mx-auto flex w-full max-w-170 shrink-0 flex-col gap-2 px-3 pt-1 pb-3">
                    {dock}
                  </div>
                )}
                {editable && llmStatus.data && !llmConfigured && (
                  <p className="border-t border-border px-4 py-2.5 text-center text-[13px] text-muted-foreground">
                    No LLM provider is configured, so the assistant is off.{" "}
                    {me.user.isAdmin && (
                      <Link to="/admin/llm" className="text-primary hover:underline">
                        Set one up
                      </Link>
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <RequirementChipLayer chips={chips} onOpen={openTrace} />
        {activity === "open" && !bare && (
          <ActivityPanel
            documentId={doc.id}
            documentTitle={doc.title}
            tab={tab}
            onTabChange={setTab}
            onClose={() => setActivity("closed")}
            historyKey={historyKey}
            onHistoryKeyChange={setHistoryKey}
            onRestored={replaceSection}
            commentsKey={commentsSection}
            onCommentsKeyChange={setCommentsSection}
            commentFocus={commentFocus}
            pendingAnchor={pendingAnchor}
            onPendingAnchorChange={setPendingAnchor}
            traceFocus={traceFocus}
            sections={detail.sections}
            messages={messages}
            referenceCount={assistant.referenceCount}
            editable={editable}
          />
        )}
      </div>

      <ExportDialog
        open={exporting}
        onOpenChange={setExporting}
        documentId={doc.id}
        emptyCount={emptyKeys.length}
        hasRequirements={hasRequirements}
        onQueued={setExportJob}
      />
      {exportJob && (
        <ExportToast
          key={exportJob.id}
          job={exportJob}
          onRetry={() => void retryExport(exportJob)}
          onDismiss={() => setExportJob(null)}
        />
      )}

      <ConfirmDialog
        open={problem !== null}
        title={problem?.title ?? ""}
        description={problem?.message}
        onClose={() => setProblem(null)}
      />
      <ConfirmDialog
        open={redrafting !== undefined}
        title="Redraft section?"
        description={`Redrafting replaces the current “${redrafting?.title ?? ""}”. The current text stays in the history.`}
        confirmLabel="Redraft"
        onConfirm={() => {
          if (redrafting) assistant.redraftSection(redrafting);
          setRedraftingKey(null);
        }}
        onClose={() => setRedraftingKey(null)}
      />
    </div>
  );
}
