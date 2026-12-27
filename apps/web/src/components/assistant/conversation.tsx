import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { DisplayMessage } from "@/lib/conversation";
import { docTypeLabels } from "@/lib/trace";
import { cn } from "@/lib/utils";
import { ReplyText } from "./reply-text";

type ConversationProps = {
  messages: DisplayMessage[];
  referenceCount: number;
  /** The interview reads at document size; the Activity panel is denser. */
  size: "comfortable" | "compact";
};

export function Conversation({ messages, referenceCount, size }: ConversationProps) {
  const list = useRef<HTMLOListElement>(null);
  const end = useRef<HTMLLIElement>(null);

  // Follows the reply while it is typed out, line by line.
  useEffect(() => {
    if (!list.current) return;
    const observer = new ResizeObserver(() => end.current?.scrollIntoView({ block: "end" }));
    observer.observe(list.current);
    return () => observer.disconnect();
  }, []);

  return (
    <ol
      ref={list}
      aria-label="Conversation"
      className={cn("flex flex-col", size === "comfortable" ? "gap-3.5" : "gap-3")}
    >
      {messages.map((message) => {
        const assistant = message.role === "assistant";
        return (
          <li key={message.id} className={cn("flex flex-col gap-1", !assistant && "items-end")}>
            <span className="sr-only">
              {assistant ? "Assistant" : (message.author?.name ?? "You")}:
            </span>
            <p
              className={cn(
                "max-w-[92%] rounded-md px-3 py-2.5 break-words whitespace-pre-wrap",
                size === "comfortable" ? "text-[15px] leading-normal" : "text-[13px]",
                assistant ? "bg-secondary" : "border border-border bg-card",
              )}
            >
              <ReplyText message={message} referenceCount={referenceCount} />
            </p>
            {message.references && message.references.length > 0 && (
              <span className="flex max-w-[92%] flex-wrap gap-x-2 text-xs text-muted-foreground">
                Referenced:
                {message.references.map((ref) => (
                  <Link
                    key={`${ref.documentId}:${ref.sectionKey}`}
                    to="/d/$documentId"
                    params={{ documentId: ref.documentId }}
                    className="text-primary hover:underline"
                  >
                    {docTypeLabels[ref.docType]} {ref.title} › {ref.sectionTitle}
                  </Link>
                ))}
              </span>
            )}
          </li>
        );
      })}
      <li ref={end} aria-hidden />
    </ol>
  );
}
