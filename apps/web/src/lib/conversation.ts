import type { ChatMessage } from "@jangka/shared/assistant";
import type { Assistant } from "./use-assistant";

export type DisplayMessage = Pick<
  ChatMessage,
  "id" | "role" | "content" | "author" | "interrupted"
> &
  Partial<Pick<ChatMessage, "references">> & {
    /** The latest reply: typed out instead of shown whole. */
    live: boolean;
    streaming: boolean;
  };

type LiveTurn = Pick<Assistant, "stopped" | "pendingUser" | "reply" | "replyId" | "running">;

const PENDING_REPLY = "pending-reply";

/**
 * Saved messages plus the turn in progress as one list: the live reply keeps its id, and so its
 * typing state, when its saved copy arrives.
 */
export function displayMessages(messages: ChatMessage[], turn: LiveTurn): DisplayMessage[] {
  const { stopped, pendingUser, reply, replyId, running } = turn;
  const saved = new Set(messages.map((m) => m.id));
  const all: Omit<DisplayMessage, "live" | "streaming">[] = [...messages];

  if (stopped && !saved.has(stopped.id)) {
    all.push({ ...stopped, role: "assistant", author: null, interrupted: true });
  }
  if (pendingUser) {
    all.push({
      id: "pending-user",
      role: "user",
      content: pendingUser,
      author: null,
      interrupted: false,
    });
  }
  const id = replyId ?? PENDING_REPLY;
  if (reply !== null && !saved.has(id) && stopped?.id !== id) {
    all.push({ id, role: "assistant", content: reply, author: null, interrupted: false });
  }

  return all.map((message) => {
    const latest =
      message.role === "assistant" && (message.id === replyId || message.id === PENDING_REPLY);
    return {
      ...message,
      live: latest && !message.interrupted,
      streaming: latest && running === "chat",
    };
  });
}
