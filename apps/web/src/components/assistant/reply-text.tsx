import type { DisplayMessage } from "@/lib/conversation";
import { useSmoothText } from "@/lib/use-smooth-text";
import { ThinkingIndicator } from "./thinking-indicator";

type ReplyTextProps = { message: DisplayMessage; referenceCount: number };

/** A message's text; the live reply is typed out, after a thinking indicator. */
export function ReplyText({ message, referenceCount }: ReplyTextProps) {
  const text = useSmoothText(message.content, message.live);
  const typing = message.streaming || text.length < message.content.length;

  if (message.content === "" && message.streaming) {
    return <ThinkingIndicator referenceCount={referenceCount} />;
  }
  return (
    <>
      {text || "…"}
      {typing && text !== "" && (
        <span className="ml-0.5 animate-pulse text-primary" aria-hidden>
          ▍
        </span>
      )}
      {message.interrupted && (
        <span className="ml-1 text-xs text-muted-foreground">(interrupted)</span>
      )}
    </>
  );
}
