import type { Section } from "@jangka/shared/document";
import type { CommentAnchor } from "@jangka/shared/review";
import { X } from "lucide-react";
import { CommentsPanel } from "@/components/documents/comments-panel";
import { HistoryPanel } from "@/components/documents/history-panel";
import { TracePanel } from "@/components/documents/trace-panel";
import type { DisplayMessage } from "@/lib/conversation";
import { cn } from "@/lib/utils";
import { Conversation } from "./conversation";

export const activityTabs = ["chat", "history", "trace", "comments"] as const;
export type ActivityTab = (typeof activityTabs)[number];

type ActivityPanelProps = {
  documentId: string;
  documentTitle: string;
  tab: ActivityTab;
  onTabChange: (tab: ActivityTab) => void;
  onClose: () => void;
  historyKey: string;
  onHistoryKeyChange: (key: string) => void;
  onRestored: (section: Section) => void;
  commentsKey: string;
  onCommentsKeyChange: (key: string) => void;
  sections: Section[];
  messages: DisplayMessage[];
  referenceCount: number;
  editable: boolean;
  /** A requirement opened from a chip, for the Trace tab. */
  traceFocus: { code: string; at: number } | null;
  /** A thread opened from a notification, for the Comments tab. */
  commentFocus: { thread: string; at: number } | null;
  /** Words picked with "Comment", waiting for the new thread. */
  pendingAnchor: { sectionKey: string; anchor: CommentAnchor } | null;
  onPendingAnchorChange: (pending: { sectionKey: string; anchor: CommentAnchor } | null) => void;
};

/** What happened around the document; beside it from 1024 px, over it below that. */
export function ActivityPanel({
  documentId,
  documentTitle,
  tab,
  onTabChange,
  onClose,
  historyKey,
  onHistoryKeyChange,
  onRestored,
  commentsKey,
  onCommentsKeyChange,
  sections,
  messages,
  referenceCount,
  editable,
  traceFocus,
  commentFocus,
  pendingAnchor,
  onPendingAnchorChange,
}: ActivityPanelProps) {
  return (
    <aside
      aria-label="Activity"
      className="absolute inset-0 z-20 flex flex-col border-border bg-card lg:static lg:w-90 lg:shrink-0 lg:border-l"
    >
      <div className="flex items-center border-b border-border pr-2 pl-4">
        <div role="tablist" className="flex flex-1 gap-4 text-[13px]">
          {activityTabs.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => onTabChange(name)}
              className={cn(
                "-mb-px border-b-2 py-2.5 font-medium capitalize",
                tab === name
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Close activity"
          onClick={onClose}
          className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {tab === "trace" ? (
        <TracePanel
          documentId={documentId}
          title={documentTitle}
          editable={editable}
          focus={traceFocus}
        />
      ) : tab === "comments" ? (
        <CommentsPanel
          documentId={documentId}
          sections={sections}
          sectionKey={commentsKey}
          onSectionChange={onCommentsKeyChange}
          focus={commentFocus}
          pendingAnchor={pendingAnchor}
          onPendingAnchorChange={onPendingAnchorChange}
        />
      ) : tab === "history" ? (
        <HistoryPanel
          documentId={documentId}
          sections={sections}
          editable={editable}
          sectionKey={historyKey}
          onSectionChange={onHistoryKeyChange}
          onRestored={onRestored}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
          {messages.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              Messages with the assistant show up here.
            </p>
          ) : (
            <Conversation messages={messages} referenceCount={referenceCount} size="compact" />
          )}
        </div>
      )}
    </aside>
  );
}
