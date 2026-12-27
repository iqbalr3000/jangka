import type { InterviewState } from "@jangka/shared/assistant";
import type { Section } from "@jangka/shared/document";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { DisplayMessage } from "@/lib/conversation";
import { type DraftPlan, draftLabel, type Phase, primaryAction } from "@/lib/drafting";
import type { Assistant } from "@/lib/use-assistant";
import { AssistantAlerts } from "./assistant-alerts";
import { ChatComposer } from "./chat-composer";
import { DraftProgressBar } from "./draft-progress-bar";
import { LatestReply } from "./latest-reply";
import { UpdateSuggestions } from "./update-suggestions";

type AssistantDockProps = {
  documentId: string;
  /** Sections of the template; retired ones aren't the assistant's. */
  sections: Section[];
  assistant: Assistant;
  phase: Phase;
  state: InterviewState | null;
  plan: DraftPlan;
  /** Messages exist but were never assessed. */
  unchecked: boolean;
  /** The finished reply, for screen readers; the visible one is typed out in pieces. */
  announcement: string;
  isAdmin: boolean;
  value: string;
  onChange: (value: string) => void;
  onSend: (message: string) => void;
  onDraft: () => void;
  /** Offered while the conversation itself covers nothing yet. */
  onDraftFromSource: (() => void) | null;
  onReviewUpdates: (suggestions: InterviewState["suggestions"]) => void;
  /** The start screen: a tall, focused input whose placeholder is an example. */
  start?: { placeholder: string; hasSource: boolean };
  reply?: { message: DisplayMessage; onOpenConversation: () => void; onDismiss: () => void };
};

/** One line that says whether there is enough to draft. */
function draftSummary(
  plan: DraftPlan,
  phase: Phase,
  assessed: boolean,
  updating: boolean,
): ReactNode {
  const { ready, missingRequired } = plan;
  if (phase === "document") {
    return ready.length > 0 ? "The conversation covers sections that are still empty." : null;
  }
  if (updating) return "Checking what is covered…";
  if (!assessed) return null;

  if (missingRequired > 0) {
    return (
      <>
        <span className="font-medium text-foreground">
          {missingRequired} required section{missingRequired === 1 ? " needs" : "s need"} more
          information.
        </span>
        {ready.length > 0 && " You can already draft the rest."}
      </>
    );
  }
  if (ready.length === 0) return null;
  return (
    <>
      <span className="font-medium text-foreground">Ready to draft.</span> Anything not covered
      stays empty.
    </>
  );
}

/** Everything the assistant offers next to the text: failures, its answer, and the composer. */
export function AssistantDock({
  documentId,
  sections,
  assistant,
  phase,
  state,
  plan,
  unchecked,
  announcement,
  isAdmin,
  value,
  onChange,
  onSend,
  onDraft,
  onDraftFromSource,
  onReviewUpdates,
  start,
  reply,
}: AssistantDockProps) {
  // Always mounted: screen readers announce changes to a region, not a region that appears.
  const live = (
    <p role="status" className="sr-only">
      {announcement}
    </p>
  );
  if (assistant.draft) {
    return (
      <>
        {live}
        <DraftProgressBar draft={assistant.draft} sections={sections} onStop={assistant.stop} />
      </>
    );
  }

  const updating = assistant.coverageUpdating;
  const idle = assistant.running === null && !updating;
  const suggestions = state?.suggestions ?? [];
  const draftIsPrimary = primaryAction(plan, value) === "draft";
  const sourceIsPrimary = start?.hasSource === true && value.trim() === "";

  return (
    <>
      {live}
      <AssistantAlerts assistant={assistant} unchecked={unchecked} isAdmin={isAdmin} />
      {reply && (
        <LatestReply
          message={reply.message}
          referenceCount={assistant.referenceCount}
          onOpenConversation={reply.onOpenConversation}
          onDismiss={reply.onDismiss}
        />
      )}
      {idle && suggestions.length > 0 && (
        <UpdateSuggestions
          documentId={documentId}
          suggestions={suggestions}
          sections={sections}
          onReview={onReviewUpdates}
        />
      )}
      <ChatComposer
        sections={sections}
        value={value}
        onChange={onChange}
        running={assistant.running !== null}
        placeholder={
          start?.placeholder ??
          (phase === "interview"
            ? "Reply, or add anything you know…"
            : "Ask for a change, or type @ to pick a section")
        }
        tall={start !== undefined}
        focusOnOpen={start !== undefined}
        summary={draftSummary(plan, phase, state !== null, updating)}
        sendIsPrimary={!draftIsPrimary && !sourceIsPrimary}
        actions={
          <>
            {plan.ready.length === 0 && onDraftFromSource && (
              <Button variant="outline" disabled={!idle} onClick={onDraftFromSource}>
                Draft from source
              </Button>
            )}
            {plan.ready.length > 0 && (
              <Button
                variant={draftIsPrimary ? "default" : "outline"}
                disabled={!idle}
                onClick={onDraft}
              >
                {draftLabel(plan.ready.length)}
              </Button>
            )}
          </>
        }
        onSend={onSend}
        onStop={assistant.stop}
      />
    </>
  );
}
