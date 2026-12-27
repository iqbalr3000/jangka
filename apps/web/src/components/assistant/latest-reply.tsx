import { X } from "lucide-react";
import type { DisplayMessage } from "@/lib/conversation";
import { ReplyText } from "./reply-text";

type LatestReplyProps = {
  message: DisplayMessage;
  referenceCount: number;
  onOpenConversation: () => void;
  onDismiss: () => void;
};

/** The assistant's answer beside the document, without opening the conversation. */
export function LatestReply({
  message,
  referenceCount,
  onOpenConversation,
  onDismiss,
}: LatestReplyProps) {
  return (
    <section
      aria-label="Latest reply"
      className="flex items-start gap-3 rounded-[10px] border border-border-strong bg-card py-2.5 pr-2 pl-4 text-sm shadow-float"
    >
      <p className="max-h-48 min-w-0 flex-1 overflow-auto py-0.5 break-words whitespace-pre-wrap">
        <ReplyText message={message} referenceCount={referenceCount} />
      </p>
      <button
        type="button"
        onClick={onOpenConversation}
        className="shrink-0 py-0.5 text-[13px] font-medium text-primary hover:underline"
      >
        Conversation
      </button>
      <button
        type="button"
        aria-label="Dismiss reply"
        onClick={onDismiss}
        className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary"
      >
        <X className="size-4" aria-hidden />
      </button>
    </section>
  );
}
